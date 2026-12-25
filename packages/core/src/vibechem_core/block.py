# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/block.py
"""The block contract (ARCHITECTURE.md §3.1).

A block is one class with class-level metadata, typed ports, a frozen dataclass of
parameters and the methods that do the work, following scikit-learn's split between
fitting and applying:

- stateless blocks (``fitted = False``) implement ``apply(<inputs>, params)``;
- fitted blocks (``fitted = True``) implement ``fit(<inputs>, params) -> State`` on
  training rows only and ``apply(<inputs>, params, state)`` on any rows.

Inputs are passed as keyword arguments named after the input ``port_id``\\ s.
``State`` holds JSON values and named NumPy arrays only, so :func:`save_state` and
:func:`load_state` store it as ``state.json`` plus ``.npy`` files, without pickle
(ADR-007).

:meth:`Block.metadata` checks the class definition and returns its ``BlockMeta``, the
``GET /blocks`` entry of DATA_MODEL.md §2.3. Definition mistakes raise
``TypeError``/``ValueError``; errors about user data raise ``vibechem_core.errors``
classes with the codes defined below (DATA_MODEL.md §7, "Defined in core/block").
"""

from __future__ import annotations

import dataclasses
import functools
import hashlib
import inspect
import json
import math
import operator
import os
import re
import tokenize
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from types import MappingProxyType
from typing import TYPE_CHECKING, Any, ClassVar, Literal, cast, get_args

import numpy as np
from numpy.typing import ArrayLike, NDArray

from vibechem_core.errors import BlockInputError, ErrorParam, ParamError

if TYPE_CHECKING:
    from vibechem_core.data import SpectralDataset

# Error codes defined in this module (DATA_MODEL.md §7). They are raised by the
# run-time input checks of §4.3/§4.5 (``requires``, ``rows_match``, ``axis_match``).
BLOCK_INPUT_REQUIREMENT_MISSING = "BLOCK_INPUT_REQUIREMENT_MISSING"
BLOCK_INPUT_ROWS_MISMATCH = "BLOCK_INPUT_ROWS_MISMATCH"
BLOCK_INPUT_AXIS_MISMATCH = "BLOCK_INPUT_AXIS_MISMATCH"
# Raised by ``parse_params`` when a parameter value breaks its schema (§5.3).
BLOCK_PARAM_INVALID = "BLOCK_PARAM_INVALID"
# Raised when a SpectralDataset input still holds NaN: only possible through direct API calls, as
# the engine removes such rows where the data enters the pipeline (METHODS.md N1).
BLOCK_MISSING_VALUES = "BLOCK_MISSING_VALUES"

_NAN_GUARDED_CLASSES = frozenset({"preprocess", "explore", "model", "select", "split"})


def check_no_nan(spectra: SpectralDataset, port_id: str) -> None:
    """Raise ``BLOCK_MISSING_VALUES`` when ``spectra.X`` holds NaN."""
    if np.isnan(spectra.X).any():
        raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": port_id})


PORT_TYPES = frozenset(
    {"Spectra", "Table", "Model", "Transform", "Folds", "Results", "ImageCube", "Figure"}
)
"""Port type names of DATA_MODEL.md §4.1."""
REQUIREMENTS = frozenset({"y", "classes", "groups", "spatial"})
"""Values allowed in an input port's ``requires`` (DATA_MODEL.md §4.3)."""
TIERS = ("P0", "P1", "P2")
"""Priority tiers of FUNCTION_CATALOG.md."""
COSTS = ("light", "heavy")
"""Block compute cost classes for the auto-run lane (DATA_MODEL.md §2.3)."""

_SNAKE = re.compile(r"[a-z][a-z0-9_]*")
_BLOCK_ID = re.compile(r"[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+")
_SEMVER = re.compile(r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)")
_PARAM_SPEC = "vibechem_param"  # key of the ParamSpec in a dataclass field's metadata

ParamControl = Literal["slider", "segmented", "range_on_spectrum", "column_picker"]
"""UI control hint of a parameter (DATA_MODEL.md §5.1, §9.4)."""

PARAM_CONTROLS: frozenset[str] = frozenset(get_args(ParamControl))

type ParamValue = str | int | float | bool | None
type WavelengthRanges = tuple[tuple[float, float], ...]
"""Value of a ``wavelength_ranges`` parameter: ``(low, high)`` pairs with ``low <= high``."""
type JSONValue = str | int | float | bool | list[JSONValue] | dict[str, JSONValue] | None


@dataclass(frozen=True)
class SearchOption:
    """One option of a ``search_space`` slot, or a ``block_ref`` value: a block and its
    parameter values."""

    block_id: str
    params: Mapping[str, JSONValue] = field(default_factory=dict[str, JSONValue])


@dataclass(frozen=True)
class SearchSpace:
    """Value of a ``search_space`` parameter (DATA_MODEL.md §5.2): ordered slots, each a
    tuple of options; ``None`` skips the slot."""

    slots: tuple[tuple[SearchOption | None, ...], ...]

    def to_json(self) -> list[list[dict[str, JSONValue] | None]]:
        """The JSON form ``[[null, {"block_id": ..., "params": {...}}, ...], ...]``."""
        return [
            [None if o is None else {"block_id": o.block_id, "params": dict(o.params)} for o in s]
            for s in self.slots
        ]


type ParamDefault = ParamValue | WavelengthRanges | SearchSpace | SearchOption


# ---- Parameters ---------------------------------------------------------------------


_TYPE_NAMES: dict[type, str] = {bool: "bool", int: "int", float: "float", str: "string"}
_ANNOTATIONS: dict[str, type] = {"bool": bool, "int": int, "float": float, "str": str}
_CONSTRAINT = re.compile(
    r"([a-z][a-z0-9_]*) (<=|>=|<|>|!=) ([a-z][a-z0-9_]*|-?[0-9]+(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?)"
)
_COMPARE = {
    "<": operator.lt,
    "<=": operator.le,
    ">": operator.gt,
    ">=": operator.ge,
    "!=": operator.ne,
}


