# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/cli/__init__.py
"""The ``vibechem`` command line (T2.11).

``vibechem run FILE --data DATASET_ID=path.csv`` runs a pipeline file and prints the metrics of
every node that produces ``Results``; ``vibechem validate FILE`` prints the issues found without
running; ``vibechem blocks list`` prints the registered blocks; ``vibechem export-model FILE NODE_ID --data
DATASET_ID=path.csv -o model.vcm`` runs a pipeline up to a PLS node and writes its model package;
``vibechem predict model.vcm DATA`` predicts a table file with a package, prints the applicability
summary and writes the table with ``-o`` (T6.13a). Exit code 0 = success,
1 = invalid pipeline file or graph, or a failed run; 2 = usage error (bad arguments, unreadable file, missing data);
130 = interrupted (Ctrl-C).
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from vibechem_core.blocks import default_registry
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import VibeChemError
from vibechem_engine.cli.data import dataset_from_file
from vibechem_engine.formats import read_model, write_model
from vibechem_engine.formats.package import PackageError, build_package, predict
from vibechem_engine.pipeline import DataMismatch, Pipeline, PipelineInvalid, results_of

__all__ = ["main"]

OK, FAILED, USAGE = 0, 1, 2
INTERRUPTED = 130  # Ctrl-C, as shells report SIGINT


class _Invalid(Exception):
    """The pipeline file or graph is invalid; exit code 1."""


class _Usage(Exception):
    """A mistake in the command line or a file it names; exit code 2."""


def main(argv: Sequence[str] | None = None) -> int:
    """Run the command line; returns the exit code."""
    parser = _parser()
    try:
        args = parser.parse_args(argv)
    except SystemExit as stop:  # argparse exits on --help (0) and on a usage error (2)
        return int(stop.code or 0) if isinstance(stop.code, int) else USAGE
    try:
        return int(args.handler(args))
    except _Invalid as error:
        print(f"vibechem: {error}", file=sys.stderr)
        return FAILED
    except _Usage as error:
        print(f"vibechem: {error}", file=sys.stderr)
        return USAGE
    except KeyboardInterrupt:  # Ctrl-C: the scheduler has stopped the workers (R71 a)
        print("vibechem: interrupted", file=sys.stderr)
        return INTERRUPTED


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="vibechem", description="VibeChem command line")
    sub = parser.add_subparsers(dest="command", required=True)

    run = sub.add_parser("run", help="run a pipeline file and print its metrics")
    run.add_argument("file", type=Path)
    run.add_argument(
        "--data", action="append", default=[], metavar="DATASET_ID=PATH",
        help="table file for a data.dataset node (repeatable)",
    )  # fmt: skip
    run.add_argument("--seed", type=int, default=0, help="root random seed (default 0)")
    run.add_argument(
        "--workers", type=int, default=None, help="worker processes (default: physical cores)"
    )
    run.add_argument("--json", action="store_true", help="print the metrics as JSON")
    run.set_defaults(handler=_run)

    validate = sub.add_parser("validate", help="check a pipeline file without running it")
    validate.add_argument("file", type=Path)
    validate.set_defaults(handler=_validate)

    export = sub.add_parser("export-model", help="write the model package of a PLS node")
    export.add_argument("file", type=Path)
    export.add_argument("node_id")
    export.add_argument("--data", action="append", default=[], metavar="DATASET_ID=PATH")
    export.add_argument("-o", "--output", type=Path, required=True, help="the .vcm file")
    export.add_argument("--name", default=None, help="model name (default: the file name)")
    export.add_argument("--confidence", type=float, default=0.95)
    export.add_argument("--seed", type=int, default=0)
    export.set_defaults(handler=_export_model)

    predicting = sub.add_parser("predict", help="predict a table file with a model package")
    predicting.add_argument("model", type=Path)
    predicting.add_argument("data", type=Path)
    predicting.add_argument(
        "-o", "--output", type=Path, default=None, help="write the table as CSV"
    )
    predicting.set_defaults(handler=_predict)

    blocks = sub.add_parser("blocks", help="list the available blocks")
    blocks_sub = blocks.add_subparsers(dest="blocks_command", required=True)
    blocks_sub.add_parser("list", help="one line per block").set_defaults(handler=_blocks_list)
    return parser


def _load(path: Path) -> Pipeline:
    try:
        return Pipeline.load(path)
    except OSError as error:
        raise _Usage(f"cannot read {path}: {error.strerror or error}") from None
    except VibeChemError as error:
        raise _Invalid(f"{path} is not a valid pipeline file: {error}") from None


def _issues(pipeline: Pipeline) -> list[dict[str, Any]]:
    return [i.to_dict() for i in pipeline.validate()]


def _validate(args: argparse.Namespace) -> int:
    issues = _issues(_load(args.file))
    for i in issues:
        where = f" at {i['node_id']}" + (f".{i['port_id']}" if i["port_id"] else "")
        print(
            f"{i['severity']}: {i['code']}{where if i['node_id'] else ''} {i['params'] or ''}".rstrip()
        )
    errors = sum(i["severity"] == "error" for i in issues)
    print("valid" if not errors else f"invalid: {errors} error(s)")
    return OK if not errors else FAILED


def _data(specs: list[str]) -> dict[str, SpectralDataset]:
    data: dict[str, SpectralDataset] = {}
    for spec in specs:
        dataset_id, sep, path = spec.partition("=")
        if not sep or not dataset_id or not path:
            raise _Usage(f"--data expects DATASET_ID=PATH, got {spec!r}")
        if dataset_id in data:
            raise _Usage(f"--data given twice for {dataset_id!r}")
        try:
            data[dataset_id] = dataset_from_file(path, dataset_id)
        except OSError as error:
            raise _Usage(f"cannot read {path}: {error.strerror or error}") from None
        except (VibeChemError, ValueError) as error:
            raise _Usage(f"cannot use {path} as dataset {dataset_id!r}: {error}") from None
    return data


def _run(args: argparse.Namespace) -> int:
    if args.workers is not None and args.workers < 1:
        raise _Usage("--workers must be at least 1")
    pipeline = _load(args.file)
    data = _data(args.data)
    try:
        run = pipeline.run(data, seed=args.seed, max_workers=args.workers)
    except DataMismatch as error:
        raise _Usage(str(error)) from None
    except PipelineInvalid as error:
        raise _Invalid(str(error)) from None
    if run.status != "succeeded":
        for task_id, error in run.errors.items():
            print(f"error in {task_id}: {error}", file=sys.stderr)
        print(f"run {run.status}", file=sys.stderr)
        return FAILED
    metrics = {
        node_id: {k: (v if math.isfinite(v) else None) for k, v in r.metrics.items()}
        for node_id, r in results_of(run, pipeline).items()
    }
    if args.json:
        print(json.dumps(metrics, indent=1))
    else:
        for node_id, values in metrics.items():
            for name, value in values.items():
                print(f"{node_id}\t{name}\t{'nan' if value is None else value}")
        if not metrics:
            print("run succeeded; the pipeline has no node with metrics")
    return OK


def _blocks_list(_args: argparse.Namespace) -> int:
    for meta in default_registry().metadata():
        print(f"{meta.block_id}\t{meta.version}\t{meta.block_class}")
    return OK


def _export_model(args: argparse.Namespace) -> int:
    pipeline = _load(args.file)
    data = _data(args.data)
    if len(data) != 1:
        raise _Usage("--data must name exactly one dataset for a model export")
    (dataset,) = data.values()
    try:
        package = build_package(
            pipeline.document, args.node_id, dataset, name=args.name or args.output.stem,
            registry=pipeline.registry, confidence=args.confidence, seed=args.seed,
        )  # fmt: skip
        write_model(package, args.output)
    except PackageError as error:
        raise _Invalid(str(error)) from None
    except OSError as error:
        raise _Usage(f"cannot write {args.output}: {error.strerror or error}") from None
    print(f"wrote {args.output}")
    return OK


def _predict(args: argparse.Namespace) -> int:
    try:
        package = read_model(args.model)
    except OSError as error:
        raise _Usage(f"cannot read {args.model}: {error.strerror or error}") from None
    except VibeChemError as error:
        raise _Invalid(f"{args.model} is not a usable model package: {error} {error.params}") from None  # fmt: skip
    try:
        dataset = dataset_from_file(args.data, "predict")
    except OSError as error:
        raise _Usage(f"cannot read {args.data}: {error.strerror or error}") from None
    except (VibeChemError, ValueError) as error:
        raise _Usage(f"cannot use {args.data} as data: {error}") from None
    try:
        result = predict(package, dataset)
    except VibeChemError as error:
        raise _Invalid(f"{error.code} {dict(error.params)}") from None
    print(json.dumps(result.summary))
    if args.output is not None:
        names = list(result.table)
        n_rows = len(result.table[names[0]]) if names else 0
        for n in names:
            if len(result.table[n]) != n_rows:
                raise _Invalid(
                    f"Prediction table column '{n}' has length {len(result.table[n])}, "
                    f"expected {n_rows} (corrupted package?)"
                )
        try:
            with args.output.open("w", newline="", encoding="utf-8") as handle:
                writer = csv.writer(handle)
                writer.writerow(names)
                writer.writerows([result.table[n][i].item() for n in names] for i in range(n_rows))
        except OSError as error:
            raise _Usage(f"cannot write {args.output}: {error.strerror or error}") from None
    return OK