@dataclass(frozen=True)
class ParamSpec:
    """What ``Param`` records about one parameter (DATA_MODEL.md §5.1)."""

    default: ParamDefault
    choices: tuple[ParamValue, ...] | None = None
    min: float | None = None
    max: float | None = None
    label_key: str | None = None
    tooltip_key: str | None = None
    advanced: bool = False
    unit: str | None = None
    odd_only: bool = False
    constraint: str | None = None
    visible_if: tuple[str, tuple[ParamValue, ...]] | None = None
    essential: bool = False
    control: ParamControl | None = None
    preview: bool = False

    @property
    def type(self) -> str:
        """Schema type (DATA_MODEL.md §5.2): ``enum`` with choices, else from the default."""
        if self.choices is not None:
            return "enum"
        if isinstance(self.default, tuple):
            return "wavelength_ranges"
        if isinstance(self.default, SearchSpace):
            return "search_space"
        if isinstance(self.default, SearchOption):
            return "block_ref"
        return _TYPE_NAMES[type(self.default)]

    def to_dict(self, param_id: str, block_id: str) -> dict[str, JSONValue]:
        """Parameter entry of ``GET /blocks/{block_id}`` (optional fields only when set)."""
        key = f"blocks.{block_id}.params.{param_id}"
        out: dict[str, JSONValue] = {"param_id": param_id, "type": self.type}
        default = self.default
        if isinstance(default, SearchSpace):
            out["default"] = cast(JSONValue, default.to_json())
        elif isinstance(default, SearchOption):
            out["default"] = _ref_json(default)
        elif isinstance(default, tuple):
            out["default"] = [list(pair) for pair in default]
        else:
            out["default"] = default
        if self.min is not None:
            out["min"] = self.min
        if self.max is not None:
            out["max"] = self.max
        if self.odd_only:
            out["odd_only"] = True
        if self.choices is not None:
            out["choices"] = list(self.choices)
        if self.unit is not None:
            out["unit"] = self.unit
        if self.constraint is not None:
            out["constraint"] = self.constraint
        if self.visible_if is not None:
            out["visible_if"] = {"param_id": self.visible_if[0], "values": list(self.visible_if[1])}
        if self.essential:
            out["essential"] = True
        if self.control is not None:
            out["control"] = self.control
        if self.preview:
            out["preview"] = True
        out["label_key"] = self.label_key or key
        out["tooltip_key"] = self.tooltip_key or f"{key}.tip"
        out["advanced"] = self.advanced
        return out


def Param[T: ParamDefault](
    default: T,
    *,
    choices: tuple[T, ...] | None = None,
    min: float | None = None,
    max: float | None = None,
    label_key: str | None = None,
    tooltip_key: str | None = None,
    advanced: bool = False,
    unit: str | None = None,
    odd_only: bool = False,
    constraint: str | None = None,
    visible_if: tuple[str, tuple[ParamValue, ...]] | None = None,
    essential: bool = False,
    control: ParamControl | None = None,
    preview: bool = False,
) -> T:
    """Declare a block parameter as a field of the block's frozen params dataclass.

    ``ddof: int = Param(1, choices=(0, 1))`` gives the field the default ``1`` and
    records the ``ParamSpec`` in the field's metadata. The type follows the default
    (``int``, ``float``, ``bool``, ``str`` -> ``string``) or is ``enum`` when
    ``choices`` are given (DATA_MODEL.md §5). A tuple of ``(low, high)`` pairs as default
    makes a ``wavelength_ranges`` parameter (``ranges: WavelengthRanges =
    Param(((1100.0, 2500.0),))``): pairs in either order, stored as ``(min, max)``, in
    the unit of the input axis, checked against the axis by the block at run time.
    A :class:`SearchSpace` default makes a ``search_space`` parameter (T2.10c), a
    :class:`SearchOption` default a ``block_ref`` parameter (T2.10d).
    ``constraint`` (``"polyorder < window"``)
    and ``visible_if`` (``("method", ("a", "b"))``) name other parameters; they are
    checked by :func:`param_specs`.
    ``essential``, ``control`` and ``preview`` only tell the Block Panel how to show the
    parameter (DATA_MODEL.md §9.4); they never change its value or validation.
    """
    if isinstance(default, tuple):
        ranges = _ranges_value(default)
        if ranges is None:
            raise ValueError(f"default {default!r} must be one or more (low, high) number pairs")
        if choices is not None:
            raise ValueError("choices is not allowed for wavelength_ranges parameters")
        default = cast(T, ranges)
    elif isinstance(default, SearchSpace):
        if choices is not None or search_space_value(default.to_json()) != default:
            raise ValueError(f"default {default!r} must be a valid search space without choices")
    elif isinstance(default, SearchOption):
        if choices is not None or block_ref_value(_ref_json(default)) != default:
            raise ValueError(f"default {default!r} must be a valid block_ref without choices")
    elif type(default) not in _TYPE_NAMES:
        raise TypeError(
            f"default must be an int, float, bool or str (or a tuple of pairs), got {default!r}"
        )
    for label, bound in (("default", default), ("min", min), ("max", max)):
        if isinstance(bound, float) and not math.isfinite(bound):
            raise ValueError(f"{label} must be finite, got {bound}")
    numeric = choices is None and type(default) in (int, float)
    if not numeric:
        used = {"min": min, "max": max, "unit": unit, "constraint": constraint}
        for label in (k for k, v in used.items() if v is not None):
            raise ValueError(f"{label} is only allowed for int and float parameters")
    if odd_only and (choices is not None or type(default) is not int):
        raise ValueError("odd_only is only allowed for int parameters")
    if choices is not None:
        if not any(type(c) is type(default) and c == default for c in choices):
            raise ValueError(f"default {default!r} is not one of the choices {choices!r}")
        if not all(type(c) is type(default) for c in choices):
            raise ValueError(f"choices {choices!r} must all have the type of the default")
        if len(set(choices)) != len(choices):
            raise ValueError(f"choices {choices!r} has duplicates")
    if min is not None and max is not None and min > max:
        raise ValueError(f"min {min} is greater than max {max}")
    if numeric:
        number = cast(float, default)
        if (min is not None and number < min) or (max is not None and number > max):
            raise ValueError(f"default {default} is outside [{min}, {max}]")
    if odd_only and cast(int, default) % 2 == 0:
        raise ValueError(f"default {default} is not odd (odd_only)")
    if unit is not None and not unit:
        raise ValueError("unit must be a non-empty string")
    if constraint is not None and not _CONSTRAINT.fullmatch(constraint):
        raise ValueError(
            f"constraint {constraint!r} must look like '<param> <op> <param or number>' "
            "with op one of < <= > >= !="
        )
    if visible_if is not None and (not _SNAKE.fullmatch(visible_if[0]) or not visible_if[1]):
        raise ValueError("visible_if must be (param_id, (value, ...)) with at least one value")
    if control is not None and control not in PARAM_CONTROLS:
        raise ValueError(f"control {control!r} must be one of {sorted(PARAM_CONTROLS)}")
    scalar_choices = cast(tuple[ParamValue, ...] | None, choices)
    spec = ParamSpec(
        default, scalar_choices, min, max, label_key, tooltip_key, advanced,
        unit, odd_only, constraint, visible_if, essential, control, preview,
    )  # fmt: skip
    return cast(T, field(default=default, metadata={_PARAM_SPEC: spec}))


@dataclass(frozen=True)
class NoParams:
    """Params type of a block without parameters."""


def param_specs(params_type: type) -> tuple[tuple[str, ParamSpec], ...]:
    """``(name, ParamSpec)`` for every field of a params dataclass, in field order.

    Raises ``TypeError`` if ``params_type`` is not a frozen dataclass or a field was not
    declared with ``Param``.
    """
    label = params_type.__name__
    params = getattr(params_type, "__dataclass_params__", None)
    if not dataclasses.is_dataclass(params_type) or not getattr(params, "frozen", False):
        raise TypeError(f"{label} must be a frozen dataclass")
    specs: list[tuple[str, ParamSpec]] = []
    for f in dataclasses.fields(params_type):
        spec = f.metadata.get(_PARAM_SPEC)
        if not isinstance(spec, ParamSpec):
            raise TypeError(f"{label}.{f.name} must be declared with Param(...)")
        # Annotations are strings under ``from __future__ import annotations``.
        annotation = f.type if isinstance(f.type, str) else getattr(f.type, "__name__", "")
        expected = _ANNOTATIONS.get(annotation)
        if expected is not None and type(spec.default) is not expected:
            raise TypeError(
                f"{label}.{f.name} is annotated {annotation} but its default is "
                f"{spec.default!r} ({type(spec.default).__name__})"
            )
        specs.append((f.name, spec))
    by_name = dict(specs)
    for name, spec in specs:
        _check_references(f"{label}.{name}", name, spec, by_name)
    defaults = {name: spec.default for name, spec in specs}
    for name, spec in specs:
        if spec.constraint is not None and not _constraint_holds(spec.constraint, defaults):
            raise ValueError(f"{label}.{name}: defaults break the constraint {spec.constraint!r}")
    return tuple(specs)


def _check_references(
    where: str, name: str, spec: ParamSpec, by_name: dict[str, ParamSpec]
) -> None:
    """Check that ``constraint`` and ``visible_if`` name suitable other parameters."""
    if spec.constraint is not None:
        left, _, right = cast(re.Match[str], _CONSTRAINT.fullmatch(spec.constraint)).groups()
        if left != name:
            raise ValueError(f"{where}: constraint {spec.constraint!r} must start with {name!r}")
        if right[0].isalpha():
            other = by_name.get(right)
            if right == name or other is None or other.type not in ("int", "float"):
                raise ValueError(
                    f"{where}: constraint {spec.constraint!r} must compare with another "
                    "int or float parameter or a number"
                )
    if spec.visible_if is not None:
        target_id, values = spec.visible_if
        target = by_name.get(target_id)
        if target_id == name or target is None or target.type not in ("bool", "enum"):
            raise ValueError(f"{where}: visible_if must name another bool or enum parameter")
        for value in values:
            if _value_problem(target, value)[0] is not None:
                raise ValueError(
                    f"{where}: visible_if value {value!r} is not valid for {target_id!r}"
                )


def _ranges_value(value: object) -> WavelengthRanges | None:
    """``value`` as sorted ``(low, high)`` float pairs, or ``None`` if it is not a
    non-empty list/tuple of pairs of finite numbers (``wavelength_ranges``, §5.2)."""
    if not isinstance(value, list | tuple) or not value:
        return None
    pairs: list[tuple[float, float]] = []
    for pair in cast(list[object] | tuple[object, ...], value):
        if not isinstance(pair, list | tuple):
            return None
        numbers = cast(list[object] | tuple[object, ...], pair)
        if len(numbers) != 2 or not all(type(v) in (int, float) for v in numbers):
            return None
        try:
            low, high = (float(cast(float, v)) for v in numbers)
        except OverflowError:  # a JSON integer too large for a float
            return None
        if not (math.isfinite(low) and math.isfinite(high)):
            return None
        pairs.append((min(low, high), max(low, high)))
    return tuple(pairs)


def search_space_value(value: object) -> SearchSpace | None:
    """``value`` as a :class:`SearchSpace`, or ``None`` if it is not a non-empty list of
    non-empty slots whose items are ``null`` or ``{"block_id": str, "params"?: object}``.
    Block ids and option params are checked against the registry where the search runs."""
    if not isinstance(value, list) or not value:
        return None
    slots: list[tuple[SearchOption | None, ...]] = []
    for slot in cast(list[object], value):
        if not isinstance(slot, list) or not slot:
            return None
        options: list[SearchOption | None] = []
        for item in cast(list[object], slot):
            option = None if item is None else block_ref_value(item)
            if item is not None and option is None:
                return None
            options.append(option)
        slots.append(tuple(options))
    return SearchSpace(tuple(slots))


def block_ref_value(value: object) -> SearchOption | None:
    """``value`` as a :class:`SearchOption`, or ``None`` if it is not
    ``{"block_id": str, "params"?: object}`` (a ``search_space`` option, a ``block_ref``
    value). The block id and params are checked against the registry where it is used."""
    if not isinstance(value, dict):
        return None
    entry = cast(dict[object, object], value)
    block_id, params = entry.get("block_id"), entry.get("params", {})
    if set(entry) - {"block_id", "params"} or not isinstance(block_id, str):
        return None
    if not isinstance(params, dict):
        return None
    if not all(isinstance(k, str) for k in cast(dict[object, object], params)):
        return None
    return SearchOption(block_id, cast(dict[str, JSONValue], params))


def _ref_json(ref: SearchOption) -> dict[str, JSONValue]:
    return {"block_id": ref.block_id, "params": dict(ref.params)}


def _value_problem(spec: ParamSpec, value: object) -> tuple[str | None, ParamDefault]:
    """``(reason, value)``: the §5.3 reason the value is invalid (or ``None``) and the
    value converted to the parameter type (``int`` -> ``float`` for floats)."""
    kind = spec.type
    if kind == "wavelength_ranges":
        ranges = _ranges_value(value)
        return ("type", None) if ranges is None else (None, ranges)
    if kind == "search_space":
        if isinstance(value, SearchSpace):  # the default
            return None, value
        space = search_space_value(value)
        return ("type", None) if space is None else (None, space)
    if kind == "block_ref":
        if isinstance(value, SearchOption):  # the default
            return None, value
        ref = block_ref_value(value)
        return ("type", None) if ref is None else (None, ref)
    if kind == "enum":
        choices = cast(tuple[ParamValue, ...], spec.choices)
        if type(choices[0]) is float and type(value) is int:
            value = float(value)  # JSON has one number type: 1.0 arrives as 1
        ok = any(type(c) is type(value) and c == value for c in choices)
        return (None, cast(ParamValue, value)) if ok else ("not_a_choice", None)
    if kind in ("bool", "string", "int"):
        expected = {"bool": bool, "string": str, "int": int}[kind]
        if type(value) is not expected:
            return "type", None
        checked = cast(ParamValue, value)
    else:  # float: JSON integers are accepted and stored as float
        if type(value) not in (int, float):
            return "type", None
        try:
            checked = float(cast(float, value))
        except OverflowError:
            return "type", None
        if not math.isfinite(checked):
            return "type", None
    if kind in ("int", "float"):
        number = cast(float, checked)
        if spec.min is not None and number < spec.min:
            return "below_min", checked
        if spec.max is not None and number > spec.max:
            return "above_max", checked
        if spec.odd_only and cast(int, checked) % 2 == 0:
            return "not_odd", checked
    return None, checked


def _constraint_holds(constraint: str, values: Mapping[str, ParamDefault]) -> bool:
    left, op, right = cast(re.Match[str], _CONSTRAINT.fullmatch(constraint)).groups()
    other = values[right] if right[0].isalpha() else float(right)
    return bool(_COMPARE[op](cast(float, values[left]), cast(float, other)))


def parse_params[P](params_type: type[P], values: Mapping[str, object]) -> P:
    """Build a params dataclass from the JSON object of ``nodes[].params``.

    Missing parameters take their default; JSON integers are accepted for ``float``
    parameters. The first problem raises :class:`~vibechem_core.errors.ParamError`
    with code ``BLOCK_PARAM_INVALID`` and ``params`` ``param_id``, ``reason`` (one of
    ``unknown``, ``type``, ``below_min``, ``above_max``, ``not_odd``,
    ``not_a_choice``, ``constraint``; a ``wavelength_ranges`` value that is not one or
    more pairs of finite numbers gives ``type``) and, when known, ``value`` or ``constraint``
    (DATA_MODEL.md §5.3); ``values`` that is not an object gives ``reason`` ``type``
    without ``param_id``. Definition mistakes raise ``TypeError``/``ValueError`` as in
    :func:`param_specs`.
    """
    specs = param_specs(params_type)
    if not isinstance(values, Mapping):  # pyright: ignore[reportUnnecessaryIsInstance]
        raise ParamError(BLOCK_PARAM_INVALID, {"reason": "type"})  # params is not an object
    known = {name for name, _ in specs}
    for key in values:
        if key not in known:
            raise ParamError(BLOCK_PARAM_INVALID, {"param_id": str(key), "reason": "unknown"})
    parsed: dict[str, ParamDefault] = {}
    for name, spec in specs:
        value = values.get(name, spec.default)
        reason, checked = _value_problem(spec, value)
        if reason is not None:
            details: dict[str, ErrorParam] = {"param_id": name, "reason": reason}
            if type(value) in (str, int, bool) or (type(value) is float and math.isfinite(value)):
                details["value"] = cast(ParamValue, value)
            raise ParamError(BLOCK_PARAM_INVALID, details)
        parsed[name] = checked
    for name, spec in specs:
        if spec.constraint is not None and not _constraint_holds(spec.constraint, parsed):
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {"param_id": name, "reason": "constraint", "constraint": spec.constraint},
            )
    return params_type(**parsed)


# ---- Ports --------------------------------------------------------------------------


@dataclass(frozen=True)
class Port:
    """A named, typed input or output of a block (DATA_MODEL.md §4.3)."""

    port_id: str
    port_type: str
    required: bool = True
    multiple: bool = False
    requires: tuple[str, ...] = ()
    rows_match: str | None = None
    axis_match: str | None = None
    refit_per_fold: bool = False

    def __post_init__(self) -> None:
        if not _SNAKE.fullmatch(self.port_id):
            raise ValueError(f"port_id {self.port_id!r} must be snake_case")
        if self.port_type not in PORT_TYPES:
            raise ValueError(f"unknown port type {self.port_type!r}; one of {sorted(PORT_TYPES)}")
        unknown = set(self.requires) - REQUIREMENTS
        if unknown:
            raise ValueError(f"unknown requires {sorted(unknown)}; one of {sorted(REQUIREMENTS)}")
        if self.refit_per_fold and self.port_type not in ("Model", "Transform"):
            raise ValueError("refit_per_fold is only allowed on Model or Transform inputs")

    @property
    def is_plain(self) -> bool:
        """True when only ``port_id`` and ``port_type`` are set (required of outputs)."""
        return self == Port(self.port_id, self.port_type)

    def to_dict(self, direction: Literal["input", "output"]) -> dict[str, JSONValue]:
        """Port declaration as in ``GET /blocks`` (optional input fields only when set)."""
        out: dict[str, JSONValue] = {"port_id": self.port_id, "port_type": self.port_type}
        if direction == "output":
            return out
        out |= {"required": self.required, "multiple": self.multiple}
        if self.requires:
            out["requires"] = list(self.requires)
        if self.rows_match is not None:
            out["rows_match"] = self.rows_match
        if self.axis_match is not None:
            out["axis_match"] = self.axis_match
        if self.refit_per_fold:
            out["refit_per_fold"] = True
        return out


def port(
    port_id: str,
    port_type: str,
    *,
    required: bool = True,
    multiple: bool = False,
    requires: tuple[str, ...] = (),
    rows_match: str | None = None,
    axis_match: str | None = None,
    refit_per_fold: bool = False,
) -> Port:
    """Declare a port: ``inputs = (port("spectra", "Spectra"),)``."""
    return Port(
        port_id, port_type, required, multiple, requires, rows_match, axis_match, refit_per_fold
    )


# ---- Fitted state -------------------------------------------------------------------


@dataclass(frozen=True, eq=False)
class FittedRows:
    """Fingerprint and sorted unique ``row_index`` values of training rows (DATA_MODEL.md §4.2).

    Stored as a first-class optional attribute on :class:`State` (outside ``values`` and
    ``arrays``) so existing state serialisation and golden hashes stay unchanged while
    ``validate.test_set`` can detect any run-time overlap with training rows.
    """

    source_id: str
    row_index: NDArray[np.int64]
    row_index_sha256: str

    def __init__(
        self,
        source_id: str,
        row_index: ArrayLike,
        row_index_sha256: str | None = None,
    ) -> None:
        if not isinstance(source_id, str) or not source_id:  # pyright: ignore[reportUnnecessaryIsInstance]
            raise ValueError("FittedRows.source_id must be a non-empty str")
        arr = np.unique(np.asarray(row_index, dtype=np.int64).ravel())
        arr.flags.writeable = False
        digest = hashlib.sha256(np.ascontiguousarray(arr, dtype="<i8").tobytes()).hexdigest()
        if row_index_sha256 is not None and row_index_sha256 != digest:
            raise ValueError("FittedRows.row_index_sha256 does not match row_index")
        object.__setattr__(self, "source_id", source_id)
        object.__setattr__(self, "row_index", arr)
        object.__setattr__(self, "row_index_sha256", digest)

    @classmethod
    def from_spectra(cls, spectra: SpectralDataset) -> FittedRows:
        """Build from the training ``SpectralDataset``."""
        return cls(spectra.source_id, spectra.row_index)

    @property
    def n(self) -> int:
        return int(self.row_index.size)

    def to_dict(self) -> dict[str, JSONValue]:
        """Summary object of DATA_MODEL.md §4.2 (``source_id``, ``row_index_sha256``, ``n``)."""
        return {
            "source_id": self.source_id,
            "row_index_sha256": self.row_index_sha256,
            "n": self.n,
        }

    def overlapping_rows(self, spectra: SpectralDataset) -> NDArray[np.int64]:
        """Sorted ``row_index`` values shared with ``spectra`` from the same source."""
        if spectra.source_id != self.source_id:
            return np.empty(0, dtype=np.int64)
        return np.intersect1d(self.row_index, spectra.row_index).astype(np.int64, copy=False)

    def overlaps(self, spectra: SpectralDataset) -> bool:
        """True if any row of ``spectra`` (same source) was used to fit this state."""
        return bool(self.overlapping_rows(spectra).size)

    def __reduce__(self) -> tuple[type[FittedRows], tuple[str, NDArray[np.int64], str]]:
        return (FittedRows, (self.source_id, self.row_index, self.row_index_sha256))


@dataclass(frozen=True, eq=False)
class State:
    """Fitted state of a block: JSON values plus named arrays, never a Python object.

    ``values`` must be JSON (str, finite int/float, bool, None, lists, dicts with str
    keys) and are deep-copied; arrays are stored as private read-only copies; both
    mappings are read-only. ``fitted_rows`` optionally records the training rows' source
    and ``row_index`` fingerprint for run-time leakage checks (DATA_MODEL.md §4.2, §4.6).
    A state can be sent to a worker process (pickled in memory only, ADR-007); it is
    never saved with pickle.
    """

    values: Mapping[str, JSONValue]
    arrays: Mapping[str, NDArray[Any]]
    fitted_rows: FittedRows | None = None
    block_id: str | None = None
    block_version: str | None = None

    def __init__(
        self,
        values: Mapping[str, object] | None = None,
        arrays: Mapping[str, ArrayLike] | None = None,
        fitted_rows: FittedRows | None = None,
        block_id: str | None = None,
        block_version: str | None = None,
    ) -> None:
        frozen: dict[str, NDArray[Any]] = {}
        for name, value in (arrays or {}).items():
            if not isinstance(name, str):  # pyright: ignore[reportUnnecessaryIsInstance]
                raise TypeError(f"state array name {name!r} must be a str")
            array = np.array(value)
            if array.dtype.hasobject:
                raise TypeError(f"state array {name!r} has dtype object (not saveable, ADR-007)")
            array.flags.writeable = False
            frozen[name] = array
        copied = {str(k): _json_copy(v, k) for k, v in (values or {}).items()}
        object.__setattr__(self, "values", MappingProxyType(copied))
        object.__setattr__(self, "arrays", MappingProxyType(frozen))
        object.__setattr__(self, "fitted_rows", fitted_rows)
        object.__setattr__(self, "block_id", block_id)
        object.__setattr__(self, "block_version", block_version)

    def with_fitted_rows(self, fitted_rows: FittedRows | None) -> State:
        """Return a copy of this state with ``fitted_rows`` attached."""
        return State(
            dict(self.values),
            dict(self.arrays),
            fitted_rows=fitted_rows,
            block_id=self.block_id,
            block_version=self.block_version,
        )

    def with_block(self, block_id: str | None, block_version: str | None = None) -> State:
        """Return a copy of this state stamped with ``block_id`` and ``block_version`` (R35)."""
        return State(
            dict(self.values),
            dict(self.arrays),
            fitted_rows=self.fitted_rows,
            block_id=block_id,
            block_version=block_version,
        )

    def __reduce__(
        self,
    ) -> tuple[
        type[State],
        tuple[dict[str, JSONValue], dict[str, Any], FittedRows | None, str | None, str | None],
    ]:
        return (
            State,
            (
                dict(self.values),
                dict(self.arrays),
                self.fitted_rows,
                self.block_id,
                self.block_version,
            ),
        )


def _json_copy(value: object, path: str) -> JSONValue:
    """Deep copy of a JSON value; ``TypeError`` for anything else (ADR-007)."""
    if value is None or isinstance(value, str | bool | int):
        return cast(JSONValue, value)
    if isinstance(value, float):
        if not math.isfinite(value):
            raise TypeError(f"state value {path!r} is not finite (not JSON)")
        return float(value)
    if isinstance(value, list | tuple):
        items = cast(list[object] | tuple[object, ...], value)
        return [_json_copy(v, f"{path}[{i}]") for i, v in enumerate(items)]
    if isinstance(value, dict):
        entries = cast(dict[object, object], value)
        if not all(isinstance(k, str) for k in entries):
            raise TypeError(f"state value {path!r} has non-string keys (not JSON)")
        return {str(k): _json_copy(v, f"{path}.{k}") for k, v in entries.items()}
    raise TypeError(
        f"state value {path!r} is a {type(value).__name__}, not JSON; store arrays in "
        "State.arrays and convert NumPy scalars with .item() (ADR-007)"
    )


STATE_VERSION = 1
"""Version of the state directory layout written by :func:`save_state`."""
_STATE_KEYS = {"state_version", "values", "arrays"}


def save_state(state: State, directory: str | os.PathLike[str]) -> None:
    """Save ``state`` into ``directory`` (created if missing) as JSON + ``.npy``.

    Layout (ADR-007): ``state.json`` = ``{"state_version": 1, "values": {...},
    "arrays": [name, ...]}`` and ``arrays/<i>.npy`` for the i-th name. Files are
    named by position, so array names never become file names. ``state.json`` is
    written last. Raises ``FileExistsError`` if ``directory`` already holds a state
    (``state.json`` or ``arrays/``), so no stale array files can be mixed in.
    """
    root = Path(directory)
    root.mkdir(parents=True, exist_ok=True)
    if (root / "state.json").exists():
        raise FileExistsError(f"{root / 'state.json'} already exists")
    (root / "arrays").mkdir()
    names = list(state.arrays)
    for i, array in enumerate(state.arrays.values()):
        np.save(root / "arrays" / f"{i}.npy", array, allow_pickle=False)
    doc = {"state_version": STATE_VERSION, "values": dict(state.values), "arrays": names}
    text = json.dumps(doc, allow_nan=False, ensure_ascii=False, indent=1)
    (root / "state.json").write_text(text, encoding="utf-8")


def load_state(directory: str | os.PathLike[str]) -> State:
    """Load a state saved by :func:`save_state`; arrays use ``allow_pickle=False``.

    Raises ``FileNotFoundError`` for a missing file and ``ValueError`` for invalid
    content (the engine maps it to ``MODEL_PACKAGE_INVALID``, DATA_MODEL.md §7).
    """
    root = Path(directory)
    text = (root / "state.json").read_text(encoding="utf-8")
    try:
        doc: object = json.loads(text, parse_constant=_reject_constant, parse_float=_finite_float)
    except json.JSONDecodeError as exc:
        raise ValueError(f"state.json is not valid JSON: {exc}") from None
    except RecursionError:
        raise ValueError("state.json is nested too deeply") from None
    problem = _state_doc_problem(doc)
    if problem:
        raise ValueError(f"state.json {problem}")
    entries = cast(dict[str, Any], doc)
    arrays: dict[str, NDArray[Any]] = {}
    for i, name in enumerate(cast(list[str], entries["arrays"])):
        try:
            loaded: object = np.load(root / "arrays" / f"{i}.npy", allow_pickle=False)
        except EOFError:
            raise ValueError(f"arrays/{i}.npy is empty (state array {name!r})") from None
        except (tokenize.TokenError, SyntaxError, TypeError, OverflowError, RecursionError) as exc:
            raise ValueError(f"arrays/{i}.npy is damaged (state array {name!r}): {exc}") from None
        if isinstance(loaded, np.ndarray):
            arrays[name] = cast(NDArray[Any], loaded)
            continue
        if hasattr(loaded, "close"):  # an .npz archive keeps its file open
            cast(Any, loaded).close()
        raise ValueError(f"arrays/{i}.npy is not a .npy array (state array {name!r})")
    try:  # the JSON parser's depth limit differs by platform; copying values recurses too
        return State(cast(dict[str, object], entries["values"]), arrays)
    except RecursionError:
        raise ValueError("state.json is nested too deeply") from None


def _state_doc_problem(doc: object) -> str | None:
    """What is wrong with a parsed ``state.json``, or ``None``."""
    if not isinstance(doc, dict):
        return "must be a JSON object"
    entries = cast(dict[str, object], doc)
    if set(entries) - _STATE_KEYS:
        return f"has unknown keys {sorted(set(entries) - _STATE_KEYS)}"
    version, values, names = (entries.get(k) for k in ("state_version", "values", "arrays"))
    if type(version) is not int or version != STATE_VERSION:
        return f"has state_version {version!r}; expected {STATE_VERSION}"
    if not isinstance(values, dict):
        return "'values' must be an object"
    if not isinstance(names, list) or not all(
        isinstance(n, str) for n in cast(list[object], names)
    ):
        return "'arrays' must be a list of str"
    array_names = cast(list[str], names)
    if len(set(array_names)) != len(array_names):
        return f"'arrays' has duplicate names {array_names}"
    return None


def _reject_constant(constant: str) -> object:
    raise ValueError(f"state.json value {constant} is not JSON (not finite)")


def _finite_float(text: str) -> float:
    value = float(text)
    if not math.isfinite(value):
        raise ValueError(f"state.json value {text} is not finite")
    return value


# ---- Block --------------------------------------------------------------------------


@dataclass(frozen=True)
class BlockMeta:
    """Checked metadata of a block class; :meth:`to_dict` is its ``GET /blocks`` entry."""

    block_id: str
    version: str
    block_class: str
    icon: str
    fitted: bool
    tier: str
    references: tuple[str, ...]
    inputs: tuple[Port, ...]
    outputs: tuple[Port, ...]
    params: tuple[tuple[str, ParamSpec], ...]
    cost: Literal["light", "heavy"] = "light"
    implementation: tuple[str, str] = ("vibechem", "")
    custom_panel: str | None = None
    #: Last version that changed what the block calculates; later ones only added to it.
    results_version: str = ""

    @property
    def title_key(self) -> str:
        return f"blocks.{self.block_id}.title"

    @property
    def tooltip_key(self) -> str:
        return f"blocks.{self.block_id}.tip"

    @property
    def search_key(self) -> str:
        """Comma-separated search aliases per language (DATA_MODEL.md §2.3)."""
        return f"blocks.{self.block_id}.search"

    def to_dict(self) -> dict[str, JSONValue]:
        return {
            "block_id": self.block_id,
            "version": self.version,
            "block_class": self.block_class,
            "title_key": self.title_key,
            "tooltip_key": self.tooltip_key,
            "search_key": self.search_key,
            "icon": self.icon,
            "fitted": self.fitted,
            "cost": self.cost,
            "tier": self.tier,
            "inputs": [p.to_dict("input") for p in self.inputs],
            "outputs": [p.to_dict("output") for p in self.outputs],
        }

    def to_detail_dict(self) -> dict[str, JSONValue]:
        """``GET /blocks/{block_id}``: the list entry plus params (DATA_MODEL.md §2.3, §5)."""
        library, function = self.implementation
        detail: dict[str, JSONValue] = {
            "params": [spec.to_dict(name, self.block_id) for name, spec in self.params],
            "references": list(self.references),
            "implementation": {"library": library, "function": function},
            "help_key": f"blocks.{self.block_id}.help",
            "custom_panel": self.custom_panel,
        }
        return self.to_dict() | detail


class Block:
    """Base class of every block. Subclasses set the class attributes below.

    ``block_class`` defaults to the first segment of ``block_id`` and ``tier`` to
    ``"P0"``. ``implementation`` is ``(library, function)`` for ``GET /blocks/{id}``
    and reports; it defaults to :meth:`default_implementation`. ``custom_panel`` names
    a custom inspector panel (ADR-005), ``None`` for the generated form. ``results_version``
    is the last version that changed results for the same settings; by default ``version``, so
    set it only when a later version merely added a setting or a warning.
    """

    block_id: ClassVar[str]
    version: ClassVar[str]
    icon: ClassVar[str]
    fitted: ClassVar[bool]
    inputs: ClassVar[tuple[Port, ...]]
    outputs: ClassVar[tuple[Port, ...]]
    references: ClassVar[tuple[str, ...]] = ()
    params_type: ClassVar[type] = NoParams
    block_class: ClassVar[str | None] = None
    cost: ClassVar[Literal["light", "heavy"]] = "light"
    tier: ClassVar[str] = "P0"
    implementation: ClassVar[tuple[str, str] | None] = None
    custom_panel: ClassVar[str | None] = None
    results_version: ClassVar[str | None] = None

    def __init_subclass__(cls, **kwargs: Any) -> None:
        super().__init_subclass__(**kwargs)
        for method_name in ("fit", "apply"):
            orig = cls.__dict__.get(method_name)
            if callable(orig) and not getattr(orig, "_vibechem_guarded", False):
                setattr(cls, method_name, _guard_block_method(orig, method_name))

    # The engine calls these with the inputs as keyword arguments (one per port_id),
    # so the base signatures are open; each block declares its own typed signature.
    def fit(self, *args: Any, **kwargs: Any) -> State:
        """Fit on training rows and return the state (fitted blocks only)."""
        raise NotImplementedError(f"{type(self).__name__} does not implement fit")

    def apply(self, *args: Any, **kwargs: Any) -> Any:
        """Transform inputs into outputs (fitted blocks also receive ``state``)."""
        raise NotImplementedError(f"{type(self).__name__} does not implement apply")

    @classmethod
    def default_implementation(cls) -> tuple[str, str]:
        """``("vibechem", "<module>.<class>")``: our own code."""
        return ("vibechem", f"{cls.__module__}.{cls.__qualname__}")

    @classmethod
    def metadata(cls) -> BlockMeta:
        """Check the class definition and return its metadata.

        Raises ``TypeError``/``ValueError`` describing the first definition mistake.
        """
        name = cls.__name__
        for attr in ("block_id", "version", "icon", "fitted", "inputs", "outputs"):
            if not hasattr(cls, attr):
                raise TypeError(f"{name} must define {attr}")
        # Read as plain objects: subclasses may set any value; this is where it is checked.
        raw: dict[str, object] = {
            a: getattr(cls, a)
            for a in ("block_id", "version", "icon", "fitted", "references", "block_class")
        }
        block_id, version, icon = raw["block_id"], raw["version"], raw["icon"]
        if not isinstance(block_id, str) or not _BLOCK_ID.fullmatch(block_id):
            raise ValueError(f"{name}.block_id {block_id!r} must look like 'class.name'")
        if not isinstance(version, str) or not _SEMVER.fullmatch(version):
            raise ValueError(f"{name}.version {version!r} must be a semantic version x.y.z")
        results_version = version if cls.results_version is None else cls.results_version
        if not _SEMVER.fullmatch(results_version) or _semver(results_version) > _semver(version):
            raise ValueError(
                f"{name}.results_version {results_version!r} must be a version up to {version}"
            )
        if not isinstance(icon, str) or not icon:
            raise ValueError(f"{name}.icon must be a non-empty string")
        if not isinstance(raw["fitted"], bool):
            raise TypeError(f"{name}.fitted must be a bool")
        if cls.tier not in TIERS:
            raise ValueError(f"{name}.tier {cls.tier!r} must be one of {TIERS}")
        if cls.cost not in COSTS:
            raise ValueError(f"{name}.cost {cls.cost!r} must be one of {COSTS}")
        block_class = raw["block_class"]
        if block_class is None:
            block_class = block_id.partition(".")[0]
        if not isinstance(block_class, str) or not _SNAKE.fullmatch(block_class):
            raise ValueError(f"{name}.block_class {block_class!r} must be snake_case")
        references = raw["references"]
        if not isinstance(references, tuple) or not all(
            isinstance(r, str) and r for r in cast(tuple[object, ...], references)
        ):
            raise TypeError(f"{name}.references must be a tuple of non-empty strings")
        _check_ports(name, cls.inputs, cls.outputs)
        implementation = cast(
            object,
            cls.default_implementation() if cls.implementation is None else cls.implementation,
        )
        if not (
            isinstance(implementation, tuple)
            and len(cast(tuple[object, ...], implementation)) == 2
            and all(isinstance(v, str) and v for v in cast(tuple[object, ...], implementation))
        ):
            raise TypeError(f"{name}.implementation must be (library, function), non-empty str")
        custom_panel = cast(object, cls.custom_panel)
        if custom_panel is not None and (not isinstance(custom_panel, str) or not custom_panel):
            raise TypeError(f"{name}.custom_panel must be None or a non-empty string")
        if cls.apply is Block.apply:
            raise TypeError(f"{name} must implement apply")
        if cls.fitted != (cls.fit is not Block.fit):
            raise TypeError(f"{name}: fit must be implemented exactly when fitted = True")
        return BlockMeta(
            block_id=cls.block_id,
            version=cls.version,
            block_class=block_class,
            icon=cls.icon,
            fitted=cls.fitted,
            tier=cls.tier,
            cost=cls.cost,
            references=cls.references,
            inputs=cls.inputs,
            outputs=cls.outputs,
            params=param_specs(cls.params_type),
            implementation=cast(tuple[str, str], implementation),
            custom_panel=custom_panel,
            results_version=results_version,
        )


def _semver(version: str) -> tuple[int, ...]:
    return tuple(int(part) for part in version.split("."))


def _check_ports(name: str, inputs: object, outputs: object) -> None:
    for label, ports in (("inputs", inputs), ("outputs", outputs)):
        if not isinstance(ports, tuple) or not all(
            isinstance(p, Port) for p in cast(tuple[object, ...], ports)
        ):
            raise TypeError(f"{name}.{label} must be a tuple of port(...) declarations")
        ids = [p.port_id for p in cast(tuple[Port, ...], ports)]
        if len(set(ids)) != len(ids):
            raise ValueError(f"{name}.{label} has duplicate port_ids {ids}")
    input_ports = cast(tuple[Port, ...], inputs)
    single = {p.port_id for p in input_ports if not p.multiple}
    for p in input_ports:
        for other in (p.rows_match, p.axis_match):
            if other is not None and (other == p.port_id or other not in single):
                raise ValueError(
                    f"{name}: input {p.port_id!r} must match another single input, not {other!r}"
                )
    for p in cast(tuple[Port, ...], outputs):
        if not p.is_plain:
            raise ValueError(f"{name}: output {p.port_id!r} may only set port_id and port_type")


def _block_class_of(block: Block) -> str:
    cls_name = getattr(block, "block_class", None)
    if isinstance(cls_name, str):
        return cls_name
    block_id = getattr(block, "block_id", "")
    return block_id.partition(".")[0] if isinstance(block_id, str) else ""


def _guard_block_method(func: Any, method_name: str) -> Any:
    """Wrap ``Block.fit`` / ``Block.apply`` with the NaN guard (R24/R26) and state
    ``block_id`` stamp/check (R35)."""
    param_names = tuple(inspect.signature(func).parameters)[1:]  # skip self

    @functools.wraps(func)
    def wrapped(self: Block, *args: Any, **kwargs: Any) -> Any:
        if _block_class_of(self) in _NAN_GUARDED_CLASSES:
            from vibechem_core.data import SpectralDataset  # noqa: PLC0415

            for idx, value in enumerate(args):
                if isinstance(value, SpectralDataset):
                    port_id = param_names[idx] if idx < len(param_names) else "spectra"
                    check_no_nan(value, port_id)
            for name, value in kwargs.items():
                if isinstance(value, SpectralDataset):
                    check_no_nan(value, name)
        own_id = getattr(self, "block_id", None)
        if method_name == "apply" and getattr(self, "fitted", False) and isinstance(own_id, str):
            state_val = kwargs.get("state")
            if state_val is None and "state" in param_names:
                state_idx = param_names.index("state")
                if state_idx < len(args):
                    state_val = args[state_idx]
            if (
                isinstance(state_val, State)
                and state_val.block_id is not None
                and state_val.block_id != own_id
            ):
                raise BlockInputError(
                    BLOCK_INPUT_REQUIREMENT_MISSING,
                    {"port_id": "state", "requirement": own_id},
                )
        result = func(self, *args, **kwargs)
        if method_name == "fit" and isinstance(result, State) and isinstance(own_id, str):
            own_ver = getattr(self, "version", None)
            ver = own_ver if isinstance(own_ver, str) else None
            return result.with_block(own_id, ver)
        return result

    wrapped._vibechem_guarded = True  # type: ignore[attr-defined]
    return wrapped
