# VibeChem — Data Model & Engine API

> Status: DRAFT v0.14 · Last updated: 2026-12-30 · Reviewer: Quan (API, formats, scientific fields)
> v0.14: optional import `column_types` overrides persisted on datasets (§1, §2.5, §4.2, §6.2), `Factor` role name, class priority among `Factor` columns, and the `Replicate` name heuristic (§9.2).
> v0.13: §2.12 temporary skeleton endpoint and the `--testdata-dir` start-up option removed (T4.08b).
> v0.12: §8 proposals from revise 261206 (Quan, 2026-12-06): block `search_key` and `cost`, validate `est_s`, run `mode` (auto-run lane), node `auto_run` pin, pipeline format v2 (groups, frames, notes), `system.usage` event. All *proposed* until their steps land.
> v0.11: §6 file formats frozen as pipeline format v1 (Quan, Phase 2 gate, 2026-11-29). Any later change to a §6 format is format 2 with a migration (§6 migration framework); new parameter types inside `params` stay v1, as before. §4 and §5 stay DRAFT.
> v0.10: §5.2 parameter type `search_space`, §5.3 reasons `unknown_block`/`not_a_spectra_step`, §4.5 block `validate.grid_search`, §4.7 point 4 (no search `model` output), §5.3 reason `serial_too_large`, §7 warning `VALIDATION_SEARCH_PARALLEL_ONLY` — all proposed (T2.10c).
> v0.9: §3 `native.fallback` `reason` value `worker_crashed`; §7 `RUN_OUT_OF_MEMORY` proposed (T2.09).
> v0.8: §6.6 cache key and cache folder layout (T2.06).
> v0.7: §4.7.2 decided (Quan, 2026-11-27): validation via the `refit_per_fold` port, no container nodes; §4.6 gives the fold scope the compiler derives (T2.04).
> v0.6: §6 file formats drafted (T2.03): common rules, `project.json`, pipeline file, `.vcm` model package, migrations; codes `PIPELINE_FILE_INVALID`, `PROJECT_FILE_INVALID` proposed in §7.
> v0.5: §5 block parameter schema drafted (T1.03): types, units, `visible_if`, constraints, value validation; `/blocks/{id}` fields spelled out in §2.3; new error code `BLOCK_PARAM_INVALID` in §7.
> v0.4: §4 port types drafted (T0.14): seven types with fields, compatibility rules, port declaration fields, multi-input rules (PDS, ImageCube), fold/refit semantics; five new error codes in §7.
> v0.3: dev-mode origin rule; temporary skeleton endpoint (§2.12); PDF export only via the desktop app; `EXPORT_FORMAT_UNAVAILABLE`.
> Source of truth for field names. Claude Code must not invent fields: if something is missing, add it here first (with Quan's approval), then implement.
> §1–§7 written (§4, §5, §6 draft).
> Based on ARCHITECTURE.md ADR-003 (HTTP + WebSocket on loopback, *Proposed*); changes there update this file.

## Contents
1. Conventions
2. Engine API — REST endpoints
3. Engine API — WebSocket events
4. Port types *(T0.14)*
5. Block parameter schema *(T1.03)*
6. File formats: project, pipeline, model *(T2.03)*
7. Error codes catalogue
8. Proposals — revise 261206

---

## 1. Conventions

| Topic | Rule |
|---|---|
| Base URL | `http://127.0.0.1:{port}/api/v1` — port chosen at random by the engine on start-up and passed to Electron |
| Authentication | Header `Authorization: Bearer {session_token}` on every request; token generated per launch, never written to disk |
| Start-up | `python -m vibechem_engine.api` binds `127.0.0.1` on a random free port, then writes **one JSON line** to stdout before serving: `{"event": "engine.listening", "port": 52114, "token": "…"}`. Electron main reads port + token from it and hands them to the renderer over IPC, only to its own page (dev mode since T0.10). The packaged app runs the same entry point frozen with PyInstaller (`<resources>/engine/vibechem-engine[.exe]`, T0.11) |
| Logs *(proposed T5.01)* | The app names a folder in `VIBECHEM_LOG_DIR` (Electron's user log folder, `app.getPath("logs")`). The engine writes `engine.log` there, one JSON object per line: `time` (ISO 8601 UTC with milliseconds), `level` (`debug\|info\|warning\|error`), `logger`, `message` and, for an exception, `traceback`. It rotates at 5 MiB and keeps 3 old files (`engine.log.1`–`.3`). Without the variable nothing is written to disk |
| Update check *(proposed T5.04)* | The Electron main process keeps `update-check.json` in the user data folder: `{"enabled": bool, "last_check": ISO 8601 or null, "latest_version": "x.y.z" or null}`. A missing file means enabled; a file that cannot be read or does not have this shape means disabled. `last_check` is written before each request, so there is at most one request per 24 h, failed ones included (ARCHITECTURE.md §3.9) |
| Diagnostics *(proposed T5.04)* | "Help → Copy diagnostics" puts one JSON object on the clipboard (below). It holds no file paths, file names or data values: it is built from an allow-list, and log message text is never copied |
| Origin check | Production: requests must come from the app origin `app://vibechem` (Electron main serves the built renderer from this custom scheme, T0.11) or have no Origin. Dev mode only (`VIBECHEM_DEV=1`): the Vite dev server origin (`http://localhost:<vite-port>`) is also allowed. All others → `403` |
| Field naming | `snake_case` everywhere (JSON, files, Python). Generated TypeScript types keep `snake_case` — no renaming layer |
| Column data types | Import data types are `numerical`, `ordinal`, `categorical`, `text` and `datetime`. Optional user overrides travel as `column_types` on commit (§2.5) and are kept on the dataset (`SpectralDataset.column_types`, §4.2) |
| IDs | Prefixed ULIDs: `prj_…` project, `ds_…` dataset, `imp_…` import, `ppl_…` pipeline, `nd_…` node, `run_…` run, `exp_…` export, `prd_…` prediction |
| Result keys | `res_` + 64-hex SHA-256 content hash (cache key) |
| Timestamps | ISO 8601 UTC strings, e.g. `"2026-11-17T05:40:12Z"` |
| Concurrency control | Pipelines carry an integer `revision`; `PUT` requires header `If-Match: {revision}`; mismatch → `409` |
| Long operations | Never block a request > 1 s. Return `202 Accepted` with a job id (run, export, prediction); progress via WebSocket |
| Binary data | Arrow IPC stream, `Content-Type: application/vnd.apache.arrow.stream` |
| Errors | RFC 9457 problem details, `Content-Type: application/problem+json` (see below) |
| Versioning | Breaking changes → `/api/v2`. Additive fields allowed in v1; clients must ignore unknown fields |
| Projects | One open project per engine process in v1; paths still include `{project_id}` so the web Lite edition can reuse them |

### Diagnostics block *(proposed T5.04)*
```json
{
  "diagnostics_version": 1,
  "generated_at": "2026-12-11T01:02:03.456Z",
  "app_version": "0.1.0",
  "engine_version": "0.1.0",
  "native_version": "0.1.0",
  "os": { "platform": "win32", "release": "10.0.26300", "arch": "x64" },
  "cpu_count": 16,
  "run_ids": ["run_01JD8R5V9Q2W3E4R5T6Y7V8H9J"],
  "node_ids": ["nd_3"],
  "log": "ok",
  "errors": [
    {
      "time": "2026-12-11T01:02:00.000Z",
      "logger": "vibechem_engine.api.runs",
      "exception": "ValueError",
      "frames": ["vibechem_engine.api.runs:369 _work"],
      "ids": ["run_01JD8R5V9Q2W3E4R5T6Y7V8H9J"]
    }
  ]
}
```
| Field | Notes |
|---|---|
| `engine_version`, `native_version` | From `GET /system` (§2.2); `null` when the engine does not answer within 3 s or has no native package |
| `os.platform`, `os.release`, `os.arch` | Node.js `process.platform`, `os.release()`, `process.arch` |
| `cpu_count` | Logical CPUs available to the app |
| `run_ids`, `node_ids` | The run shown in the progress pill and active runs; the running, failed and selected nodes. Only engine ids (`run_` + ULID, `nd_` + number or ULID) pass |
| `log` | `ok`, `missing` (no `engine.log` yet) or `unreadable` |
| `errors` | The last 20 `error` lines of `engine.log` and its rotated files, oldest first. `exception`: the type names found in the traceback, comma-separated, or `null`. `frames`: at most 10 innermost frames inside `vibechem_*` packages, as `module:line function`. `ids`: engine ids found in the message (a numbered `nd_<n>` only where it follows the word "node", so part of a file name is never taken for one) |

### Error body
```json
{
  "type": "https://vibechem.org/errors/port-type-mismatch",
  "title": "Incompatible connection",
  "status": 422,
  "code": "PIPELINE_PORT_TYPE_MISMATCH",
  "message_key": "errors.pipeline.port_type_mismatch",
  "params": { "from_port": "model", "to_port": "spectra", "from_type": "Model", "to_type": "Spectra" },
  "node_id": "nd_01JD8Q…",
  "trace_id": "tr_01JD8R…"
}
```
- `message_key` + `params` are translated in the UI (EN/JA/VI); `title` is an English fallback.
- `code` values are listed in §7.
- **Block errors during a run** (e.g. `BLOCK_CONSTANT_SPECTRA`) are not HTTP errors: they set the node to `error` and arrive as a `node.state` event with `code`, `message_key` + `params` (§3).

### Standard status codes
`200` OK · `201` created · `202` accepted (async job) · `204` no content · `400` malformed request · `401` missing/bad token · `403` bad origin · `404` not found · `409` revision conflict / project busy · `413` file too large · `422` valid JSON but semantically invalid · `500` engine bug (always logged with `trace_id`) · `503` engine starting or shutting down.

---

## 2. Engine API — REST endpoints

### 2.1 Summary
| Method | Path | Purpose | Async |
|---|---|---|---|
| GET | `/health` | Liveness + readiness | |
| GET | `/system` | Versions, cores, memory, native kernels status | |
| GET / PUT | `/settings` | App settings (language, theme, tooltips, computing limits, auto-run limit) | |
| GET | `/blocks` | Block registry (list) | |
| GET | `/blocks/{block_id}` | One block's full definition | |
| GET | `/port-types` | Port type registry + compatibility rules | |
| POST | `/projects` | Create a project folder | |
| POST | `/projects/open` | Open an existing project folder | |
| GET | `/projects/{project_id}` | Project manifest | |
| POST | `/projects/{project_id}/close` | Close project (flush, stop runs) | |
| POST | `/projects/{project_id}/imports` | Inspect file(s) → preview + suggested column roles | |
| POST | `/projects/{project_id}/imports/{import_id}/commit` | Confirm roles → create dataset | |
| GET | `/projects/{project_id}/datasets` | List datasets | |
| GET / DELETE | `/projects/{project_id}/datasets/{dataset_id}` | Dataset metadata / remove | |
| GET | `/templates` | Built-in and user pipeline templates | |
| GET / POST | `/projects/{project_id}/pipelines` | List / create (blank or from template) | |
| GET / PUT / DELETE | `/projects/{project_id}/pipelines/{pipeline_id}` | Read / replace / delete | |
| POST | `/projects/{project_id}/pipelines/{pipeline_id}/validate` | Graph + type + leakage validation, no run | |
| POST | `/projects/{project_id}/pipelines/{pipeline_id}/save-as-template` | Save as user template | |
| GET | `/projects/{project_id}/pipelines/{pipeline_id}/nodes/{node_id}/outputs` | Latest result keys per output port | |
| POST | `/projects/{project_id}/runs` | Start a run | ✔ |
| GET | `/projects/{project_id}/runs` | Recent runs | |
| GET | `/projects/{project_id}/runs/{run_id}` | Run state snapshot (resync) | |
| DELETE | `/projects/{project_id}/runs/{run_id}` | Cancel run | |
| GET | `/projects/{project_id}/results/{result_key}` | Result summary (JSON) | |
| GET | `/projects/{project_id}/results/{result_key}/preview` | Plot-ready preview (Arrow) | |
| GET | `/projects/{project_id}/results/{result_key}/data` | Full data (Arrow) | |
| GET | `/projects/{project_id}/results/{result_key}/figure` | Full `FigureSpec` of a `Figure` result (JSON) | |
| POST | `/projects/{project_id}/exports` | Report / model / Python script / project archive | ✔ |
| GET | `/projects/{project_id}/exports/{export_id}` | Export status + output path | |
| POST | `/projects/{project_id}/predictions` | Apply a model package to a dataset | ✔ |
| GET | `/projects/{project_id}/predictions/{prediction_id}` | Prediction status + result key | |
| GET | `/projects/{project_id}/cache` | Cache size, entries, cap | |
| POST | `/projects/{project_id}/cache/clear` | Clear cache (all or unused) | |
| GET | `/events` (WebSocket) | Live events (§3) | |

### 2.2 System and settings

**`GET /health`** → `200`
```json
{ "status": "ready", "engine_version": "0.2.0", "api_version": "v1", "uptime_s": 132 }
```
`status`: `starting` | `ready` | `shutting_down` (non-ready also returns `503`).

**`GET /system`** → `200`
```json
{
  "engine_version": "0.2.0",
  "python_version": "3.14.8",
  "os": "windows",
  "arch": "x86_64",
  "cpu_cores_logical": 16,
  "cpu_cores_physical": 8,
  "memory_total_bytes": 17179869184,
  "memory_available_bytes": 9123456789,
  "native_kernels": { "available": true, "version": "0.1.0", "fallback_active": [] },
  "block_count": 47
}
```

**`GET /settings`**, **`PUT /settings`** (full object)
```json
{
  "language": "ja",
  "theme": "daylight",
  "show_student_tips": true,
  "cores_to_use": 7,
  "memory_budget_fraction": 0.7,
  "cache_cap_bytes": 5368709120,
  "default_seed": 69,
  "auto_run_limit": "medium"
}
```
Validation: `language` ∈ {`en`,`ja`,`vi`,`zh`}; `theme` ∈ {`daylight`,`moonlight`} (the legacy values `golden-hour` and `campfire` are accepted on input and mapped to `daylight` and `moonlight`); `1 ≤ cores_to_use ≤ cpu_cores_logical`; `0.2 ≤ memory_budget_fraction ≤ 0.9`; `auto_run_limit` ∈ {`low`,`medium`,`high`,`unlimited`} (the engine default follows total memory: `low` up to 8 GiB, `medium` up to 24 GiB, else `high`). `default_seed` is `69` in a new engine process *(R150 a)*.
The engine keeps settings for the life of the process. Electron main persists every user setting on this machine in `userData/settings.json` (`app/main/settings.ts`, `schema_version: 1`, a `profiles` map with default profile `"default"`, written atomically; §9.1): the engine fields `cores_to_use`, `memory_budget_fraction`, `cache_cap_bytes`, `default_seed` and `auto_run_limit` are replayed to `PUT /settings` after every engine start or restart (cores clamped to the available logical cores), while the app-only preferences `autosave_interval_s` (`0` | `30` | `60` | `300`; default `0` = after each change), `decimal_sign` (`point` | `comma`), `sig_figs` (integer `2`–`10`, default `4`), `density` (`comfortable` | `compact`), `font_size` (`small` | `medium` | `large`) and `motion` (`system` | `reduced`) stay on this machine and are never sent to the engine, which rejects unknown fields. The renderer also saves `theme` and `show_student_tips` on this machine and sends them again after every engine start.

### 2.3 Blocks and port types

**`GET /blocks`** → `200` — list used by the block library panel.
```json
{
  "blocks": [
    {
      "block_id": "preprocess.snv",
      "version": "1.0.0",
      "block_class": "preprocess",
      "title_key": "blocks.preprocess.snv.title",
      "tooltip_key": "blocks.preprocess.snv.tip",
      "search_key": "blocks.preprocess.snv.search",
      "icon": "glyph-snv",
      "fitted": false,
      "cost": "light",
      "tier": "P0",
      "inputs": [ { "port_id": "spectra", "port_type": "Spectra", "required": true, "multiple": false } ],
      "outputs": [ { "port_id": "spectra", "port_type": "Spectra" } ]
    }
  ]
}
```
`search_key` (T4.06e): an i18n key whose value per language is a comma-separated list of aliases and keywords (EN `SG, Savitzky-Golay, smoothing, derivative`); the library search matches the title and these aliases, fuzzy. `cost` (T4.02d): `"light" | "heavy"` — `"heavy"` for model fitting, CV, grid search, nested CV, permutation or bootstrap; `"light"` for the rest.

**`GET /blocks/{block_id}`** → `200` — adds parameter schema (§5), references, implementation and help.
```json
{
  "block_id": "preprocess.savgol",
  "version": "1.0.0",
  "block_class": "preprocess",
  "fitted": false,
  "inputs": [ { "port_id": "spectra", "port_type": "Spectra", "required": true, "multiple": false } ],
  "outputs": [ { "port_id": "spectra", "port_type": "Spectra" } ],
  "params": [
    { "param_id": "window", "type": "int", "default": 15, "min": 5, "max": 101, "odd_only": true,
      "label_key": "blocks.preprocess.savgol.params.window", "tooltip_key": "…window.tip", "advanced": false },
    { "param_id": "polyorder", "type": "int", "default": 2, "min": 0, "max": 6,
      "constraint": "polyorder < window", "advanced": false },
    { "param_id": "deriv", "type": "enum", "default": 0, "choices": [0, 1, 2], "advanced": false }
  ],
  "references": ["savitzky1964"],
  "implementation": { "library": "scipy", "function": "scipy.signal.savgol_filter" },
  "help_key": "blocks.preprocess.savgol.help",
  "custom_panel": null
}
```
`implementation.library` is `"vibechem"` for our own code; reports use it to cite reused libraries (PROJECT.md §5.1).
The `/blocks/{id}` object is the `/blocks` entry (`title_key`, `tooltip_key`, `icon`, `tier` included) plus `params` (§5), `references`, `implementation`, `help_key` (`blocks.<block_id>.help`) and `custom_panel` (`null` or the panel's id, ADR-005). The example above abbreviates: every param entry carries `label_key`, `tooltip_key` and `advanced` (§5.1).

**`GET /port-types`** → `200`
```json
{
  "port_types": [
    { "name": "Spectra", "description_key": "ports.spectra", "shape_icon": "circle" },
    { "name": "Model", "description_key": "ports.model", "shape_icon": "diamond" }
  ],
  "compatibility": [ { "from": "Spectra", "to": "Table", "rule": "implicit_view" } ]
}
```

#### Data source block `data.dataset` *(proposed T2.11)*
The one block with no input: every pipeline starts from one or more of these (§2.6 example, §4.6 "data source"). Its definition is the same shape as any `/blocks` entry:
```json
{ "block_id": "data.dataset", "version": "1.0.0", "block_class": "data", "fitted": false, "tier": "P0",
  "inputs": [],
  "outputs": [ { "port_id": "spectra", "port_type": "Spectra" } ],
  "params": [ { "param_id": "dataset_id", "type": "string", "default": "dataset", "advanced": false } ] }
```
- `dataset_id` names the dataset the node reads; its rows keep `row_index` of that dataset and `source_id` = `dataset_id` (§4.2).
- The block runs nothing: the engine hands the dataset to the node as its `spectra` output (`sources` of `run_pipeline`). Calling `apply` raises `RuntimeError`.
- Python API: `Pipeline.run(data={dataset_id: SpectralDataset})`; the CLI reads each dataset from a table file: `vibechem run FILE --data DATASET_ID=path.csv` (repeatable; `vibechem_core.io.read_table`). A `data.dataset` node whose `dataset_id` has no data, or data for an id no node uses, is a usage error: `ValueError` in Python, exit code 2 in the CLI; nothing runs. No error code: these are caller mistakes, not pipeline or engine errors.

### 2.4 Projects

**`POST /projects`** body → `201`
```json
{ "path": "C:/Users/quan/Research/HoneyNIR.vibechem", "name": "Honey NIR adulteration" }
```
Response: project manifest (same as `GET /projects/{project_id}`):
```json
{
  "project_id": "prj_01JD8P…",
  "name": "Honey NIR adulteration",
  "path": "C:/Users/quan/Research/HoneyNIR.vibechem",
  "format_version": 1,
  "created_at": "2026-11-17T05:40:12Z",
  "updated_at": "2026-11-17T05:40:12Z",
  "datasets": [],
  "pipelines": []
}
```
Errors: path exists and is not empty → `409 PROJECT_PATH_NOT_EMPTY`; not writable → `422 PROJECT_PATH_NOT_WRITABLE`.

**`POST /projects/open`** `{ "path": "…" }` → `200` manifest. Older `format_version` is migrated in place after creating a backup (`project.json.bak-{timestamp}`). Another project open → `409 PROJECT_ALREADY_OPEN`.

**`POST /projects/unpack`** *(audit F11)* `{ "archive_path": "…/HoneyNIR.vcz", "path": "…" }` → `201` `{ "path": "…" }`. Unpacks a project archive (§6.6) into a new folder in the folder `path` and returns that new folder, named like the archive without its suffix, with ` 2`, ` 3`, … if the name is taken. It opens nothing and may run while a project is open; open the folder with `POST /projects/open`. The unpacked project keeps its `project_id`. Errors: `archive_path` relative, not a file or not readable, or `path` relative → `422 REQUEST_INVALID`; no folder `path` → `422 PROJECT_PATH_NOT_FOUND`; a folder or file that cannot be written (also a full disk) → `422 PROJECT_PATH_NOT_WRITABLE`; an archive that §6.6 refuses → `422 PROJECT_FILE_INVALID`. After an error the new folder is gone again. The answer comes when all is unpacked: 1.0 GB of spectra takes about 6 s on a laptop SSD (measured 2026-12-25), far below the 10 minutes after which the app gives a request up, so this is no background job.

**`PATCH /projects/{project_id}`** *(Phase 7 §2.2: rename from the title bar)* `{ "name": "Honey NIR 2026" }` → `200` manifest. Changes `name` in `project.json` only: the folder, `project_id` and every pipeline stay as they are. `name` is trimmed and has 1 to 200 characters, else `422 REQUEST_INVALID`. Errors: `404 PROJECT_NOT_FOUND`, `422 PROJECT_PATH_NOT_WRITABLE`.

**`POST /projects/{project_id}/close`** → `204`. Cancels running jobs, flushes writes.

### 2.5 Imports and datasets (two-step)
The desktop engine reads files directly from disk (Electron passes paths from the file dialog), so large files are never uploaded through HTTP. The web Lite edition will add a multipart variant.

**Step 1 — `POST /projects/{project_id}/imports`** → `200`
```json
{
  "paths": ["D:/data/honey_nir.csv"],
  "format_hint": "auto",
  "sheet": null,
  "delimiter": null,
  "encoding": null,
  "decimal": null,
  "orientation": "auto",
  "header_row": null,
  "combine": "stack",
  "join_column": null,
  "normalize_numeric_ids": false
}
```
All fields except `paths` are optional (defaults shown). For non-blocking UI reads with progress and Cancel (F-01, `plan_phase7.md` §7.5), `POST /projects/{project_id}/imports/jobs` accepts the same body and returns `202` `{ "import_id", "status": "reading", "done", "total", "elapsed_s" }`; `GET /projects/{project_id}/imports/jobs/{import_id}` polls `{ "import_id", "status", "done", "total", "elapsed_s", "preview"?, "error"? }`; `DELETE /projects/{project_id}/imports/jobs/{import_id}` cancels the active read (`204`).
Response (`ImportPreview`):
```json
{
  "import_id": "imp_01JD8S…",
  "detected_format": "csv",
  "n_rows": 240,
  "n_columns": 1562,
  "columns": ["Sample", "Batch", "Adulteration_pct", "Origin", "1100", "1100.9", "…"],
  "preview_rows": [ ["S001", "A", "0.12", "FR", "-0.050", "…"] ],
  "suggested_roles": {
    "sample_id": "Sample",
    "group_id": "Batch",
    "y": ["Adulteration_pct"],
    "class_label": null,
    "metadata": ["Origin"],
    "spectral_columns": { "from": "1100", "to": "2498", "count": 1557, "axis_unit": "nm" }
  },
  "warnings": [ { "code": "IMPORT_DUPLICATE_SAMPLE_IDS", "params": { "count": 3 } } ],
  "needs_interpolation": false,
  "sheets": [],
  "sheet": null,
  "encoding": "utf-8",
  "delimiter": ",",
  "decimal": ".",
  "orientation": "rows",
  "orientation_reason": null,
  "title_rows": [],
  "column_stats": [
    {
      "name": "Sample",
      "inferred_type": "text",
      "n_missing": 0,
      "pct_missing": 0.0,
      "n_unique": 237,
      "min": null,
      "max": null,
      "duplicate_count": 3,
      "problems": ["duplicate_ids"]
    }
  ]
}
```
`preview_rows` returns up to 20 rows (`PREVIEW_ROWS = 20`, Stage 5 §7.2). `columns` lists every column of the import in file order and is parallel to each `preview_rows` entry and `column_stats` (R114 (a), T6.03b, Stage 5 §7.2). `combine`: `"stack"` (default; concatenate rows across files) or `"join"` (merge side-by-side by `join_column` / suggested sample ID, optionally matching leading-zero numeric IDs when `normalize_numeric_ids: true`). Missing-value words `NA`, `-`, `n.d.` (case-insensitive) parse as missing (`NaN`) in numeric columns. Thousands separators are read when the cell also has the decimal mark: `1,234.5` is 1234.5, and `1.234,5` is 1234.5 with a decimal comma; one such cell also settles the whole numbers of the table (`1,234` is then 1234, or `1.234` beside `1.234,5`), also those of the first row, unless the same rows hold a number that contradicts it, such as `0,987` (or `0.987`): then `1,234` stays text and `1.234` stays 1.234. Without such a cell, `1,234` stays text in comma-delimited files and Excel unless `decimal` is `,` (audit F08, R4).
`format_hint`: `auto` | `csv` | `tsv` | `xlsx` | `jcamp` | `spc` | `spa` | `perkinelmer` | `wdf` | `opus` *(the last four proposed T1.06b)*. Role suggestions and parsing rules for CSV/TSV/Excel (comment lines, headerless axis + spectra files, the spectral column run, the axis-unit guess) are documented in `vibechem_core/io/table.py` (T1.05); JCAMP-DX (`.jdx`, `.dx`, `.jcamp`) and Galactic SPC (`.spc`) rules in `vibechem_core/io/jcamp.py` and `io/spc.py` (T1.06), Thermo OMNIC SPA (`.spa`), PerkinElmer (`.sp`), Renishaw WiRE (`.wdf`) and Bruker OPUS (`.0`, `.1`, …) rules in `io/spa.py`, `io/perkinelmer.py`, `io/wdf.py` and `io/opus.py` (T1.06b; maps and data series → `IMPORT_FILE_INVALID` reason `unsupported`; the OPUS data block is the file's first unless the reader's `block` option asks for absorbance, sample or reference — not yet an API field): one row per spectrum (per SPC subfile, per WDF spectrum), a `title` text column, spectral columns named by their axis value, the axis unit taken from the file when it is nm, cm⁻¹ or µm. `axis_unit` is a guess the user confirms at commit. Multiple paths are concatenated (Multifile behaviour, `vibechem_core/io/multifile.py`): a `source_file` text column first, columns matched by name, spectral columns by axis value on the union axis; axis mismatch (also between the subfiles of one SPC file) → warning `IMPORT_AXIS_MISMATCH` + `needs_interpolation: true` *(proposed T1.06)*.

**Step 2 — `POST /projects/{project_id}/imports/{import_id}/commit`** → `201` dataset
```json
{
  "name": "Honey NIR 2026",
  "roles": {
    "sample_id": "Sample",
    "group_id": "Batch",
    "y": ["Adulteration_pct"],
    "class_label": null,
    "metadata": ["Origin"],
    "factors": ["Origin"],
    "info": [],
    "spectral_columns": { "from": "1100", "to": "2498" },
    "ranges": [
      { "name": "NIR 1100-2498", "from": "1100", "to": "2498", "role": "features" }
    ],
    "axis_unit": "nm",
    "signal_unit": "absorbance"
  },
  "column_types": { "Origin": "categorical" },
  "interpolate_to": null
}
```
*(Updated Stage 5, `plan_phase7.md` §7.2–§7.4):* `axis_unit` defaults to `"index"` and `signal_unit` defaults to `"arbitrary"` (the import window does not ask for units or signal type). `factors` and `info` are optional subsets stored inside `metadata` and exposed as `factor_columns` and `info_columns` on `DatasetInfo`. When `ranges` is given (one or more named numeric runs), overlapping spectral ranges are allowed (lifting the one-role-per-column rule across `ranges`). One range creates one output; multiple named ranges store extra named `Spectra` outputs on the same dataset sharing `source_id`, `row_index`, targets, and groups so leakage checks still hold.
*(Updated T7.12 wave A3):* `column_types` is optional (default `{}`): a mapping of column name to `numerical` | `ordinal` | `categorical` | `text` | `datetime`, recording the user's data-type overrides. It is kept as dataset metadata, returned on `DatasetInfo` and `SpectralDataset.column_types`, and does not change the values, roles or `result_key`; saved datasets without it read it as `{}`.
Dataset object (also `GET …/datasets/{dataset_id}`):
```json
{
  "dataset_id": "ds_01JD8T…",
  "name": "Honey NIR 2026",
  "n_samples": 240,
  "n_variables": 1557,
  "axis": { "unit": "nm", "min": 1100.0, "max": 2498.0, "step": 0.9 },
  "signal_unit": "absorbance",
  "y_columns": ["Adulteration_pct"],
  "class_columns": [],
  "metadata_columns": ["Origin"],
  "factor_columns": ["Origin"],
  "info_columns": [],
  "column_types": { "Origin": "categorical" },
  "outputs": [
    { "port_id": "spectra", "name": "NIR 1100-2498", "n_variables": 1557, "axis": { "unit": "nm", "min": 1100.0, "max": 2498.0, "step": 0.9 } }
  ],
  "has_groups": true,
  "n_groups": 80,
  "source_files": [ { "path": "D:/data/honey_nir.csv", "sha256": "9f2c…" } ],
  "result_key": "res_4ab1…",
  "created_at": "2026-11-17T05:42:00Z"
}
```
`DELETE` → `204`; used by a pipeline → `409 DATASET_IN_USE` unless `?force=true`.
**`GET …/datasets`** → `200` `{ "datasets": [ <dataset object> ], "damaged": [ { "dataset_id": "ds_…", "name": "Honey NIR 2026" } ] }`, both in project order. A dataset whose `state.json` is missing or damaged is listed in `damaged` instead of `datasets` (and logged), so the others stay usable and the window can say which one is broken; `name` is its id when the name cannot be read *(2026-12-25)*.
A dataset whose stored files (§6.2) are missing or damaged → `422 DATASET_DAMAGED` from every route that reads it; a run that reads it fails with that code (§2.7), an export too (§2.9). It can still be deleted.

*(Proposed T4.01b.)* Commit rules: the import (held in engine memory until commit or project close; the files are not read again, `source_files[].sha256` is taken at inspect) becomes `data/<dataset_id>/` (§6.2). `roles` must name existing columns, each column in at most one role; `spectral_columns.from`/`to` are the first and last column of a run of numeric columns in file order; `axis_unit` is one of the axis units of §4.2; otherwise `422 REQUEST_INVALID` with `location` `body.roles.<field>`. Every Y column must be numeric. *(Updated 2026-12-14, D4 / METHODS.md N1):* `NaN` (empty/non-numeric) cells in spectral `X` are allowed at commit so `data.impute` and `data.interpolate` can process them; so are empty cells in `y` (Quan 2026-12-25): the import window counts them, and a block that uses Y refuses them until `data.select` leaves the rows out (`drop_missing_y`). `±inf` in `X` or `y` → `422 DATASET_VALUES_NOT_FINITE` (R74; nothing is written). `interpolate_to` must be `null` until interpolation exists. `column_types` keys must be columns of the imported table (else `422 REQUEST_INVALID` at `body.column_types.<name>`); omitted or empty is `{}`. Samples without a `sample_id` role get `s1`, `s2`, …; `y_units` are empty. `result_key` = `res_` + SHA-256 over a header line (sorted-key JSON of `axis_unit`, `signal_unit`, `y_columns`, `y_units`, `class_column`, then a newline) and the stored arrays in §6.2 order (for each: `"<name> <dtype> <shape>\n"` then its C-order bytes), so the same data gives the same key. `has_groups`/`n_groups` count distinct group labels as written (R47 open).

**Metadata merge** *(proposed T6.03b)* — `POST /projects/{project_id}/datasets/{dataset_id}/metadata` → `201` dataset
```json
{
  "paths": ["D:/data/lab_results.csv"],
  "format_hint": "auto",
  "name": "Honey NIR 2026 + lab results",
  "options": {
    "sample_id": "Sample",
    "metadata": ["Origin", "Harvest_date"],
    "normalize_numeric_ids": false
  }
}
```
The table is read like an import (same readers, `format_hint`, `source_files`). `options.sample_id` names its sample-ID column (default: the reader's suggestion, where the table has one; `null` → `422 REQUEST_INVALID` at `body.options.sample_id`); `options.metadata` lists the columns to add (default: every column the reader suggests as metadata); `options.normalize_numeric_ids` (`false` default, Stage 5 §7.3) matches digit-only IDs ignoring leading zeros (`01` = `1`). Merge rules:
- Rows pair by **sample ID only**, never by position. Every dataset sample ID must appear at most once in the table (`IMPORT_DUPLICATE_SAMPLE_IDS` otherwise); a repeated ID is a `422 REQUEST_INVALID`.
- IDs present on one side only are reported, never guessed: response `merge.unmatched_dataset` (samples of the dataset with no table row; they get NaN in a merged numeric column and `""` in a merged text column, and keep every other metadata column), `merge.unmatched_table` (table rows with no dataset sample; they are not added), and `merge.leading_zero_matches` (count of unmatched dataset IDs that `normalize_numeric_ids: true` would match).
- A merged column is replaced for the whole dataset: matched samples take the table value, unmatched samples the NaN/`""` above. Metadata columns not in `options.metadata` stay unchanged.
- Datasets are immutable (§6.2), so a merge writes a **new** dataset (`data/<new_dataset_id>/`) with the merged metadata and returns its dataset object plus `merge: { "matched": 238, "unmatched_dataset": ["S004"], "unmatched_table": ["S999"], "columns": ["Origin", "Harvest_date"] }`. The source dataset is unchanged.

### 2.6 Pipelines
Full pipeline document (exact schema in §6; this is its API shape):
```json
{
  "pipeline_id": "ppl_01JD8V…",
  "name": "NIR PLS – nested CV",
  "revision": 12,
  "format_version": 3,
  "nodes": [
    { "node_id": "nd_a", "block_id": "data.dataset", "block_version": "1.0.0",
      "params": { "dataset_id": "ds_01JD8T…" }, "position": { "x": 80, "y": 120 }, "label": null,
      "try": { "window": [5, 15] }, "tests": null, "auto_run_override": "auto" },
    { "node_id": "nd_b", "block_id": "preprocess.snv", "block_version": "1.0.0",
      "params": { "ddof": 1 }, "position": { "x": 300, "y": 120 }, "label": null }
  ],
  "edges": [
    { "edge_id": "eg_1", "from_node": "nd_a", "from_port": "spectra", "to_node": "nd_b", "to_port": "spectra" }
  ],
  "groups": [
    { "group_id": "grp_01JD8W…", "kind": "best_of", "members": ["nd_b", "grp_inner"],
      "allow_skip": true, "scaling_last": true, "ties": [], "folded": false }
  ],
  "notes": [
    { "note_id": "nt_01JD8X…", "kind": "text", "x": 420, "y": 260, "text": "Try SNV with or without scaling" }
  ],
  "created_at": "2026-11-17T05:45:00Z",
  "updated_at": "2026-11-17T06:02:31Z"
}
```
**Pipeline format 3 fields** *(Stage 7, §6.3, §9.6; ADR-013, ADR-015)*:
- `nodes[].try` maps parameter ids to value sweeps (a JSON list or a range `{ "from", "to", "step" }`), valid on steps and models; each value becomes a combination to try inside validation. Parameters whose `visible_if` condition is not met by a combination's controlling parameter value are automatically pruned (reverted to default and not multiplied into the count). Optional `try.when` (`{ "<controller_param>": { "<controller_value>": { "<sub_param>": list | range } } }`) scopes independent sub-parameter sweeps to specific values of a controlling parameter (e.g., different `lam` grids for `als` vs `airpls` on `preprocess.baseline`), overriding any flat sweep of the same sub-parameter for that branch. The controlling parameter may have one value, or no sweep at all (then the branch of its own value applies). The parameter a model sweeps in one fit (`n_components` of PLS, PCR, PLS-DA and PCA-LDA) is refused in `when` (`BLOCK_PARAM_INVALID`, `reason: constraint`), as is a node with more than 10 000 combinations of controlling values. `1` and `1.0` are one value.
- `nodes[].tests` is the ordered list of tests of a `validate.validation` node only, each `{ "id", "type", "params", "inner"?: … , "seed_node"?: "nd_…" }`; at most one `test_set`, an inner test may be a fold test, and nesting stops at two levels. `seed_node` *(Quan 2026-12-24, audit F09)* is written only by the upgrade on open (§6.3): the id of the fold block the test replaced. Random draws follow a node id, so the test draws its folds under this id, and everything else under the id of its own Validation node, as the old blocks did. It has no effect on an inner test, a `test_set` or a `permutation`. Any other value than a non-empty text → `BLOCK_PARAM_INVALID` (`reason: type`, `value: seed_node`).
- `nodes[].auto_run_override` is `"auto" | "always" | "wait" | null`, overriding the node's auto-run default and cost heuristics.
- Executable `groups[]` (`best_of` | `one_of` | `all_of`) carry `group_id` (`grp_…`), `members` (node ids or nested group ids, at most two levels), `folded` and their flags: `best_of` has `allow_skip` (default `true`), `scaling_last` (default `true`) and `ties` (ordered member pairs); `one_of` has `allow_none` (default `false`); `all_of` follows `members` order. Visual groups keep `label`, `node_ids`, `promoted_params` and `collapsed`.
- Free canvas `notes[]` use ids matching `nt_*` (`nt_` plus ASCII letters, digits, `_` or `-`): a `text` note has `note_id`, `kind`, `x`, `y`, `text` (≤ 2000 characters); an `arrow` note has `note_id`, `kind`, `x`, `y`, `x2`, `y2`. `nodes[].notes` and `frames[].notes` remain plain text ≤ 2000 characters.

| Endpoint | Body | Response |
|---|---|---|
| `POST …/pipelines` | `{ "name": "…", "template_id": "tpl_nir_pls" \| null, "dataset_id": "ds_…" \| null }` | `201` pipeline |
| `GET …/pipelines` | — | `200` `{ "pipelines": [ {pipeline_id, name, revision, updated_at} ] }` |
| `PUT …/pipelines/{id}` | full pipeline, header `If-Match: 12` | `200` pipeline with `revision: 13`; stale revision → `409 PIPELINE_REVISION_CONFLICT` |
| `DELETE …/pipelines/{id}` | — | `204` (running → `409 PIPELINE_RUNNING`) |

**`GET /templates`** *(proposed T6.15; `warnings` proposed Stage 4)* → `200`
```json
{
  "templates": [
    { "template_id": "tpl_nir_pls", "kind": "builtin", "title_key": "templates.nir_pls.title",
      "name": null, "description_key": "templates.nir_pls.description", "task": "regression", "n_nodes": 6 },
    { "template_id": "tpl_01JD…", "kind": "user", "title_key": null, "name": "My PLS",
      "description_key": null, "task": null, "n_nodes": 5 }
  ],
  "warnings": [
    { "file": "tpl_bad.vct.json", "reason": "json" }
  ]
}
```
Built-ins first (order: `tpl_general_pls`, `tpl_nir_pls`, `tpl_explore_pca`, `tpl_classification_plsda`), then the open project's user templates sorted by file name (ULIDs sort by creation). With no project open only the built-ins are listed. A user template file that cannot be read or fails validation is skipped, logged (warning, naming the file), and reported in `warnings` (`[{ "file": "<file name>", "reason": "<reason>" }]`, default `[]`) so the UI can warn the user instead of hiding damaged files silently (U07 / R144); it never fails the list. `task` is `regression | classification | exploration | null`.

**`POST …/pipelines`** *(proposed T6.15)* body `{ "name": "…", "template_id": "tpl_…" | null, "dataset_id": "ds_…" | null }` → `201` pipeline. `template_id: null` creates a blank pipeline. `dataset_id` is optional (default `null`) and needs a `template_id` (`422 REQUEST_INVALID` at `body.dataset_id`). Unknown `template_id` → `404 TEMPLATE_NOT_FOUND` (`params.template_id`); unknown `dataset_id` → `404 DATASET_NOT_FOUND` (`params.dataset_id`). When `dataset_id` is given every `data.dataset` node of the template gets `params.dataset_id = dataset_id`; when not, those nodes keep the placeholder `"dataset"` (the block default). The new pipeline copies the template's nodes, edges, groups and frames unchanged otherwise (same node ids; ids are per pipeline), `revision 0`, `format_version 3`, `annotations: []`, a fresh `pipeline_id`, the given `name`, `created_at = updated_at = now`.

**`POST …/pipelines/{pipeline_id}/save-as-template`** *(proposed T6.15)* body `{ "name": "…" }` (non-empty; unknown keys rejected) → `201` one template entry (shape of a `GET /templates` entry, `kind: "user"`). Reads the stored pipeline, writes `<project>/templates/<template_id>.vct.json` (folder created on first use; atomic write; `template_id` fresh `tpl_…`) with `name` = body name, `task` null, copying nodes, edges, groups and frames, and resetting every `data.dataset` node's `params.dataset_id` to `"dataset"` (a template must not name a project dataset). Unknown pipeline → `404 PIPELINE_NOT_FOUND`. Write failure → `422 PROJECT_PATH_NOT_WRITABLE` like other project writes.

The canvas autosaves with `PUT` (debounced ~500 ms). Saving never runs anything; it only marks changed nodes `stale`.

**`POST …/pipelines/{id}/validate`** → `200`
```json
{
  "valid": false,
  "issues": [
    { "severity": "error", "code": "PIPELINE_REQUIRED_INPUT_MISSING", "node_id": "nd_f", "port_id": "folds",
      "message_key": "errors.pipeline.required_input_missing", "params": {} },
    { "severity": "warning", "code": "VALIDATION_GROUPS_IGNORED", "node_id": "nd_e",
      "message_key": "warnings.validation.groups_ignored", "params": { "n_groups": 80 } }
  ],
  "leakage_safe": true,
  "stale_nodes": ["nd_b", "nd_c"],
  "est_s": { "nd_a": 0.0, "nd_b": 0.01, "nd_c": 1.2 },
  "limits": {
    "nd_b": {
      "fits": null, "values": null, "fits_limit": null, "values_limit": null,
      "memory_bytes": 201326592, "free_memory": 9123456789,
      "wait_reason": null
    },
    "nd_c": {
      "fits": 2500, "values": 123456789, "fits_limit": 1000, "values_limit": 100000000,
      "memory_bytes": 201326592, "free_memory": 9123456789,
      "wait_reason": "fits"
    }
  }
}
```
Leakage problems are `error` severity — a leaky pipeline cannot run (F-42).
*(Proposed T4.01b.)* `leakage_safe` is true only when the leakage rules ran and found nothing: a graph error (unknown block or port, type mismatch, missing input, cycle) stops the check, so `leakage_safe` is then false. `stale_nodes`: the nodes whose outputs route says `stale` *(proposed T4.02c)*. `est_s`: map of `node_id` to estimated compute seconds from the dataset shape and block cost model, or `null` when unknown *(T4.02d; the canvas uses it for the block's run estimate; auto-run no longer reads it — `limits` below decides, §9.3)*. Issues also cover R50 and R71: `PIPELINE_BLOCK_UNKNOWN`, `PIPELINE_PORT_UNKNOWN`, `PIPELINE_CONVERSION_UNSUPPORTED`, `PIPELINE_BLOCK_VERSION_MISMATCH` (errors), `PIPELINE_BLOCK_VERSION_CHANGED` (warning). `POST …/pipelines` accepts the ids listed by `GET /templates` as `template_id`. `PUT` without `If-Match` → `422 REQUEST_INVALID` (`location` `header.if-match`); its body is checked as a pipeline file (§6.3, `PIPELINE_FILE_INVALID`), its `pipeline_id` must be the path's; the engine sets `revision` + 1, keeps `created_at` and sets `updated_at`.

**`Validation.limits`** *(Stage 7, ADR-014, §9.3; `NodeLimitsOut`)*: for every node, what it would compute and why it waits for Run. Each entry has `fits` (estimated model fits), `values` (`fits × n × p × weight`), `fits_limit` and `values_limit` (the preset-scaled bounds; `null` where no limit applies), `memory_bytes` (estimated working memory or `null`), `free_memory` (available memory at validation time), `wait_reason` (`"fits" | "values" | "memory" | "unknown" | null`); `auto_run_eligible` is not an API field — clients derive it as `wait_reason === null`. A node waits for Run when `fits > fits_limit`, `values > values_limit` or it needs more than half of `free_memory`; the auto lane selects nodes whose `wait_reason` is `null` that honour `nodes[].auto_run_override` (`auto` | `always` | `wait`), `nodes[].auto_run` and the `auto_run_limit` preset (`low` 0.5×, `medium` 1×, `high` 2×, `unlimited` no fits/values limit but memory still applies). A `validate.validation` node counts all tests and the `try`/group combinations on the way to each model.

**`GET …/pipelines/{id}/nodes/{node_id}/outputs`** → `200`
```json
{
  "node_id": "nd_b",
  "state": "done",
  "outputs": [ { "port_id": "spectra", "port_type": "Spectra", "result_key": "res_77c0…", "summary": { "shape": [240, 1557] } } ]
}
```
`state` ∈ `idle | queued | running | done | stale | error`. The UI's "data here" marker uses these states.
*(Proposed T4.02c; session-only results decided by Quan, 2026-12-03.)* The engine keeps each node's run results in memory until the project closes: after a restart or reopen every node is `idle` until a run (then served from the cache).
- `idle`: no run of this session reached the node. During a run of the node: the live §3 state and `outputs: []` (keys arrive when the run ends, before `run.finished`).
- After a run: `done` or `error` as the run left it. `stale`: the node or an ancestor was edited (block, version, params, edges; not position or label), the node or an ancestor takes a random Generator and was run with another seed than the settings' `default_seed` *(T5.00, R105 c)*, an ancestor's result keys changed since the node was computed (e.g. a run of other targets or another seed that changed a random block's key), a result or a dataset it depends on is gone, or the run could not compute it. A run that does not compute a node (cancelled, upstream failure, not a target) keeps its earlier results.
- `outputs`: the ports that returned a value and can still be read, in the block's port order; `summary` is the §4.2 summary `content`. Unknown `node_id` → `422 REQUEST_INVALID` (`location` `path.node_id`).

### 2.7 Runs
**`POST /projects/{project_id}/runs`** → `202`
```json
{
  "pipeline_id": "ppl_01JD8V…",
  "revision": 13,
  "targets": ["nd_g"],
  "mode": "incremental",
  "lane": "manual",
  "cores": null,
  "seed": null
}
```
- `targets`: node ids to compute (plus everything upstream that is stale); `[]` = whole pipeline. The engine cuts the pipeline to the targets and their ancestors before it compiles it; an unknown id is `422 REQUEST_INVALID` *(T4.02b)*.
- `mode`: `incremental` (use cache) | `full` (ignore cache: every task runs; results are still keyed and stored).
- `lane` *(T4.02d, ADR-011)*: `manual` (default) | `auto`. `auto` runs only stale/uncomputed nodes that are eligible (`auto_run = true`, or `auto_run = null` within the deterministic `fits` / `values` limits and free memory: `limits[node].wait_reason === null`, §2.6, §9.3; the `est_s <= 2` rule of T4.02d is retired, and `est_s` no longer controls auto-run), always with cache reuse; a new `auto` run cancels and replaces an active `auto` run (never `409 RUN_ALREADY_ACTIVE`); a `manual` run cancels an active `auto` run and starts cleanly; concurrent `manual` runs return `409 RUN_ALREADY_ACTIVE`. Results and cache keys are identical across lanes.
- `cores`, `seed`: `null` = use settings.

Response:
```json
{ "run_id": "run_01JD8X…", "status": "queued", "planned_tasks": 1240, "cached_tasks": null, "first_seq": 5021 }
```
- `planned_tasks`: top-level tasks of the compiled pipeline (data source nodes not counted). `cached_tasks` is `null` here and in `run.started`: the run keys its tasks stage by stage, so the count is known only at the end and arrives in `run.finished` *(proposed T4.02b)*.

Errors: revision not current → `409 PIPELINE_REVISION_CONFLICT`; unknown pipeline → `404 PIPELINE_NOT_FOUND`; a dataset node names an unknown dataset → `404 DATASET_NOT_FOUND`; invalid pipeline → `422 RUN_PIPELINE_INVALID` with the same `issues` list as validate *(code proposed T4.02b)*; another run active in the same project → `409 RUN_ALREADY_ACTIVE` (UI offers "cancel and restart"; one run per open project because one engine owns the project's cache folder, T4.02b).

**`GET …/runs`** → `200` `{ "runs": [ <snapshot>, … ] }`, newest first, runs of this engine session only *(T4.02b)*.

**`GET …/runs/{run_id}`** → `200` — snapshot for resync after missed events; unknown run → `404 RUN_NOT_FOUND` *(proposed T4.02b)*.
```json
{
  "run_id": "run_01JD8X…",
  "pipeline_id": "ppl_01JD8V…",
  "revision": 13,
  "status": "running",
  "started_at": "2026-11-17T06:03:00Z",
  "finished_at": null,
  "seed": 69,
  "cores_used": 7,
  "progress": { "done_tasks": 512, "total_tasks": 930, "eta_s": 41 },
  "nodes": [
    { "node_id": "nd_b", "state": "done" },
    { "node_id": "nd_g", "state": "running", "progress": { "done": 37, "total": 100 } }
  ],
  "last_seq": 5733
}
```
`status` ∈ `queued | running | succeeded | failed | cancelled`.

**`DELETE …/runs/{run_id}`** → `202` `{ "status": "cancelling" }` (or the final status when the run already ended); final `run.finished` event follows. Closing the project cancels its run and waits for it.

### 2.8 Results
*(Stage 6.1, `plan_phase7.md` §8):* **`POST /projects/{project_id}/pipelines/{pipeline_id}/nodes/{node_id}/preview`** → `200` `LivePreviewResponse`. Stateless live preview for non-model blocks (`preprocess.*`, `split.*`, `stats.*`, `data.average`, `data.select`, `data.impute`, `data.interpolate`, `data.transform_columns`) outside the global run lock: body `{ "params": object, "max_rows": int | null (default 20), "width": int (default 400) }`. Uses cached/upstream input (at most `max_rows` evenly sampled rows during slider drags, every row when `max_rows` is `null`), never mutates the cache, and refuses model/validation blocks (`422 REQUEST_INVALID`). Returns `{ "kind": "spectra_before_after" | "split" | "stats" | "table", "n_total_rows", "n_shown_rows", "elapsed_ms", "axis", "axis_unit", "after_axis", "before", "after", "sample_ids", "split_counts", "stats", "table", "warnings" }`; a field that does not belong to the `kind` is `null` (`sample_ids`, `warnings`: `[]`).
- `n_total_rows` = rows of the input. `n_shown_rows` = spectra in `after` (`spectra_before_after`), or input rows used (`split`, `stats`, `table`).
- `before`, `after`: one list of numbers (`null` = missing) per spectrum, at most `max_rows` evenly sampled rows each. With `max_rows` = `null` the block is computed on every row, but at most 200 evenly sampled rows are sent. `sample_ids` names the rows of `before`; `axis` is their axis, and `after_axis` the axis of `after`, only when the block changed it (else `null`).
- `split_counts`: `{ "n_train", "n_test", "n_total", "groups_respected", "train_ids", "test_ids" }` (the first 50 sample IDs of each part).
- `stats`: `{ "summary": string, "metrics": { "<metric>": number | null }, "groups": [{ "label", "n", "min", "q1", "median", "q3", "max", "mean", "values" }] }` (at most 100 `values` per group).
- `table`: `{ "columns": [string], "rows": [[string]] }` (the first 20 rows). `data.transform_columns` and scaling blocks with `target="y"` return `kind: "table"` with `Sample` plus `Before (<col>)` and `After (<col>)` columns. `warnings`: `[{ "code", "params" }]`. On `.vcm` export (§6.4), metadata-only `data.transform_columns` steps whose outputs are not read by any downstream packaged block are omitted cleanly from replay.

**`GET …/results/{result_key}`** → `200` summary (small JSON; type-specific `content`):
```json
{
  "result_key": "res_9e12…",
  "port_type": "Results",
  "producer": { "node_id": "nd_g", "block_id": "validate.nested_cv", "block_version": "1.0.0" },
  "created_at": "2026-11-17T06:04:10Z",
  "size_bytes": 482133,
  "content": {
    "metrics": { "rmsecv": 0.84, "r2cv": 0.962, "secv": 0.84, "bias_cv": -0.02, "rpd_cv": 5.1, "rpiq_cv": 6.3, "press": 42.3, "n_lv": 7 },
    "y_unit": "%",
    "leakage_safe": true
  }
}
```

*(Proposed T6.00a.)* `content` of a `Results` also has `per_column`: `{ "<Y column>": { "<metric>": number | null } }`, the METHODS.md §8 CV metrics of every Y column in its original units, for a multi-column regression (PLS2) from `validate.cv` or `validate.nested_cv`; otherwise `null` (one Y column: `metrics` already are that column's; classification; `validate.grid_search`, which does not store them). With PLS2, `metrics.rmsecv` is in fitted units when Y was scaled (METHODS.md N28).

*(Proposed T6.06c.)* `details` of a `Results` also has `selections` when a variable-selection block (`select.*`) is re-fitted per fold (METHODS.md#selection-in-cv): a list with one entry per fold and selection node, in fold order (the `Folds` order) and then in the refit subgraph's topological order: `{ "node_id": string, "block_id": string, "fold": int, "repeat": int, "selected": [number, …] }`, where `selected` = the axis values (in the selection input's axis unit, ascending as on that axis) of the variables that node's fold state kept. Written by `validate.cv`, `validate.permutation` (the unpermuted folds) and `validate.nested_cv` (the outer folds, from the branch each outer fold chose); `validate.grid_search` carries the entries of its best candidate's branch. `node_id` of a selection step inside a search candidate is the generated id `<search>.c<i>.s<j>`. Without a selection block in the re-fitted subgraph the key is absent. This is the data of the stability map (how often each variable was selected over the folds).

*(Proposed T6.11a.)* `content` of a `Model` or `Transform` also has `projection`: when its cached `State` holds projection arrays (`loadings`, `explained_variance_ratio`, `eigenvalues`, `axis` — e.g. `explore.pca`), it is:
```json
{
  "n_components": 5,
  "axis_unit": "nm",
  "explained_variance_ratio": [0.72, 0.18],
  "eigenvalues": [12.3, 3.1],
  "t2_limit_calibration": 9.45,
  "t2_limit_new": 10.12,
  "q_limit": 0.042
}
```
Non-finite values are `null`. Non-projection `Model`/`Transform` states have `projection: null` (default `None`).

*(Proposed T6.10b.)* `content` of a `Results` also has the read-only diagnostic payloads below (each `null` when its source is absent; non-finite numbers are `null`):
- `cv_curve`: when `details` holds `lv` and `rmsecv`: `{ "lv": [int, …], "rmsecv": [number | null, …], "rmsecv_fold_se": [number | null, …] | null, "n_lv": int | null, "n_lv_global_min": int | null, "lv_rule": string | null }`; `n_lv` is `metrics.n_lv`, `rmsecv_fold_se` is `null` when `details` has no `rmsecv_fold_se`.
- `outer`: when `details` holds `outer` (a `validate.nested_cv` result): one `{ "fold": int, "repeat": int, "candidate": int, "chain": string, "n_lv": int, "inner_rmsecv": number | null }` per outer fold, in fold order.
- `permutation`: when `kind` is `"permutation"` and `details` holds `correlations`: `{ "score_name": string, "n_permutations": int, "n_lv": int, "correlations": [number | null, …], "scores_train": [number | null, …], "scores_cv": [number | null, …], "intercept_train": number | null, "slope_train": number | null, "intercept_cv": number | null, "slope_cv": number | null, "p_value": number | null, "p_value_train": number | null }`, with the unpermuted model at index 0 of the lists.
- `selections`: when `details` holds `selections` (T6.06c): `[{ "node_id": string, "block_id": string, "fold": int, "repeat": int, "selected": [number, …] }, …]` in the order of `details.selections` (the selection stability map data).

*(Proposed T6.10b.)* `content` of a `Model` or `Transform` also has `model_spectra`: when its cached `State` holds `axis` and either `coefficients` or `loadings`, and is not a projection state (`projection` is `null`), it is `{ "axis_unit": string, "n_components": int, "y_columns": [string, …], "has_coefficients": bool, "has_vip": bool, "has_loadings": bool }` (`y_columns` falls back to `classes` or `[]`; `has_vip` = `weights`, `scores` and `y_loadings` present with `n_components >= 1`); otherwise `null`.

**`GET …/results/{result_key}/figure`** → `200` JSON (Stage 8.0a, §9.5): the full serialised `FigureSpec` (`to_dict()`: `kind`, `title`, `series`, `encodings`, `style`, `subplots`, `selected_indices`, `axis_labels`, `warnings`) of a `Figure` result, drawn by the renderer. A result of another port type → `422 REQUEST_INVALID` (`path.result_key`); an unknown key → `404 RESULT_NOT_FOUND`.

**`GET …/results/{result_key}/preview`** → `200` Arrow IPC
Query parameters:
| Param | Values | Default |
|---|---|---|
| `view` | `spectra` \| `scatter` \| `table` \| `image` \| `curve` | per port type |
| `width` | plot width in pixels (64–4096) | 1200 |
| `rows` | comma list or range of sample indices | all |
| `color_by` | column name (Y, class, metadata) | none |
| `max_lines` | max spectra drawn as lines | 500 |
| `x_range` | `min,max` in axis units | full |

Behaviour for `view=spectra`:
- n ≤ `max_lines`: each spectrum decimated to ≈ `width` points (shape-preserving); columns `x` (float32), `y_{i}` (float32), plus `color` values.
- n > `max_lines`: **density mode** — a 2-D density raster (width × 256, uint16 counts) plus mean, ±1 SD, and the selected rows as lines.
- Response header `X-VibeChem-Preview-Mode: lines | density`.

*(Proposed T4.04.)*
- Views in v1: `spectra` (default for `Spectra`), `table` (default for `Table`, `Folds`, `Results`; also `Spectra`) and `scatter` (regression `Results` only, below). `image`, `curve`, `scatter` of anything else, and any view of a `Model`/`Transform` → `422 REQUEST_INVALID` (`location` `query.view`) until the steps that draw them. Unknown key → `404 RESULT_NOT_FOUND` (as §2.8 summary). Header value `table` for the table view.
- `rows`: comma list of 0-based row indices and inclusive ranges, e.g. `0,3,10-19`; used sorted, each row once; malformed or out of range → `422 REQUEST_INVALID` (`query.rows`). `n` above = the number of picked rows. Caps: `width` 64–4096, `max_lines` 1–2000 (default 500); otherwise `422`.
- `x_range` keeps the axis points with `min ≤ x ≤ max`; malformed or no point inside → `422` (`query.x_range`).
- Lines: `y_{i}` is named by the sample's 0-based row `i` in the result; decimation = min/max per bucket of two pixels, both kept in order of occurrence at the bucket's first and last `x`; NaN only where the whole bucket is NaN. `color_by` names a Y, class or metadata column (else `422`, `query.color_by`, in both modes); its values go to the schema metadata `color_by` and `color` (JSON list in `y_{i}` column order, non-finite → `null`). `color_by` and `x_range` do not apply to the table view.
- Density: over the picked rows; **no selected-row lines** in this response (with `n > max_lines` they cannot all be lines): the UI overlays a selection with a second request `rows=<selection>` (lines mode). One row per pixel column (`min(width, points)` rows; point `j` of `p` goes to column `j·width // p`): `x`, `mean`, `sd_lo`, `sd_hi` (float32, averaged per column; `sd` with `ddof=1`), `density` = fixed-size list of 256 uint16 counts (bin 0 = lowest y, equal bins over the finite min..max, saturating at 65535). Non-finite values are left out of counts, mean and SD (NaN where a column has none). Schema metadata `y_min`, `y_max` (`nan` when no value is finite), `n_spectra`.
- Table: the `…/data` columns (§2.8 data) of the picked rows, first 1,000 rows; schema metadata `n_rows` = rows picked before the cut. `Results`: its metrics as columns `metric` (string), `value` (float64; non-finite stays NaN); `rows` does not apply.

*(Proposed T6.00a.)* `view=scatter` of a regression `Results` (header value `scatter`): the data of the predicted-vs-measured and residual plots.
- One row per cross-validated prediction, in the order of `predictions` (with repeated CV a sample has one row per repeat): `row_index` (int64), `sample_id` (string), `fold`, `repeat` (int64), then for every Y column `y_true_<col>` (measured), `y_pred_<col>` (predicted) and `residual_<col>` = predicted − measured (METHODS.md §8), float64, in original Y units.
- Schema metadata `y_columns` = JSON list of the Y column names, in that order.
- All rows are sent; `rows`, `width`, `color_by`, `max_lines` and `x_range` do not apply.
- A `Results` without `y_true_<col>` columns (classification, or no predictions) → `422 REQUEST_INVALID` (`query.view`).
- With one repeat and `aggregation = pooled`, √mean(residual²) of a column equals its RMSECV. With repeats or `fold_mean` the reported RMSECV is a mean of RMSEs (METHODS.md §8), so it differs.

*(Proposed T6.10a.)*
- `content` of a classification `Results` also has `confusion`: `{ "classes": [string, …], "matrix": [[int, …], …] }` (rows = true class, columns = predicted, classes in the order of the `score_<class>` columns, all prediction rows pooled over repeats), otherwise `null`.
- `view=curve` of a classification `Results` (header value `curve`): one-vs-rest ROC curves; columns `class` (string), `fpr`, `tpr` (float64), the curves of all classes concatenated in class order; schema metadata `auc` = JSON `{ "<class>": number | null }`. A regression `Results` → `422 REQUEST_INVALID` (`query.view`).
- `predictions` of a regression `validate.cv` or `validate.test_set` result with a PLS, PCR or MLR model also has float64 columns `t2`, `q`, `leverage`, `dmodx` (METHODS.md#diagnostics; not for nested CV); `view=scatter` appends them after the per-Y columns when present.

**`GET …/results/{result_key}/data`** → `200` full data as Arrow IPC (used by table view, export, Python bridge). Above 512 MB → `413 RESULT_TOO_LARGE_USE_EXPORT`.
*(Proposed T4.02c.)*
- A key is known when a run of this engine session produced it and its entry (a data source node: its dataset) still exists, or when it is the `result_key` (or the key of a named output) of a dataset of the project, before any run too *(2026-12-25)*: `producer` is then `data.dataset` with an empty `node_id`; of several copies of the same data the first undamaged one is read. Otherwise `404 RESULT_NOT_FOUND`; a damaged dataset → `422 DATASET_DAMAGED`. Keys shared by identical nodes name the last producer.
- Summary: `created_at` = when the cache entry (or dataset) was written; `size_bytes` = its stored data files; non-finite metrics are `null`; `Model`/`Transform` `content` is `{ "producer": { "block_id", "block_version", "params" } }` only (the cached state holds no `kind` or `n_fitted`, §4.2).
- Data columns, with their stored dtypes: `Spectra` = the §4.4 table view (`sample_id`, `group_id`?, Y columns, class column, metadata columns, one float64 column per axis value, named by the value as a float, e.g. `"1100.0"`) then `row_index`; a user column with a fixed column's name appears twice. `Table`: its columns. `Results`: `predictions`, or the table named by `?table=predictions|candidates`. `Folds`: `fold`, `repeat`, `part` (`train` | `validation`), `row_index`. *(Proposed T6.11a.)* `?table=loadings` on a projection `Model` whose `State` holds `loadings` (2-D shape `(p, A)`), `axis` (1-D length `p`), `explained_variance_ratio` and `eigenvalues` → `axis` (`float64`) and `pc_1` … `pc_<A>` (`float64`). *(Proposed T6.10b.)* `?table=model_spectra` on a `Model` whose `State` has a non-null `model_spectra` summary → `axis` (`float64`); when `has_coefficients`, `coef_<Y column>` for each Y column (or `coef_y_<i>` when the names do not match the coefficient count; 1-D coefficients count as one column); when `has_vip`, `vip` (`float64`, `vibechem_core.blocks.model.pls.vip(state)`); when `has_loadings`, `loading_1` … `loading_<A>` (`float64`). Any other `table` on `Model`/`Transform`, or `?table=loadings` on a non-projection `State`, `?table=model_spectra` on a `State` without a `model_spectra` summary, a missing `Results` table, or `table` on another type → `422 REQUEST_INVALID`. The 512 MB limit (512 × 1024² bytes) applies to the stored size; `params`: `result_key`, `size_bytes`, `max_bytes`.

### 2.9 Exports
**`POST /projects/{project_id}/exports`** → `202`
```json
{
  "kind": "report",
  "pipeline_id": "ppl_01JD8V…",
  "node_id": "nd_g",
  "format": "html",
  "output_path": "C:/Users/quan/Research/HoneyNIR.vibechem/reports/nested_cv.html",
  "options": { "language": "en", "include_methods_paragraph": true, "include_bibliography": true, "bib_format": "bibtex" }
}
```
| `kind` | `format` | Output |
|---|---|---|
| `report` | `html` \| `pdf` \| `md` \| `txt` | Report with methods paragraph + references (F-72, F-75; *T6.14a*, Stage 8.3, below). The report writer renders the same section model to `html`, `md` and `txt`; **PDF** is the desktop app's print-to-PDF of the HTML; requesting `pdf` from the engine directly → `422 EXPORT_FORMAT_UNAVAILABLE` |
| `model` | `vcm` | Model package (F-70) |
| `python` | `py` | Runnable script (F-73) |
| `project` | `vcz` | Zipped project; option `include_cache: false` (only a `cache/` folder left by an older version, §6.6; a JSON boolean, else `422 REQUEST_INVALID` at `body.options.include_cache`). An `output_path` in the project folder → `422 REQUEST_INVALID` (`body.output_path`); a project file or folder that cannot be read, or a target that cannot be written → export `failed` with `PROJECT_PATH_NOT_WRITABLE` (`params.path` = the failing path, `params.detail`) *(T5.00, R103)* |
| `figure` | `svg` \| `png` \| `pdf` \| `eps` \| `tiff` | Publication figure *(T6.12a, Stage 8.2)*: options are the figure specification below (journal presets, grid rows/columns, panel letter styles, shared axes/legend and size warnings); the engine renders all five formats |
| `data` | `csv` \| `xlsx` | A dataset or a node's result table as a spreadsheet *(T6.03b)* |

`kind: model` *(T6.13a)*: `pipeline_id` and `node_id` (the model node) are required (`422 REQUEST_INVALID` at `body.pipeline_id` / `body.node_id`), `format` is `vcm`. The engine runs the pipeline up to that node on the project's datasets and writes the package of §6.4. `options`: `name` (default: the file name without `.vcm`), `confidence` (default 0.95, in (0.5, 1)), `seed` (default: the seed of the newest finished run of this pipeline in this engine session that computed the node, else the `default_seed` setting; the seed used is written to the manifest `seed`, *R150 a*). The export is `failed` with the error as `error` when the run fails.

`kind: python` *(T6.14b, F-73)*: `pipeline_id` is required (`422 REQUEST_INVALID` at `body.pipeline_id`), `format` is `py`, `node_id` is ignored, `output_path` ends in `.py` and lies outside the project folder (R103 (b)). `options` (unknown fields refused, a bad value → `422` at `body.options.<field>`): `seed` (integer, 0 or more; default: the `default_seed` setting). The file is one runnable script of the whole stored pipeline: a comment header (engine and core versions, pipeline name, id and revision, seed), the pipeline document as a JSON string, `SEED`, and `PROJECT_DIR` (the absolute path of the project folder, replaced by the first command-line argument). `python script.py [PROJECT_DIR]` loads each dataset of the pipeline from `PROJECT_DIR/data/<dataset_id>/`, runs it with `vibechem.Pipeline.run(seed=SEED)` and prints one JSON object to stdout, `{"<node_id>": {"kind": …, "metrics": {…}}}`, for every node with a `Results` output; a run that does not succeed writes the errors to stderr and exits with status 1. The same seed gives the same metrics as a run in the app. No dataset is copied: the script needs the project folder (for example the unzipped `.vcz`) and an installed `vibechem`.

`kind: data` *(T6.03b)*: one source per request — `options.dataset_id` (a project dataset; unknown → `404 DATASET_NOT_FOUND`), or `options.result_key` (a result a run of this session produced; unknown → `404 RESULT_NOT_FOUND`). A result whose port type is not `Table`, `Spectra`, `Results` or `Folds` (a Model or Transform) → `422 REQUEST_INVALID` at `body.options.result_key`; naming both sources → `422` at `body.options`. `format` is `csv` or `xlsx`, and `output_path` must end in the matching extension; like `project` it must lie outside the project folder (R103 (b)). The columns are the §2.8 table view: a dataset or a Spectra result writes `sample_id`, `group_id`, the y columns, the class column, the metadata columns, one column per axis point named by its axis value and `row_index`; a Table result writes its own columns in order, a Results result its `predictions` table. One header row, one file (a single Excel sheet, `data`). Any other format → `422 EXPORT_FORMAT_UNAVAILABLE`; an unreadable dataset or result or a write error makes the export `failed` with the problem in `error`.

`kind: report` *(T6.14a, F-72, F-74, F-75; Stage 8.3)*: without `options.scope`, `pipeline_id` and `node_id` are required (`422 REQUEST_INVALID` at `body.pipeline_id` / `body.node_id`) and name a node of that pipeline whose output is current in this engine session (any block with an output *(T7.12)*; state `done`: never run, stale, running or failed → `422 REQUEST_INVALID` at `body.node_id`). With `scope`, `node_id` is optional, `project` needs no `pipeline_id`, and a scope that covers no up-to-date result is `422 REQUEST_INVALID` at `body.options.scope` (chosen blocks without one: at `body.options.node_id` / `node_ids`). `format` is `html`, `md` or `txt` (the three from one section model, `vibechem_engine/report.py`), `output_path` ends in `.html` or `.htm`, `.md` or `.txt` to match and lies outside the project folder (R103 (b)); `pdf` → `422 EXPORT_FORMAT_UNAVAILABLE`, and the desktop app prints the `html` to `pdf`. **`POST /projects/{project_id}/exports/preview`** takes `pipeline_id`, `node_id`, `format` and `options` by the same rules and returns `{ "html": … }` without writing a file; when a valid scope has no up-to-date results yet, preview returns `200` with a localized notice HTML instead of `422` (file export still returns `422`). `options` (unknown fields refused, a bad value → `422` at `body.options.<field>`): `language` (`en` default, `ja`, `vi`, `zh`), `include_methods_paragraph` (default `true`), `include_bibliography` (default `true`), `bib_format` (`bibtex` default, `ris`), `scope` (`project` | `pipeline` default | `selected_blocks` | `single_block`; selected/single choose only blocks of the pipeline, `selected_blocks` requires non-empty `node_ids` and `single_block` requires `node_id`), `form` (`summary` | `full` default | `methods_text`; `summary` keeps the result with its chart, the data and the record of the run, `full` adds the steps, all metrics, diagnostics, the methods paragraph and bibliography, `methods_text` keeps only the methods prose and bibliography), contents toggles `include_canvas_image` (default `false`; the canvas PNG must be a valid PNG and a missing one is reported), `include_settings`, `include_tables`, `include_plots`, `include_warnings`, `include_versions` and `include_seed` (all default `true`), number options `number_format` (`null` default = 8 significant digits with no trailing zeros, `decimals` or `sigfigs`; `precision` is an integer 0 to 15, default 4, and at least 1 for `sigfigs`, which never rounds the whole part of a number: 1234.5 with 3 is `1234`; `decimal_sign` is `.` default or `,`), applied to every number in metrics, tables and predictions in all formats, and `labels` (default `{}`: i18n key → text, the `blocks.*`, `metrics.names.*` and `warnings.*` texts of the app in the report's language; a missing one is written as the words of its id). The `html` file is one self-contained document: inline CSS, plots as `data:` images (SVG, or PNG above 5 000 points), a Content-Security-Policy meta tag that forbids every other load, no script, no link, DOIs as text; every value is HTML-escaped. Markdown (`md`) links pictures stored beside the file in `<stem>_assets/fig_NN.svg` or `fig_NN.png` (a linked folder is refused; no folder is created without pictures); plain text (`txt`) keeps aligned tables, numbers and the references *(T7.12)*, and no pictures; `write_report` writes each format atomically. A `leakage_safe: false` result inserts the localized data-leakage alert before its results in every form and every file type (`html`, `md`, `txt`, and the printed `pdf`), so optimistic numbers are never shown silently. Named report presets serialize as JSON (`dump_presets` / `load_presets`, a map of 1–80 character stripped preset names to `ReportOptions`; a damaged file raises a validation error) for a profile or project. Order *(2026-12-25)*: the title is the project name, then the date in words; **result** (what was predicted, model, samples, how it was checked, the headline metrics, one line per model or Y column when there are several, predicted against measured for up to 4 Y columns, warnings in words); **data**; **pipeline steps** with the settings that differ from the defaults; **all metrics** (of every model and test of a `validate.validation`; a `candidates` table is not included); **diagnostics** (the outer folds of a nested CV, the first 200 rows and 24 columns of the predictions, split into tables that fit A4; folds and repeats count from 1); **methods** (datasets, steps with their citations, validation kind with fold count, seed and version); **references**; last **how to repeat this**, one record per run: VibeChem engine and core versions, Python, NumPy, project, pipeline name, id and revision, result nodes, run id, seed, start, finish and cores of the latest finished run that computed the node, each dataset with its content hash `res_<sha256>`, and each step upstream with block id, version and every setting. Ids, versions and time stamps appear only there. With several results every section of a kind comes before the next kind. A node without `Results` *(T7.12)* has its samples, variables, components, folds or predicted columns as its result, a picture (spectra, scores, coefficients, or the figure of a plot made of lines or points) and the first rows of its table; `project` and `pipeline` take every `Results` node and every last node that none of them covers, and a chosen block also shows its own output. A setting that was tried has all its values, and a `validate.validation` that had to choose names the best steps of each model. The bibliography lists exactly the references of the blocks upstream of the node, without the papers about a method of a block that neither ran nor was tried *(T7.12)*, and the blocks their parameters name (a `search_space` or `inner_folds` option; `validate.nested_cv` also names `validate.grid_search`), in order of first use, as a formatted list plus a `<pre>` of the BibTeX or RIS entries; the entries come from `vibechem_core/references.bib`, a copy of `docs/references.bib` that a test keeps identical. A block that cites a key missing from the file makes the export `failed` (`ENGINE_INTERNAL_ERROR`), never a shorter list. The report text and the plot axis labels are in the requested language, column names as in the data; `note` fields of `references.bib` are left out of the BibTeX.

`kind: figure` *(proposed T6.12a, F-76)*: `format` is `svg`, `png`, `pdf`, `eps` or `tiff`; `output_path` must end in `.svg`, `.png`, `.pdf`, `.eps`, `.tif` or `.tiff` (matching) and lie outside the project folder (R103 (b)). `pipeline_id` and `node_id` are not used. `options` is the figure specification (a bad value → `422 REQUEST_INVALID` at `body.options.<field>`; unknown fields are refused):
```json
{
  "template": "double",
  "dpi": 600,
  "font_pt": 8,
  "line_pt": 1.0,
  "columns": 2,
  "panel_labels": true,
  "provenance": true,
  "max_file_mb": 10,
  "panels": [
    { "kind": "line", "title": null, "x_label": "Wavenumber (cm⁻¹)", "y_label": "Absorbance", "invert_x": true,
      "series": [ { "label": "mean", "x": [4000.0, 3998.0], "y": [0.12, 0.13] } ] },
    { "kind": "scatter", "x_label": "Measured", "y_label": "Predicted",
      "series": [ { "label": null, "x": [1.0, 2.0], "y": [1.1, 1.9] } ] }
  ]
}
```
| Field | Rule |
|---|---|
| `template` | `single` (85 mm wide), `one_and_half` (130 mm), `double` (180 mm) or `custom` (default `single`). `custom` requires `width_mm` (20 to 500); a template refuses `width_mm` |
| `width_mm`, `height_mm` | Page size in millimetres. `height_mm` (20 to 600) defaults to `rows × (width_mm ÷ columns) × 0.75`; rows = ⌈panels ÷ columns⌉ |
| `dpi` | Integer 72 to 1200, default 300. Sets the pixel size and the DPI tag of `tiff` and `png`; in `svg`, `pdf` and `eps` it only feeds the preflight |
| `font_pt` | All text (ticks, labels, legend, panel labels), 4 to 24 pt, default 8; `line_pt`: line width, 0.25 to 4 pt, default 1.0 |
| `columns`, `rows` | `columns` (1 to 4) panels per row and `rows` (1 to 12) grid rows; both optional. Default `columns` = `min(number of panels, 2)` and `rows` = `ceil(panels ÷ columns)`; with `rows` and no `columns`, `columns = ceil(panels ÷ rows)` (must be at most 4), and `rows × columns` must hold every panel. Panels fill row by row |
| `panel_label_style` | `"a"` (default, lower-case `a`, `b`, `c`, …), `"A"` (upper-case) or `"(a)"` (parenthesised), drawn at the top left of each labelled panel |
| `panel_labels` | Bold panel letters at the top left of each panel, default `true` |
| `share_x`, `share_y` | Booleans, default `false`: every numeric panel uses the same limits on that axis (all panels must share the axis unit), labels are drawn only on outer panels (a panel keeps its own label when they differ), and a shared X axis takes its direction from the first panel's `invert_x` |
| `shared_legend` | Boolean, default `false`: one legend for the whole figure lists each series label once in first-appearance order, with matching colours and styles across panels; with more than 12 names each panel keeps its own legend *(2026-12-25)* |
| `colours` | Optional list of 1 to 12 `"#rrggbb"` colours for the series, in order, repeating; the app sends those of its preview. Overrides `palette`. Default: matplotlib's ten *(2026-12-25)* |
| `palette` | Optional named colour palette: `"okabe_ito"` \| `"tableau10"` \| `"viridis"` \| `"plasma"` \| `"cividis"` \| `"rdbu"` \| `"greys"` (default `null`; ignored when `colours` is set) |
| `aspect_ratio` | Optional per-panel aspect ratio when `height_mm` is unset: `"auto"` (default, 0.75) \| `"4:3"` \| `"16:9"` \| `"3:2"` \| `"1:1"` \| `"golden"` |
| `frame_style` | Axis frame style: `"open"` (default, hides top and right spines) \| `"box"` (all four spines visible) |
| `tick_direction` | Axis tick direction: `"out"` (default) \| `"in"` |
| `show_grid` | Boolean, default `false`: draws subtle major dotted gridlines behind plotted data |
| `panel_spacing` | Constrained-layout padding between panels: `"tight"` \| `"normal"` (default) \| `"wide"` |
| `journal` | Optional journal preset name from `journal_presets.json` (`generic` default). The shared publisher table (label, source, verified date, column widths `one`/`middle`/`two` in mm, width ranges, `max_height_mm`, text pt minimum/recommended, line pt min/max, font, embedded-font flag and per-content DPI map) is read by both the engine and the app composer. A page wider than the journal's widest column is shrunk to it, scaling text and height, before `TEXT_BELOW_MIN` and `HEIGHT_ABOVE_MAX` are checked |
| `panels` | 1 to 12 panels, each `{ "kind": "line" \| "scatter", "series": [ … ], "x_label"?, "y_label"?, "title"?, "invert_x"? (default `false`) }`; a series is `{ "x": [finite numbers], "y": [same length], "label"? }` with 1 to 1 000 000 points, 1 to 500 series per panel; up to 12 distinct labels get a legend right of the plot, outside its area: at most 40 % of the panel's width (a longer label is cut in the middle, "…") and no taller than the panel (the last entry is then "…"). Series with the same label are one group: one colour and one entry, and a series without a label is grey beside them. More than 12 labels: no legend *(updated 2026-12-25)* |
| `provenance` | `true` also writes `<output_path>.vcp.json` (e.g. `fig.png.vcp.json`) with `vibechem_version`, the specification and the preflight; default `false` |
| `max_file_mb` | Optional journal limit in MB (1 MB = 1 048 576 bytes); only feeds a warning |

Rendering: pixel size = `round(width_mm ÷ 25.4 × dpi)` × `round(height_mm ÷ 25.4 × dpi)`, so the physical size in the preflight is the exact pixel size over the DPI (it can differ from the request by less than half a pixel). `tiff` is RGB with LZW compression and the DPI tag; `png` carries the DPI tag; `pdf` and `eps` embed fonts as Type 42 (TrueType; no Type 3 fonts); `svg` has `width` and `height` in `mm` (physical page size). The file is written atomically. Journal and font size warnings use the printed size: with `journal` unset, a font below 6 pt is `FONT_BELOW_6PT`; with `journal` set, `TEXT_BELOW_MIN` compares the scaled printed text against the journal's text minimum (6 pt when the table states none) and `HEIGHT_ABOVE_MAX` compares the scaled height against `max_height_mm`.

**`GET …/exports/{export_id}`** → `{ "export_id", "status": "queued|running|succeeded|failed", "output_path", "error": null | problem, "preflight": null | preflight }`. `preflight` is set for two kinds of succeeded export. A `project` (`.vcz`) export that left out symlinks or Windows junctions (what they point to lies outside the project) has `warnings: ["LINKED_FILES_SKIPPED"]` and one `warning_details` entry per left-out path (`value` = the path relative to the project folder, `limit` = `null`); without any, `preflight` is `null`. For a figure export: `width_mm`, `height_mm` (physical size of the file), `width_px`, `height_px`, `dpi`, `min_font_pt`, `file_size_bytes` (the size of the written file) and `warnings`, a list of `FONT_BELOW_6PT` (`journal` unset and `font_pt` < 6), `TEXT_BELOW_MIN` (`journal` set and printed text < journal text minimum), `HEIGHT_ABOVE_MAX` (`journal` set and printed height above `max_height_mm`), `DPI_BELOW_300` (`tiff` or `png` with `dpi` < 300) and `FILE_SIZE_ABOVE_LIMIT` (`file_size_bytes` above `max_file_mb`). When warnings exist, `warning_details` is also present and lists `{ "code", "value", "limit" }` entries (point sizes for font warnings, mm for height warnings). These are advisory ids, not error codes.

### 2.10 Predictions (Predict mode, F-71)
**`POST /projects/{project_id}/predictions`** → `202`
```json
{ "model_path": "D:/models/honey_pls_v3.vcm", "dataset_id": "ds_01JD9A…" }
```
**`GET …/predictions/{prediction_id}`** → `200`
```json
{
  "prediction_id": "prd_01JD9B…",
  "status": "succeeded",
  "model": { "name": "honey_pls_v3", "vibechem_version": "1.0.0", "trained_at": "2026-11-17T06:10:00Z" },
  "result_key": "res_c3d9…",
  "applicability": {
    "n_samples": 40,
    "n_outside_t2": 2,
    "n_outside_q": 1,
    "axis_check": "ok",
    "y_range_warning": false
  },
  "warnings": []
}
```
`applicability` fields *(T6.13a)*: `n_samples`; `n_outside_t2` and `n_outside_q` count the rows above the T² and Q limits of §6.4; `axis_check` is `"ok"` (an axis mismatch is an error, below); `y_range_warning` as §6.4. `warnings` *(audit R1)*: `{code, params}` items; `PIPELINE_BLOCK_VERSION_CHANGED` once per block type before the model that is installed in another version than the package was written with (the model learnt from the numbers of the old version, so the predictions can differ), and `MODEL_SIGNAL_UNIT_MISMATCH` when one of the two signal units is `"arbitrary"`. The result `result_key` is a `Table` (§4.2) with the columns `row_index`, `sample_id`, `y_pred_<column>`, `t2`, `q`, `outside_t2`, `outside_q`, `outside_y_range` (booleans per row). `dataset_id` must be a dataset of the project (`404 DATASET_NOT_FOUND`); a `model_path` that is not an absolute path to a file → `422 REQUEST_INVALID` (`body.model_path`). The prediction runs inside the POST (a package and one dataset are small next to a run), which returns `202`; the first GET already shows `succeeded`. A package or axis error is returned by the POST itself.
Axis mismatch the model can't handle (another unit, point count or values, relative tolerance 1e-9) → `422 MODEL_AXIS_MISMATCH` with `params.expected` / `params.found` (`"<p> points, <first> to <last> <unit>"`). Data in another explicit `signal_unit` than the training data → `422 MODEL_SIGNAL_UNIT_MISMATCH` with `params.expected` / `params.found` (the two units) *(bug #228)*; when either side is `"arbitrary"` (Stage 5 §7.3 default), prediction proceeds with a warning rather than blocking. On a multi-range dataset, the output whose axis matches the model is chosen automatically. Packages are loaded without pickle (ADR-007); invalid manifest → `422 MODEL_PACKAGE_INVALID`.

### 2.11 Cache
**`GET …/cache`** → `{ "size_bytes": 1830492011, "cap_bytes": 5368709120, "entries": 4120 }`
**`POST …/cache/clear`** `{ "scope": "unused" | "all" }` → `200` `{ "freed_bytes": 912004112 }`. `all` during a run → `409 RUN_ALREADY_ACTIVE`.
`unused` (decided, Quan 2026-12-03): deletes every entry that no run has stored or loaded since the project was opened; while no run has stored or loaded anything it deletes nothing (`freed_bytes` 0). Usage is tracked in memory. Entries a failed or cancelled run did not reach count as unused; reading a result is not a use. An entry that cannot be deleted → `422 PROJECT_PATH_NOT_WRITABLE` after the others are deleted *(proposed T4.02c)*.

### 2.12 Temporary skeleton endpoint (removed)
`POST /skeleton/run` (T0.09) served raw and SNV spectra of a bundled reference dataset for the Phase 0 walking skeleton. Removed in T4.08b; `tests/api/test_app.py` asserts it is absent. Use the run (§2.7) and preview (§2.8) routes.

---

## 3. Engine API — WebSocket events

**Connect:** `ws://127.0.0.1:{port}/api/v1/events`. The first client message must be
`{ "type": "auth", "token": "{session_token}" }` within 2 s, otherwise the server closes with code `4401`. (Browsers can't set headers on WebSocket, so the token travels in the first message, not the URL.)

**Envelope (server → client):**
```json
{ "seq": 5734, "ts": "2026-11-17T06:03:41Z", "type": "node.state", "project_id": "prj_…", "run_id": "run_…", "data": { } }
```
- `seq` increases by 1 per event per engine session. A gap means events were missed → client calls `GET /runs/{run_id}`.
- Delivery is at-most-once; the snapshot endpoint is the recovery path. A client that is too slow loses its oldest waiting events, never the last one.
- Progress events are throttled to ≤ 4 per second per node.

| `type` | `data` fields | When |
|---|---|---|
| `engine.ready` | `engine_version` | After start-up |
| `engine.health` | `memory_available_bytes`, `workers_alive`, `cores_used` | Every 5 s |
| `run.started` | `pipeline_id`, `revision`, `planned_tasks`, `cached_tasks` | Run begins |
| `node.state` | `node_id`, `state`, `code?`, `message_key?`, `params?` | Any node state change |
| `node.progress` | `node_id`, `done`, `total`, `eta_s` | Long node (CV, search) |
| `run.progress` | `done_tasks`, `total_tasks`, `eta_s` | Whole run. `total_tasks` also counts the validation nodes and their dependants still to come, and may grow as fold tasks become known; `eta_s` is `null` while their time is unknown |
| `run.finished` | `status`, `duration_s`, `failed_nodes[]`, `cached_tasks` *(proposed T4.02b: top-level tasks loaded from the cache)* | Run ends |
| `log` | `level` (`debug\|info\|warning\|error`), `message`, `node_id?`, `block_id?`, `trace_id?`, `code?`, `message_key?`, `params?` *(proposed T4.02b, for coded warnings)* | Engine/block logs |
| `native.fallback` | `block_id`, `kernel`, `reason` | C++ kernel failed → Python reference used (`reason`: `worker_crashed` *(proposed T2.09)*) |
| `memory.throttled` | `old_workers`, `new_workers` | Memory guard reduced concurrency |
| `export.finished` | `export_id`, `status`, `output_path?` | Export done |
| `prediction.finished` | `prediction_id`, `status` | Prediction done |
| `cache.evicted` | `freed_bytes` | LRU eviction ran |

**Node states during a run** *(proposed T4.02b, R58 a)*: at run start every node of the (cut) pipeline is `queued`, data source nodes `done`. A node loaded from the cache goes to `done` without running; otherwise the scheduler sends `running`, `done` or `error` when the state changes (a re-fitted node runs again for its folds: `done` → `running` → `done`); `error` is final. Generated nodes (search branches, nested sub-runs) send no events. After the run, a node still `queued`/`running` becomes `idle` if the run was cancelled and `stale` if it did not run because an upstream node failed. Warnings of a node's tasks (fold tasks: of their validation node) arrive once per node after the run as `log` events, level `warning` (R60 b).

**Client → server messages (v1):** only `auth` and `ping` (`{ "type": "ping" }` → server replies `{ "type": "pong" }`). All commands go through REST.

---

## 4. Port types *(DRAFT, T0.14 — Quan reviews)*
A port is a named, typed input or output of a block (PRD F-07). Every edge connects one output port to one input port. The engine checks types **statically** when a pipeline is validated (`PIPELINE_PORT_TYPE_MISMATCH`, §2.6 validate); checks that depend on the data (matching rows, axes, presence of Y) run when the block runs and set the node to `error` (§3 `node.state`). Implemented in T2.01 (`vibechem_engine/ports/`); the Python classes behind the types come from T1.01 (`SpectralDataset`) and T1.02a/b (block contract).

### 4.1 Type registry
Eight types in v1. Names are case-sensitive and appear as `port_type` in `/blocks` (§2.3) and in pipeline files (§6).
| `name` | Carries | Python object (core) | `shape_icon` (UI_GUIDE §6) | `description_key` |
|---|---|---|---|---|
| `Spectra` | n samples × p variables on one spectral axis, plus sample annotations | `SpectralDataset` | `circle` | `ports.spectra` |
| `Table` | Rows × named columns (metadata, scores, metric tables, ID lists) | mapping column name → 1-D NumPy array, all of one length (no pyarrow in core, T1.05); the engine converts it to an Arrow table | `circle` | `ports.table` |
| `Model` | Fitted state of a predictive block (regression, classification, projection, one-class) | `ModelState` | `diamond` | `ports.model` |
| `Transform` | Fitted state of a non-predictive block that maps spectra to spectra (scaler, MSC reference, PDS/DS matrix, EPO projection) | `TransformState` | `diamond_outline` *(decided by Quan, 2026-12-05; UI_GUIDE §6)* | `ports.transform` |
| `Folds` | Row-index sets for validation: k folds, repeats, or one train/test hold-out | `FoldSet` | `triangle` | `ports.folds` |
| `Results` | Outcome of an evaluation: metrics, per-sample predictions, per-candidate search table | `ResultSet` | `square` | `ports.results` |
| `ImageCube` | Hyperspectral image: height × width × p on one spectral axis (P2) | `ImageCube` | `hexagon` | `ports.image_cube` |
| `Figure` | Drawn plot payload: panels of typed series, encodings, style, axis labels and coded warnings, returned by the ten plot blocks and `plot.combine` (Stage 8.0a) | `FigureSpec` | `square_outline` | `ports.figure` |

No `Any` type: a block that accepts several kinds of data declares a `Table` input and relies on the implicit views in §4.4 (e.g. export accepts `Spectra`, `Table` and `Results`).

### 4.2 Fields of each type
Fields are the logical content; storage in the cache is `.npy` for arrays and Arrow/Parquet for tables (ARCHITECTURE.md §2.3). `row_index` is the key to leakage safety: every row-bearing type keeps, per row, its index in the **source dataset** (the `data.dataset` node it came from), so the compiler can map folds onto any downstream object.

**`Spectra`**
| Field | Type | Notes |
|---|---|---|
| `X` | float64 array (n, p) | Signal values |
| `axis` | `{ "values": float64[p], "unit": str }` | `unit` is one of the axis units below; strictly monotonic |
| `signal_unit` | str | e.g. `absorbance`, `reflectance`, `transmittance`, `counts`, `arbitrary` |
| `sample_ids` | str[n] | Unique within the object |
| `row_index` | int64[n] | Row in the source dataset (see above) |
| `source_id` | str | `dataset_id` of the source dataset |
| `group_ids` | str[n] \| null | Replicate / batch groups (group CV) |
| `y` | float64 array (n, k) \| null | With `y_columns: str[k]`, `y_units: str[k]` |
| `classes` | str[n] \| null | With `class_column: str` |
| `metadata` | Table (n rows) \| null | Other columns kept from import |
| `column_types` | mapping of column name → str | Data type overrides kept from import (`numerical` \| `ordinal` \| `categorical` \| `text` \| `datetime`); empty `{}` when none |
| `spatial` | `{ "height": int, "width": int, "pixel": int64[n], "cube_id": str }` \| null | Set only when the rows were unfolded from an `ImageCube` (§4.4); `pixel` = row-major pixel index |
| `history` | str[] | Applied steps, e.g. `"SNV(ddof=1)"` |

**Axis units** *(Stage 13; before, only `nm`, `cm-1`, `um` and `index`)*. Plots draw `cm-1` and `ppm` from high to low (IUPAC convention) and every other unit from low to high, whatever the order of the stored values; `index` has no unit and keeps the order of its values. Files that name a Raman shift (SPC, SPA, WDF, a `Raman shift` header) suggest `raman_cm-1`; before, they gave `cm-1`.

| `unit` | Quantity | Label | Drawn |
|---|---|---|---|
| `index` | No unit (default) | Index | as stored |
| `cm-1` | IR wavenumber | cm⁻¹ | descending |
| `ppm` | NMR chemical shift | ppm | descending |
| `raman_cm-1` | Raman shift | Δcm⁻¹ | ascending |
| `nm`, `um` | Wavelength | nm, µm | ascending |
| `min`, `s` | Retention time | min, s | ascending |
| `mz` | Mass-to-charge ratio | m/z | ascending |
| `2theta` | X-ray diffraction angle | 2θ (°) | ascending |
| `degC` | Temperature | °C | ascending |
| `eV` | Energy | eV | ascending |

**Averaged rows (`data.average`, T6.03a; updated D3 Quan 2026-12-14 & Stage 5 §7.6; METHODS.md#average).** One row per group, in first-appearance order of the chosen `group_by` key (`group_ids`, `classes`, a `metadata` column or comma-separated Replicate/Factor combination in `group_column` joined with `" × "` such as `"Cultivar × Farm"`, `sample_id`, or `all`): `sample_id` = the group label, `row_index` = the first member's `row_index`, `group_ids` = the original replicate `group_id` when every member of an averaged row shares one (preserving replicate provenance for downstream grouped CV), else the group label, `spatial` = null (averaged pixels have no position). `y` and numeric metadata are aggregated like `X` (integer metadata widens to `float64`; RISKS.md R134); mixed `classes` follow `class_conflict` (`drop`, `majority`, `first`, or `error`). Combined `" × "` factor/replicate grouping also works in `split.by_group`, `validate.group_kfold`, and `validate.monte_carlo`.

Result summary `content` (§2.8): `{ "shape": [n, p], "axis": {unit, min, max}, "signal_unit", "y_columns", "has_classes", "has_groups", "has_spatial" }`.

**`Table`**
| Field | Type | Notes |
|---|---|---|
| `columns` | `[{ "name": str, "dtype": "float64" \| "int64" \| "bool" \| "string", "unit": str \| null }]` | Column names unique |
| `data` | Arrow table | |
| `row_index` | int64[n] \| null | Present when rows are samples of a source dataset; null for summary tables (e.g. ANOVA table) |
| `source_id` | str \| null | |

Summary `content`: `{ "shape": [n, m], "columns": [...] }`.

**`Model`** and **`Transform`** (same layout; separate types so a transform can never be wired where a predictor is expected)
| Field | Type | Notes |
|---|---|---|
| `kind` | Model: `regression` \| `classification` \| `projection` \| `one_class`; Transform: `preprocess` \| `transfer` | |
| `producer` | `{ "block_id", "block_version", "params" }` | Block that was fitted |
| `state` | JSON object + named arrays | Serialised without pickle (ADR-007); exact content per block |
| `input_axis` | `{ "unit", "min", "max", "p" }` | Axis the state was fitted on; applying to a different axis → `BLOCK_INPUT_AXIS_MISMATCH` |
| `output_axis` | same \| null | Transform only (e.g. range cut changes p) |
| `y_columns` / `classes` | str[] \| null | Model only |
| `fitted_rows` | `{ "source_id": str, "row_index_sha256": str, "n": int }` | Fingerprint of the training rows; lets the leakage audit (T2.05) and reports prove what a state was fitted on |

Summary `content`: `{ "kind", "producer", "n_fitted": n, ... block-specific (e.g. "n_lv") }`.
`model.simca` *(proposed T6.08b)* is kind `classification` (≥ 2 classes; class membership is in the `member_<class>` prediction columns, METHODS.md#simca); `one_class` stays for single-class authentication models (DD-SIMCA one-class, FUNCTION_CATALOG.md §10, P1).

**`Folds`**
| Field | Type | Notes |
|---|---|---|
| `scheme` | `kfold` \| `venetian` \| `contiguous` \| `loo` \| `repeated_kfold` \| `monte_carlo` \| `group_kfold` \| `holdout` \| `custom` | `holdout` = one train/test split (random, KS, SPXY, by column) |
| `source_id` | str | Dataset the indices refer to |
| `n_samples` | int | Rows of the source covered |
| `folds` | `[{ "fold": int, "repeat": int, "train": int64[], "validation": int64[] }]` | Values are `row_index` values, not positions; for `holdout` one entry where `validation` is the test set |
| `groups_respected` | bool | true when no group is split across train/validation |
| `seed` | int \| null | Seed used (null for deterministic schemes) |

Summary `content`: `{ "scheme", "n_folds", "n_repeats", "n_samples", "groups_respected" }`.
Core: `vibechem_core.data.FoldSet` with `Fold(fold, repeat, train, validation)` entries *(T1.10)*. Hold-out split blocks set `groups_respected: false` when the input has `group_ids` and `group_aware` is off; the engine turns that into `VALIDATION_GROUPS_IGNORED`. A block with several data outputs returns a dict keyed by output `port_id` (accepted, Quan 2026-11-26); a block with one output returns the object itself. CV fold blocks (T1.11) that ignore groups (k-fold, venetian blinds, contiguous blocks, repeated k-fold, Monte-Carlo CV with `group_aware` off) set `groups_respected: false` when a fold splits a `group_ids` group *(computed from the folds since audit F07; before, always false)*; leave-one-out with groups is leave-one-group-out, and group k-fold `requires: ["groups"]`. Group k-fold and Monte-Carlo CV grouped by `classes` or `metadata` set `groups_respected: false` when a fold splits a `group_ids` group, as `split.by_group` does *(Stage 5)*.

**`Results`**
| Field | Type | Notes |
|---|---|---|
| `kind` | `cv` \| `nested_cv` \| `test_set` \| `permutation` \| `search` \| `statistics` | |
| `metrics` | object: name → number | Names from METHODS.md §8, one per metric and set (e.g. `rmsecv`, `r2cv`, `bias_cv`, `rpd_cv`, `rss_c`); original Y units |
| `y_unit` | str \| null | |
| `predictions` | Table \| null | Columns `row_index`, `sample_id`, `fold`, `repeat`, `y_true_<col>`, `y_pred_<col>` (classification: `class_true`, `class_pred`, `score_<class>`; SIMCA also `member_<class>` (bool), *proposed T6.08b*, METHODS.md#simca) |
| `candidates` | Table \| null | `search` / `nested_cv`: one row per parameter candidate with its metrics |
| `leakage_safe` | bool | Copied from validation (§2.6) |
| `details` | JSON object | Block-specific (e.g. LV curve, permutation distribution). `validate.compare`: `replicates` (`averaged` \| `none` \| `mismatch`) and `n_replicates` (int \| null) say whether the p-values count a replicate once (METHODS.md#model-comparison); `validate.iso12099` has the same two fields without `mismatch` (METHODS.md#iso12099) |

Summary `content` = the `metrics`, `y_unit`, `leakage_safe` object already shown in §2.8, plus `kind` and `per_column` (§2.8, proposed T6.00a).
Core: `vibechem_core.data.Results` (same fields; `predictions` and `candidates` are column name → NumPy array mappings like every core table) *(proposed T2.10a)*. Classification metric names: METHODS.md §8 (N22, proposed T2.10a).

**`ResultsSummary.models`** *(Stage 7, Compare models; `validate.validation`)*: one row per wired model in edge order for the Compare models view: `node_id`, `block_id`, `label` (display name), `upstream_steps` (the fitted and preprocessing steps between the data source and the model), `task_type` (`regression` | `classification` | `null` when the model did not fit), `fold_errors` (per fold/repeat RMSE, or error rate for classification), `main_error` (headline CV error: RMSECV, or CV accuracy for classification), `p_value` (Holm-adjusted van der Voet p-value against the best model; 1 when the test favours this row over the best one, METHODS.md#model-comparison; `null` for the best, failed, non-comparable or multi-Y rows), `runtime_s` (additive time of the model's own jobs) and `metrics` (that model's metric map). The engine's summary also carries the table's supporting fields `status`, `error`, `y_columns`, `n_combinations`, `rmsecv`, `accuracy`, `is_best`, `rmsep`, `accuracy_p`, `r2`, `n_components`, `bias`, `slope`, `rpd` and `perm_p`, with `null` where not applicable.

**`ImageCube`** (P2; the type is fixed now so imaging blocks need no format change)
| Field | Type | Notes |
|---|---|---|
| `data` | float32 or float64 array (height, width, p) | Memory-mapped `.npy` or chunked Zarr (ARCHITECTURE.md §2.3); processed in tiles |
| `axis`, `signal_unit` | as `Spectra` | |
| `mask` | bool array (height, width) \| null | true = pixel used (ROI / background removal) |
| `pixel_size` | `{ "x": float, "y": float, "unit": str }` \| null | |
| `cube_id` | str | Stable id, referenced by `Spectra.spatial.cube_id` |
| `history` | str[] | |

Summary `content`: `{ "shape": [h, w, p], "axis": {...}, "n_masked": int }`.

**`Figure`** *(Stage 8.0a, §9.5)*
The `Figure` output carries what to draw as plain JSON-able data (`vibechem_core.blocks.plot._common.FigureSpec`); the renderer draws it.
| `FigureSpec` field | Type | Notes |
|---|---|---|
| `kind` | str | `spectra`, `scatter`, `box`, `violin`, `distribution`, `bar`, `line`, `heatmap`, `spectral_map`, `linear_projection` or `combined` |
| `title` | str | Figure title; empty keeps the automatic one |
| `series` | object[] | One mapping per series or panel, each with `type` (e.g. `lines`, `line`, `mean`, `points`, `vectors`, `bars`, `box`, `violin`, `image`, `figure`) and `panel` (0-based panel index); array values become lists and non-finite numbers `null` in `to_dict()` |
| `encodings` | object | Block-specific drawing instructions (e.g. `color_by`, `color_scale`, `preset`, `x_limits`/`y_limits`, `legend`, `reference_lines`, `breaks`) |
| `style` | object | Style parameters without the title: `font`, `font_size`, `palette`, `legend_position`, `legend_size`, `x_title`, `y_title`, `title_distance`, `subplot_titles` |
| `subplots` | `{ "rows", "cols", "titles" }` | Panel grid and per-panel titles |
| `selected_indices` | int[] | Brushed row numbers (`row_index` when present, else 0-based); same numbers as the `rows` arrays of series; empty for `combined` |
| `axis_labels` | `{ "x": label, "y": label }` | A label is `{ "text": str \| null, "key": str \| null, "unit": str \| null }`; text comes from a column name, otherwise `key` is an i18n key (`plot.axis.*`) never literal text |
| `warnings` | object[] | Coded warnings (`code`, `params`), e.g. `BLOCK_MISSING_VALUES` for dropped rows or `BLOCK_STATS_INSUFFICIENT_SAMPLES` for a zero-variance violin group |

`FigureSummary` is the summary `content` of a `Figure` result: `{ "kind", "title", "n_panels", "n_series", "rows", "cols", "selected_count", "warnings" }` (warning codes).

### 4.3 Port declaration (in `/blocks`, §2.3)
Inputs: `port_id`, `port_type`, `required`, `multiple` (already in §2.3) plus these optional fields; outputs: `port_id`, `port_type`.
| Field | Default | Meaning |
|---|---|---|
| `requires` | `[]` | Content the data must have: `y`, `classes`, `groups`, `spatial`. Checked at run time → `BLOCK_INPUT_REQUIREMENT_MISSING` |
| `rows_match` | null | `port_id` of another input of the same block whose `sample_ids` this input must match (§4.5). Checked at run time → `BLOCK_INPUT_ROWS_MISMATCH` |
| `axis_match` | null | `port_id` of another input whose axis this input must equal. Checked at run time → `BLOCK_INPUT_AXIS_MISMATCH` |
| `refit_per_fold` | false | Only on `Model`/`Transform` inputs of validation blocks: the upstream subgraph that produced this state is re-fitted per fold (§4.6) instead of being applied as is |

`port_id` is `snake_case`, unique per direction within a block. i18n: `blocks.<block_id>.ports.<port_id>` (label) and `….tip`.
*(Stage 5, `plan_phase7.md` §7.4):* A `data.dataset` node with non-empty `params.output_ports` (comma-separated `snake_case` port ids matching the committed dataset's named ranges) exposes each named port as a `Spectra` output port instead of only `spectra`. All outputs of one `data.dataset` node share the same `source_id`, `row_index`, targets, and groups so §4.6 leakage checks treat them as one data source. Missing values are removed per output (METHODS.md N1). A `.vcm` export (§2.9) takes one output: the package stores a plain data node whose `spectra` is the output the model was trained on, and a model whose own inputs or cross-validation folds use several outputs is refused (`422 REQUEST_INVALID` at `body.node_id`).

### 4.4 Compatibility rules
An edge `from_type → to_type` is valid if the types are equal **or** the pair is listed here. Everything else → `PIPELINE_PORT_TYPE_MISMATCH` (params `from_port`, `to_port`, `from_type`, `to_type`, §1 error body). Rules are returned by `GET /port-types` as `compatibility`.
| `from` | `to` | `rule` | What the receiving block sees |
|---|---|---|---|
| `Spectra` | `Table` | `implicit_view` | Columns `sample_id`, `group_id`?, Y columns, class column, metadata columns, then one `float64` column per axis value (name = value as text); `row_index` kept |
| `Results` | `Table` | `implicit_view` | The `predictions` table; a `Results` without predictions → `BLOCK_INPUT_REQUIREMENT_MISSING` |
| `ImageCube` | `Spectra` | `implicit_unfold` | One row per unmasked pixel (row-major), `sample_ids` = `px_<pixel>`, `spatial` filled; no Y. Large cubes are processed in tiles by the scheduler |

Not convertible, on purpose: `Model ↔ Transform` (a predictor is not a preprocessing step), anything `→ Folds` (folds come only from split/fold blocks), `Spectra → ImageCube` (refolding is the explicit block `imaging.refold`, input `spectra` with `requires: ["spatial"]`).
Graph rules (validated statically, T2.02):
- **Fan-out:** an output port may feed any number of inputs.
- **One edge per single input:** an input with `multiple: false` takes at most one edge → `PIPELINE_INPUT_MULTIPLE_EDGES`.
- **`multiple: true` inputs** (e.g. model comparison over several `Results`, concatenate several `Spectra`) receive their edges in the order they appear in the pipeline's `edges` array; the UI shows that order and lets the user reorder it.
- **Required inputs** unconnected → `PIPELINE_REQUIRED_INPUT_MISSING` (§2.6). Optional unconnected inputs are `None` in `apply`.
- The graph is a DAG (`PIPELINE_CYCLE`).

### 4.5 Multi-input rules
**Row matching (`rows_match`).** Rows of two inputs are paired by `sample_id`, not by position. The block receives both inputs reordered to the order of the referenced port; ids present in only one input are dropped and counted in a `log` warning. No common id, or fewer than the block's minimum → `BLOCK_INPUT_ROWS_MISMATCH` (params `port_id`, `other_port_id`, `n_common`, `n_required`).
**Axis matching (`axis_match`).** Equal unit and values (relative tolerance 1e-9). Otherwise `BLOCK_INPUT_AXIS_MISMATCH` (params `port_id`, `expected`, `found`); the fix is an interpolation block upstream — the engine never interpolates silently.

Reference port layouts (block ids indicative; the blocks themselves are P1/P2):
| Block | Inputs | Outputs |
|---|---|---|
| PDS / DS (`transfer.pds`, `transfer.ds`) | `master: Spectra` (required) · `slave: Spectra` (required, `rows_match: master`; PDS also `axis_match: master`, DS allows a different axis) · `transfer_samples: Table` (optional, column `sample_id`; absent = all ids common to master and slave) | `transform: Transform` (`kind: transfer`, fitted on the transfer samples only) · `corrected: Spectra` (all `slave` rows mapped to the master space) |
| Apply transform (`transfer.apply`) | `transform: Transform` · `spectra: Spectra` (new slave data) | `spectra: Spectra` |
| Transfer-sample selection (`transfer.select_ks`) | `spectra: Spectra` (master) | `transfer_samples: Table` (`sample_id` column) |
| Slope/bias correction | `model: Model` · `reference: Spectra` (`requires: ["y"]`) | `model: Model` |
| Domain adaptation (di-PLS) | `source: Spectra` (`requires: ["y"]`) · `target: Spectra` (`axis_match: source`, Y not needed) | `model: Model` |
| Prediction map (`imaging.predict_map`) | `cube: ImageCube` · `model: Model` | `map: ImageCube` (one band per predicted Y column / class score) |
| PLS regression (`model.pls`) *(accepted, Quan 2026-11-26)* | `spectra: Spectra` (`requires: ["y"]`) · `y_transform: Transform` (optional; a y scaling fitted with `target = y`, kept in the model state so every prediction is mapped back to original Y units, METHODS.md §1) | `predictions: Table` (`row_index`, `sample_id`, `y_pred_<col>` with all fitted LVs) · `model: Model` (`kind: regression`; state holds means, W, P, Q, R, T, B, explained variance and the `algorithm` (`nipals` / `simpls`; for SIMPLS, W = R with unit columns, METHODS.md#simpls); LV sweep and VIP from the state (VIP, algorithm: decided, Quan 2026-11-26)) |
| PCR (`model.pcr`) *(proposed T6.07a)* | `spectra: Spectra` (`requires: ["y"]`) | `predictions: Table` (as `model.pls`) · `model: Model` (`kind: regression`; state with the `model.pls` array names: `x_mean`, `y_mean`, `x_std` = 1, `y_std` = 1, `weights` = `loadings` = `rotations` = PCA loadings V (p × A), `y_loadings` Q, `scores` T, `coefficients` B, `x_explained`, `y_explained`, `axis`; values `n_components`, `y_columns`, `axis_unit`, `y_transform` = false; LV sweep from the state, METHODS.md#pcr). Params: `n_components`, `n_components_mode` |
| MLR (`model.mlr`) *(proposed T6.07a)* | `spectra: Spectra` (`requires: ["y"]`) | `predictions: Table` (as `model.pls`) · `model: Model` (`kind: regression`; the PCR state with all p components plus value `tuning_param` = null: no tuning parameter, no LV sweep, METHODS.md#mlr). No params |
| Ridge (`model.ridge`) *(proposed T6.07b)* | `spectra: Spectra` (`requires: ["y"]`) | `predictions: Table` (as `model.pls`) · `model: Model` (`kind: regression`; state `x_mean`, `y_mean`, `x_std` = 1, `y_std` = 1, `coefficients`, `axis`; values `n_components` = 1, `tuning_param` = null, `y_columns`, `axis_unit`, `y_transform` = false; no LV sweep, METHODS.md#ridge). Params: `alpha` |
| Lasso (`model.lasso`) *(proposed T6.07b)* | `spectra: Spectra` (`requires: ["y"]`) | `predictions: Table` (as `model.pls`) · `model: Model` (`kind: regression`; state `x_mean`, `y_mean`, `x_std` = 1, `y_std` = 1, `coefficients`, `axis`; values `n_components` = 1, `tuning_param` = null, `y_columns`, `axis_unit`, `y_transform` = false; no LV sweep, METHODS.md#lasso). Params: `alpha`, `max_iter` |
| Elastic Net (`model.elastic_net`) *(proposed T6.07b)* | `spectra: Spectra` (`requires: ["y"]`) | `predictions: Table` (as `model.pls`) · `model: Model` (`kind: regression`; state `x_mean`, `y_mean`, `x_std` = 1, `y_std` = 1, `coefficients`, `axis`; values `n_components` = 1, `tuning_param` = null, `y_columns`, `axis_unit`, `y_transform` = false; no LV sweep, METHODS.md#elastic-net). Params: `alpha`, `l1_ratio`, `max_iter` |
| Cross-validation (`validate.cv`) *(proposed T2.10a)* | `model: Model` (`refit_per_fold: true`; PLS1, PLS2, PLS-DA from T2.10b, METHODS.md N28, N29) · `folds: Folds` | `results: Results` (`kind: cv`, METHODS.md#cv; LV curve in `details`) · `model: Model` (the input model cut to the chosen LV count = a refit at n_lv, METHODS.md#cv step 7; T2.10b). Params: `aggregation`, `lv_rule` (`global_min`, `one_se`, `ttest`, `wold`, `haaland_thomas`, `van_der_voet`), `alpha`, `wold_threshold`, `f_alpha`, `randomisation_alpha`, `n_randomisations`, `micro_metrics`, `severe_imbalance_ratio`, `y_variance_ratio` (METHODS.md#cv). The engine runner hands the block the per-fold states and validation spectra |
| Preprocessing grid search (`validate.grid_search`) *(proposed T2.10c)* | `model: Model` (`refit_per_fold: true`; the model block every candidate copies) · `folds: Folds` (shared by every candidate) | `results: Results` (`kind: search`, METHODS.md#grid-search: `candidates` table with `candidate`, `chain`, the CV metric names, `rmsecv_at_n_lv`; `metrics`/`predictions` of the best candidate; `details.best`, `best_chain`, `n_candidates`, `criterion`). No `model` output (§4.7 point 4). Params: `search_space` (§5.2), `n_jobs` (§5.3 note) and the `validate.cv` params. Size caps N ≤ 1000 candidates, M ≤ 1000 LV counts, N·M ≤ 50000 (METHODS.md N31). The engine runner runs each candidate as a `validate.cv` branch (chain between the node feeding the model block's first input and a copy of the model block; generated node ids `<search>.c<i>`, `.s<j>`, `.model`) and hands the branches' `Results` to the block |
| PCA (`explore.pca`) *(proposed T6.04a)* | `spectra: Spectra` | `scores: Table` (`row_index`, `sample_id`, `pc_1` … `pc_<A>`, `t2`, `q`, `leverage`; one row per input row, training or new) · `model: Model` (`kind: projection`; state holds `mean`, `loadings` (p × A), `eigenvalues` and `explained_variance_ratio` of all min(n, p) components, `n_train`, `confidence` and the limits `t2_limit_calibration` (Beta), `t2_limit_new` (F), `q_limit` (Jackson–Mudholkar or Box), METHODS.md#pca, N33, N34) |
| Variable selection (`select.vip`, `select.selectivity_ratio`, `select.jackknife`) *(proposed T6.06a)* | `spectra: Spectra` (`requires: ["y"]`; `selectivity_ratio` and `jackknife` need exactly one y column) | `spectra: Spectra` (input restricted to the `keep` columns and their axis points; carry `row_index`, `sample_id`, y, groups, classes and metadata unchanged) · `scores: Table` (one row per input variable: `axis` float64, `score` float64, `selected` bool; jackknife also `coefficient`, `std_error` float64; no `row_index`, no `sample_id`) · `transform: Transform` (state arrays `axis`, `keep` int64 column indices ascending, `score`; jackknife also `coefficient`, `std_error`; values `method`, `axis_unit`, `n_lv`; `fit` records `fitted_rows`; `apply` checks axis and uses the training `keep` without refit). Params: `n_components`, `n_components_mode`, `n_segments` (fixed-segment scorer, METHODS.md#subset-scorer), VIP `threshold` (METHODS.md#vip-selection), selectivity ratio `criterion`, `alpha`, `threshold` (METHODS.md#selectivity-ratio), jackknife `t_threshold`, `iterative` (METHODS.md#jackknife) |
| Interval, projection and sampling selection (`select.ipls`, `select.spa`, `select.cars`) *(proposed T6.06b)* | `spectra: Spectra` (`requires: ["y"]`; `spa` and `cars` need exactly one y column) | As the variable-selection row above (same ports, `apply` and state layout; `method` ∈ `ipls`, `spa`, `cars`; `spa` has no `n_lv`). `scores` extra columns: `ipls` `interval` int64 · `spa` `order` int64 (1-based, 0 = not selected). `cars` state also holds `run_n_variables`, `run_rmsecv` and `seed`. Params: METHODS.md#ipls, #spa, #cars |
| t-test (`stats.ttest`) *(Stage 13)* | `spectra: Spectra` | `table: Table` (the columns of `stats.group_tests` for the same `test`, then `ci_low`, `ci_high` float64: the confidence interval of the mean or of the mean difference, blank at the open end of a one-sided test) · `results: Results` (`kind: statistics`). Params: `test` (`ttest_1samp`, `ttest_ind`, `ttest_paired`), `target`, `column`, `wavelength`, `group_by`, `group_column`, `mu`, `alternative`, `equal_var`, `alpha`, `confidence` |
| ANOVA (`stats.anova`) *(Stage 13)* | `spectra: Spectra` | `table: Table` · `results: Results` (`kind: statistics`), both as `stats.group_tests` for the same `test`. Params: `test` (`anova_oneway`, `anova_twoway`), `target`, `column`, `wavelength`, `group_by`, `group_column`, `factor_b_by`, `factor_b_column`, `ss_type`, `tukey_hsd`, `alpha`. `stats.group_tests` stays registered for saved pipelines |
| Refold (`imaging.refold`) | `spectra: Spectra` (`requires: ["spatial"]`) | `cube: ImageCube` |
| ROI / mask (`imaging.roi`) | `cube: ImageCube` | `cube: ImageCube` (with `mask`) · `mean_spectra: Spectra` (one row per ROI) |

**ImageCube inside ordinary pipelines.** Every P0 preprocessing block works on a cube through `implicit_unfold`; its output is `Spectra` with `spatial` set, and `imaging.refold` turns it back into a cube. Fitted blocks applied to unfolded pixels follow the same fit/apply rules as any `Spectra` (a model is fitted on calibration spectra, then applied to pixels).

### 4.6 Fitted states, folds and validation (leakage)
- A fitted block has the usual data outputs plus an optional state output (`model: Model` or `transform: Transform`). Inside a pipeline the compiler splits it into fit and apply tasks (ARCHITECTURE.md §3.2); the state port exists so a state can be applied to other data or exported.
- **Split and fold blocks** take `spectra: Spectra` and output `folds: Folds`. Hold-out splits (random, KS, SPXY) also output `train: Spectra` and `test: Spectra` for convenience; both carry `row_index`, so a later `fit` on `test` rows is still detected.
- **Validation blocks** (CV, nested CV, permutation, grid search) take `model: Model` with `refit_per_fold: true` and `folds: Folds`, and output `results: Results` and `model: Model` (refit on all training rows). The compiler re-runs the whole upstream subgraph between the dataset node and the `model` port once per fold, with every `fit` task restricted to that fold's `train` rows and `apply` tasks run on train and validation rows. The `Folds` and the model's subgraph must come from the same source dataset → `PIPELINE_FOLDS_SOURCE_MISMATCH`. Exact scope (compiler, T2.04): the fold source is the `Spectra` stream feeding the block that produced the `folds` input (e.g. a hold-out `train` output when the folds are made on it); the re-fitted subgraph is every node downstream of that stream that feeds the `refit_per_fold` port. A `refit_per_fold` source that is not downstream of the fold source → `PIPELINE_FOLDS_SOURCE_MISMATCH`; a fitted block upstream of the fold source (fitted once on rows that are some fold's validation rows) → `PIPELINE_LEAKAGE` on that node, so fold blocks go on the data before any fitted preprocessing. Fold rows are selected by `row_index` (`SpectralDataset.rows`), never by position. A fitted block upstream of a block whose `train`/`test` output is used is `PIPELINE_LEAKAGE` too (fitted on the test rows). Row provenance (T2.05, `engine/compiler/leakage.py`): every node without input edges is a data source, identified by `block_id` + `params`; an output port named `train` or `test` (hold-out splits) and, inside a fold, the fold source stream narrow the rows a stream holds. The first declared input of a fitted block holds its training rows. Any other fit input from the same source must hold a subset of them, and no fit input may hold `test` rows; inside a fold every fit input from the fold source's dataset must be the fold's `train` rows; otherwise → `PIPELINE_LEAKAGE` on that node and port (e.g. MSC `reference` from the unsplit dataset, a `y_transform` fitted on all rows). Inputs from another source are allowed. Nested CV *(T2.10d, decided by Quan 2026-11-28)*: the inner folds are the scheme parameter `inner_folds` (`block_ref`, §5.2) of `validate.nested_cv`, run on each outer fold's training rows of the fold source stream, never a `Folds` input made on all rows; each inner run is compiled as its own pipeline, so these rules apply inside it too (METHODS.md#nested-cv). `validate.nested_cv` has no `model` output (§4.7 point 5).
- **External test set** (`validate.test_set`): `model: Model` (`refit_per_fold: false`, applied as is) · `spectra: Spectra` (`requires: ["y"]` or `["classes"]`) → `results: Results`. If the test rows overlap `Model.fitted_rows` → `PIPELINE_LEAKAGE`. Replay *(bug #227, RISKS R142)*: blocks on the test branch (between `split.*:test` or a `data.dataset` and `spectra`) must be the first blocks of the model's training chain (same `block_id`, `params` and output port, none fitted); the engine applies the rest of the chain to the test spectra with the training states, but without the row choice of a `data.select` (METHODS.md#test-set). Any other test branch, or a `model` input not fed by a model trained on `Spectra` (e.g. a grid search's model), → `PIPELINE_TEST_BRANCH_MISMATCH` on the node at run time. Checked statically (T2.05): a `Model`/`Transform` input whose state did not pass the split's `train` output, on a node that also receives that split's `test` rows → `PIPELINE_LEAKAGE` on the state port; the run-time `fitted_rows` check comes with the block.
- **Container blocks (UI_GUIDE §6).** A nested-CV or grid-search container on the canvas is a drawing of a validation block plus the subgraph feeding its `refit_per_fold` port; it is not a separate port type. How the pipeline file records which nodes sit inside a frame is decided in T2.03 (§6).

### 4.7 Open points for review
1. **Decided (Quan, 2026-12-05): A, `diamond_outline`** (outline diamond next to the filled `Model` diamond; UI_GUIDE §6, §6.2). `shape_icon` in §4.1 and `vibechem_engine/ports/` stay as they are. *(T4.04g drew three candidates: A `diamond_outline`, B `diamond_dot`, C `diamond_half`.)*
2. **Decided (Quan, 2026-11-27): option 1.** Validation via `refit_per_fold` on a `Model` input (above), no explicit container nodes with inner input/output ports. Format v1 stays without frames (§6.3); the per-fold scope is derived from the subgraph feeding `refit_per_fold` (§4.6). *Revise 261206:* canvas groups and frames come with format v2 (§8.5, proposed); they are flattened before compiling, so this validation decision stands.
3. `transfer_samples` as a `Table` of ids (above) vs. a `Spectra` subset of the master set.
4. *(T2.10c)* `validate.grid_search` has no `model` output, unlike the other validation blocks of §4.6. Why: each candidate's preprocessing is fitted only inside its generated branch, and the fitted states of the best chain's steps (MSC reference, scaling means and SDs, …) are not collected into a `Model`; a PLS or PLS-DA state alone is the regression on preprocessed X, so on raw spectra it would predict wrong values without any error. What the user does instead: wire the blocks of `details.best_chain` (every parameter is listed) between the data and the model block and run `validate.cv`; that pipeline's `model` output is the one to save and apply. Options: (a) **none in v1 (current)**: no new format, the deployed chain stays visible on the canvas; one manual rewiring step. (b) a `Model` that bundles the chain's fitted states with the PLS state: one-click deploy, but a new state layout in `.vcm` (§6.4), in prediction (§2.10) and in the leakage audit (`fitted_rows` per step). (c) the UI turns `best_chain` into canvas nodes: the graph stays the only truth and no format changes, but it is canvas work (Phase 4). Revisited with the UI, when (b) and (c) can be weighed on a real flow (METHODS.md N30).
5. *(T2.10d)* `validate.nested_cv` has no `model` output either. Why: nested CV estimates the performance of the tuning procedure, and each outer fold may choose another chain and LV count, so there is no single model to return. The model to deploy is the procedure run once on all rows (`validate.cv`, or a grid search and `validate.cv` on its best chain, point 4); `details.outer` lists every outer fold's choice. A bundled "tune on all rows, return the model" output would need option (b) of point 4 for chains. Proposed with METHODS.md N32; Quan decides.

## 5. Block parameter schema *(DRAFT, T1.03 — Quan reviews)*
The `params` list of `GET /blocks/{block_id}` (§2.3). The inspector form is generated from it (ADR-005), pipeline files store the values (`nodes[].params`, §2.6/§6), and the engine validates those values against it. Source of truth in code: `Param(...)` fields of a block's params dataclass (`vibechem_core.block`); `BlockMeta.to_detail_dict()` produces the `/blocks/{id}` object; `vibechem_engine.api.schemas.BlockDetail` (pydantic) is this section as a model and gives its JSON Schema.

### 5.1 Parameter entry
Fields present for every type:
| Field | Type | Meaning |
|---|---|---|
| `param_id` | str, `snake_case` | Unique within the block; the key in `nodes[].params` |
| `type` | see §5.2 | Parameter type |
| `default` | JSON value of `type` | Used when the pipeline does not set the parameter. Never `null` (no nullable parameters in v1) |
| `label_key` | str | Default `blocks.<block_id>.params.<param_id>` |
| `tooltip_key` | str | Default `blocks.<block_id>.params.<param_id>.tip` |
| `advanced` | bool | `true` = shown under "Advanced" in the inspector |

String files (app only, no API field; T5.00b): an `enum` value's text is the key `<label_key>.options.<value>`, the raw value when the key is missing. A label key and its `.tip` / `.options.*` keys sit as flat dotted keys under `params` in the string files, because one JSON node cannot be both a string and an object.

Optional fields, present only when set:
| Field | Types | Meaning |
|---|---|---|
| `min`, `max` | `int`, `float` | Inclusive bounds (numbers) |
| `odd_only` | `int` | `true` = value must be odd (e.g. Savitzky–Golay window) |
| `choices` | `enum` (required there) | Allowed values: a non-empty list of JSON scalars of one kind (all str, all int, all float or all bool), no duplicates; `default` is one of them |
| `unit` | `int`, `float` | Display unit of the value, e.g. `nm`, `cm-1`, `%`, `s`; text, not translated |
| `constraint` | `int`, `float` | Cross-field rule `"<param_id> <op> <operand>"`: the left side is this parameter, `<op>` ∈ `<` `<=` `>` `>=` `!=`, `<operand>` is another `int`/`float` parameter of the block or a number. Example: `"polyorder < window"`. Single spaces around `<op>`; parsed, never evaluated as code |
| `visible_if` | any | `{ "param_id": "<other>", "values": [...] }`: the inspector shows this field only while the other parameter (type `bool` or `enum`) has one of `values`. A hidden parameter keeps its value and is still validated |
| `essential` | any | *(Stage 6.3, §9.4)* `true` = primary control shown above "More settings" in the Block Panel (default `false`) |
| `control` | any | *(Stage 6.3, §9.4)* UI control hint: `"slider"` \| `"segmented"` \| `"range_on_spectrum"` \| `"column_picker"` (default `null`) |
| `preview` | any | *(Stage 6.3, §9.4)* `true` = editing this parameter triggers live side-by-side preview in the Block Panel (default `false`) |

### 5.2 Types
| `type` | JSON value | Extra fields | Status |
|---|---|---|---|
| `int` | integer (not `true`/`false`) | `min`, `max`, `odd_only`, `unit`, `constraint` | implemented |
| `float` | number, finite; integers are accepted and stored as float | `min`, `max`, `unit`, `constraint` | implemented |
| `bool` | `true` / `false` | — | implemented |
| `enum` | one of `choices` (same kind: `1` does not match `true`, `"1"` does not match `1`; JSON has one number type, so an integer matches a float choice: `1` selects `1.0`) | `choices` | implemented |
| `string` | string | — | implemented |
| `range` | `[low, high]` numbers, `low <= high` | `min`, `max`, `unit` | *reserved*: shape fixed, `Param` refuses it until the first block that needs it |
| `wavelength_range` | `[low, high]` in the unit of the input spectral axis; checked against the axis at run time | — | *reserved* |
| `wavelength_ranges` | `[[a, b], ...]`: at least one pair of finite numbers in the unit of the input spectral axis, each pair in either order (stored as `[min, max]` when parsed); checked against the axis at run time by the block: no axis point selected → `BLOCK_PARAM_INVALID` reason `constraint` | — | implemented *(T1.07)* |
| `column_ref` | string: a column name of the input data | `roles`: subset of `y`, `class`, `group`, `metadata` the column may have | *reserved* |
| `list` | array of scalars | `item_type` (`int`\|`float`\|`string`), `min_items`, `max_items` | *reserved* *(deferred in Phase 6 per D1, Quan 2026-12-14: `data.select.row_sample_ids` uses comma-separated `string`, `data.interpolate` uses `second_input` or linspace; see RISKS.md R134 to upgrade when implemented)* |
| `search_space` | `[[option, ...], ...]`: a non-empty list of slots, each a non-empty list; an option is `null` (skip the slot) or `{ "block_id": str, "params": object }` (`params` optional, default `{}`; no other keys). Block ids and option params are checked against the registry when the search runs (§5.3) | — | *proposed T2.10c* (`validate.grid_search`, METHODS.md#grid-search) |
| `block_ref` | `{ "block_id": str, "params": object }` (`params` optional, default `{}`; no other keys): one registered block and its parameter values; the block and its params are checked against the registry when the node runs (§5.3) | — | *proposed T2.10d* (`validate.nested_cv` `inner_folds`, METHODS.md#nested-cv) |
A reserved type is implemented (and this table updated to "implemented") in the step of the first block that needs it.

### 5.3 Validation of values
`vibechem_core.block.parse_params(params_type, values)` turns the `nodes[].params` object into the block's params dataclass. Missing parameters take their `default`. The first problem found raises `BLOCK_PARAM_INVALID` (§7) with `params`: `param_id`, `reason` and, when it helps the message, `value` (scalars only) and `constraint`. When `params` itself is not a JSON object: `reason` `type` without `param_id`.
| `reason` | When |
|---|---|
| `unknown` | Key that is not a `param_id` of the block |
| `type` | Value of the wrong JSON type, or a non-finite float; for `wavelength_ranges` also an empty list or an item that is not a pair of finite numbers |
| `below_min` / `above_max` | Outside `min` / `max` |
| `not_odd` | `odd_only` and the value is even |
| `not_a_choice` | `enum` value not in `choices` |
| `constraint` | A `constraint` is false (checked after every value is valid) |
| `unknown_block` | *(`search_space`, proposed T2.10c; `block_ref`, proposed T2.10d)* An option's (or the `block_ref`'s) `block_id` is not registered |
| `not_a_fold_block` | *(`inner_folds`, proposed T2.10d)* The block is not a fold block: its inputs are not exactly one `Spectra` input, or it has no `Folds` output |
| `not_a_spectra_step` | *(`search_space`, proposed T2.10c)* An option's block is not a chain step: its first input is not `Spectra`, another input is required, or it has no `Spectra` output |
| `too_many_candidates` / `too_many_lv` / `search_too_large` | *(`search_space`, proposed T2.10c, caps decided by Quan 2026-11-28)* More than 1000 candidates (N), more than 1000 LV counts (M, the model block's `n_components`), or N·M > 50000; params `n_candidates`, `n_lv`, `n_iterations`, `limit`; checked before any candidate runs (METHODS.md N31) |
| `serial_too_large` | No longer raised *(T3)*: a search is never refused for having only one worker. Was *(`n_jobs`, proposed T2.10c)*: N·M > 1000 iterations with w = 1 |

For `search_space` the error also has `slot` and `option` (0-based positions); `value` is the block id (`unknown_block`, `not_a_spectra_step`) or the option's `param_id` (an option parameter's own reason, e.g. `not_odd`). These are raised when the search runs, as node errors of the search node. For `inner_folds` (`validate.nested_cv`) `value` is the block id (`unknown_block`, `not_a_fold_block`) or the fold block's `param_id` (its own reason, e.g. `below_min`); raised before anything runs, as a node error of the nested node.

`validate.grid_search` parameter `n_jobs` *(proposed T2.10c, Quan 2026-11-28)*: `int`, default `-10`, constraint `n_jobs != 0`; positive = that many workers, negative = all cores minus `|n_jobs|`, clamped to at least 1 (`-10` on 8 cores → 1, on 32 cores → 22). The run's search workers are w = min(that value, the executor's workers); w is the core budget of every scheduler stage that holds the search's branch tasks (shared with the other tasks of those stages; several searches in one stage → the smallest w). Decision by Quan, option A (2026-11-28).
In `POST …/validate` (§2.6) it is an `error` issue with `node_id`; raised while a block runs, it sets the node to `error` (§3). Block definitions are checked when a block is registered: defaults must pass the same rules, and `constraint`/`visible_if` must name another parameter of a suitable type (definition mistakes raise `TypeError`/`ValueError`, not a code).

### 5.4 Open points for review
1. Constraint as a restricted string (above, keeps the §2.3 form) vs. a structured object `{ "left", "op", "right" }`.
2. One code `BLOCK_PARAM_INVALID` with a `reason` param vs. one code per reason.
3. `visible_if` with one condition only; `and`/`or` combinations wait for a block that needs them.

## 6. File formats *(v1, frozen at the Phase 2 gate 2026-11-29: a change needs format 2 and a migration)*
Code: `vibechem_engine.formats` (pydantic models, `load_*`/`save_*`, `read_model`/`write_model`). JSON Schemas (exported from the models, kept in sync by a test): `packages/engine/src/vibechem_engine/formats/schemas/{pipeline,project,model_manifest}.schema.json`. No pickle anywhere (ADR-007; a test scans `packages/*/src`).

### 6.1 Common rules
- UTF-8 JSON, `snake_case` keys, timestamps `YYYY-MM-DDTHH:MM:SS[.fff]Z`. Written with LF line endings, through a temporary file that replaces the target (no half-written file after a crash).
- Every file carries an integer `format_version`. **Unknown keys are rejected**; any field change bumps `format_version` and ships a migration (§6.5). (The API's "ignore unknown fields" rule, §1, is for HTTP clients, not files.)
- Values must have their exact JSON type (no `"12"` for `12`, no `true` for `1`); integers are accepted where a number is expected. `NaN`, `Infinity`, numbers that overflow to infinity (e.g. `1e400`) and a key repeated within one object are rejected. Timestamps must be real dates and times in ASCII digits.
- A JSON file larger than 16 MiB is rejected before parsing.
- An invalid file raises the format's code (§7) with `params.reason`:
| `reason` | Extra params | When |
|---|---|---|
| `json` | `detail` | Not UTF-8, not JSON, not an object, NaN/Infinity/overflow, repeated key |
| `too_large` | `limit` (bytes) | Over the size limit |
| `schema` | `location` (dotted path, e.g. `nodes.1.node_id`; `""` for whole-document rules), `detail` (English) | First field that breaks the schema or a rule below; also a migration that fails on a malformed old file |
| `version` | `found` (int or null), `supported` | `format_version` missing, newer than this app, or without a migration path |
| `zip`, `entry`, `state` | see §6.4 | Model packages only |

### 6.2 Project folder and `project.json`
Folder layout (ARCHITECTURE.md §2.3): `project.json` · `data/<dataset_id>/` (dataset storage: defined by the project/dataset step) · `pipelines/<pipeline_id>.vcp.json` · `templates/<template_id>.vct.json` (user templates, created on first use) · `models/*.vcm` · `reports/`. All references inside the folder are relative (ADR-006). The result cache is not in the folder (§6.6).

`project.json` (format 1):
| Field | Type | Notes |
|---|---|---|
| `format_version` | `1` | |
| `project_id` | `prj_…` | |
| `name` | str, non-empty | |
| `created_at`, `updated_at` | timestamp | |
| `datasets` | `ds_…`[] | Unique; order = display order; each is `data/<dataset_id>/` |
| `pipelines` | `ppl_…`[] | Unique; order = display order; each is `pipelines/<pipeline_id>.vcp.json` |
**Dataset folder `data/<dataset_id>/`** *(proposed T4.01b)*: the `save_state` layout (§6.4, ADR-007): `state.json` + `arrays/<j>.npy`, written once at commit (into `data/tmp-<dataset_id>/`, then renamed) and never changed. `values` = the §2.5 dataset object plus `class_column` (str or null), `y_units` (str[]), `range_units` and `column_types` (mapping column name → data type; `{}` when none). Arrays: `X` (n × p float64), `axis` (p float64), `sample_ids` (str), and when present `y` (n × k float64), `group_ids` (str), `classes` (str), `metadata.<column>` (float64 or str, in role order). Read back with `allow_pickle=False` as a `SpectralDataset` with `source_id` = `dataset_id` and `row_index` 0 … n − 1.

No absolute `path`: the API manifest's `path` (§2.4) is where the engine opened the folder. Loading migrates in memory; writing the upgraded file back after the `project.json.bak-{timestamp}` backup (§2.4) is done by project open. Invalid → `PROJECT_FILE_INVALID`.

### 6.3 Pipeline file `pipelines/<pipeline_id>.vcp.json`
The pipeline document of §2.6, **format 3** *(v2 frozen T4.13a, ADR-012; v3 Stage 4 free canvas notes; v1 and v2 are upgraded when they are opened, §6.5)*:
| Field | Type | Notes |
|---|---|---|
| `format_version` | `3` | v1 → v2 → v3 migrate in memory via `@migration("pipeline", 1)` and `@migration("pipeline", 2)` |
| `pipeline_id` | `ppl_…` | |
| `name` | str, non-empty | |
| `revision` | int ≥ 0 | §1 concurrency control |
| `nodes` | node[] | `node_id` unique |
| `edges` | edge[] | `edge_id` unique; order = order of a `multiple: true` input's edges (§4.4) |
| `groups` | group[] | default `[]`; `group_id` unique; collapsible canvas groups (ADR-012) |
| `frames` | frame[] | default `[]`; `frame_id` unique; visual regions behind blocks |
| `annotations` | annotation[] | default `[]`; `id` (`nt_…`) unique; free canvas text boxes and arrows (Stage 4, §6.1 of Phase 7 plan) |
| `created_at`, `updated_at` | timestamp | |

Node: `node_id` (`nd_…`), `block_id` (as in the block registry), `block_version` (`MAJOR.MINOR.PATCH`), `params` (JSON object, values checked against the block's schema by `parse_params`, §5.3), `position` `{x, y}` (numbers), `label` (str or null), optional `auto_run` (`bool | null`, default `null` = follow block `cost`, T4.02d), optional `notes` (plain text `str | null`, default `null`, ≤ 2,000 characters, T4.13a), and optional `try` (`dict[ParamId, list | {"from", "to", "step"}]`, plus optional reserved `"when": { "<controller_param>": { "<controller_value>": { "<sub_param>": list | {"from", "to", "step"} } } }` for per-method / per-parent scoped sub-parameter sweeps; parameters whose `visible_if` condition is unmet are pruned and reverted to default before counting and expansion).
Edge: `edge_id` (`eg_…`), `from_node`, `from_port`, `to_node`, `to_port` (port ids `snake_case`).
Group: `group_id` (`grp_…`), `label` (str, non-empty), `node_ids` (non-empty `NodeId[]`, unique within the group and disjoint across groups), `promoted_params` (default `[]`, each `{ "node_id": NodeId, "param": str }` where `node_id` is in the group's `node_ids`, `param` is `snake_case`, and `(node_id, param)` is unique within the group), `collapsed` (`bool`, default `false`).
Frame: `frame_id` (`frm_…`), `label` (str, non-empty), `node_ids` (`NodeId[]`, default `[]`, unique within the frame), `color` (block class token `data | explore | preprocess | split | select | model | transfer | stats | imaging | deploy` or `null`, default `null`), `notes` (plain text `str | null`, default `null`, ≤ 2,000 characters).
Annotation *(proposed Stage 4)*: discriminated union on `kind`:
- Text box: `{ "id": "nt_…", "kind": "text", "x": float, "y": float, "text": str (≤ 2,000 chars) }`.
- Arrow: `{ "id": "nt_…", "kind": "arrow", "x1": float, "y1": float, "x2": float, "y2": float }`.
Ids after the prefix are `[0-9A-Za-z]+` (ULIDs in practice).
Checked at load beyond the JSON Schema: unique node, edge, group, frame and annotation ids; every edge, group and frame names existing nodes (RISKS R50); no node belongs to more than one group; every promoted param references a node inside its group without duplicates. Port names, port types, required inputs, promoted parameter existence on the inner block, and cycles are graph/pipeline validation (`vibechem_engine.graph`, `vibechem_engine.pipeline`, §4.4), not file validity. Invalid → `PIPELINE_FILE_INVALID`.
**Container frames (§4.6) and flattening (ADR-012):** nested-CV and grid-search validation scopes stay derived from the graph (`refit_per_fold`, §4.7.2). Canvas groups, frames, notes and annotations are flattened (stripped) by `compile_pipeline` before compiling, so compiled tasks, cache keys and results are identical to the flat pipeline; validation reports issues inside a group at the inner `node_id`.

### 6.4 Model package `models/<name>.vcm`
A zip (stored or deflate) with exactly these entries:
```
manifest.json
states/<i>/state.json          i = 0 … len(states) − 1
states/<i>/arrays/<j>.npy      layout of vibechem_core.block.save_state (T1.02b)
```
State layout (T1.02b, adopted): `state.json` = `{"state_version": 1, "values": {<JSON>}, "arrays": ["<name>", …]}`, `arrays/<j>.npy` for the j-th name (files named by position, so names never become paths), loaded with `allow_pickle=False`.
`manifest.json` (format 1):
| Field | Type | Notes |
|---|---|---|
| `format_version` | `1` | |
| `name` | str, non-empty | §2.10 `model.name` |
| `vibechem_version` | str | App version that wrote it |
| `trained_at` | timestamp | |
| `pipeline` | pipeline document (§6.3) | The nodes needed to apply the model (*T6.13a*, below) |
| `states` | `[{node_id, block_id, block_version}]` | One per fitted node; `states[i]` is stored in `states/<i>/`. Each must match a pipeline node's `block_id` and `block_version`, `node_id` unique — so a state can never be given to another block (RISKS R35) |
| `seed` | int ≥ 0, or absent | *(proposed R150 a)* The random seed the export ran the pipeline with: the export option `seed`, else the seed of the run the user viewed, else the `default_seed` setting. Running the same pipeline on the same data with this seed gives the same fit. Absent in packages written before 0.2.1 |
| `applicability` | object or `null` | *(T6.13a)* The applicability domain of the model (below). Optional in the file; `predict` refuses a package without it (`reason: applicability`) |

**What a package holds (T6.13a, `kind: model`, PLS).** The exported node (`model.pls`, and from T6.07a `model.pcr` and `model.mlr`, which share its state layout; DModX in T6.10a) and every node upstream of it. Allowed upstream blocks: one `data.dataset` node, `preprocess.*` blocks and `split.*` blocks. A split block is not stored: the edge from its `train` output is wired to the split's own input, so new data replaces the whole front of the pipeline (`folds` and `test` outputs cannot feed the model). Any other upstream block, a second data source, another model block, a block that scales Y (`target = y`; it needs Y at prediction and moves the Y range into scaled units), or a block that draws random numbers (the package would not repeat its draw) → the export is refused (`422 REQUEST_INVALID`, `body.node_id`). A model with `n_components_mode = search_max` (`n_components` is only the most LVs the search tries) must feed exactly one `validate.cv`: the package stores that node's `model` output, the refit cut to the LV count CV chose, and `applicability.n_components` records it; without one such CV node the export is refused the same way *(bug #227, RISKS R141)*. `states` holds one state per fitted node of the package (the fit on the training rows of the pipeline run); every node's `block_version` is the installed block's version. Prediction refuses a package whose nodes are not exactly the model and its data and preprocess ancestors (`reason: pipeline`), whose upstream nodes scale Y (`target = y`, `reason: pipeline`), whose state arrays are not finite or have `x_std` ≤ 0 (`reason: state`), and data with `NaN` cells (`BLOCK_MISSING_VALUES`) unless every immediate downstream node of `input_node` is `data.impute` or `data.interpolate` (D4 / METHODS.md N1); a NaN or infinite T², Q or prediction counts as outside. At prediction the data source node is replaced by the new dataset and the nodes run in graph order with their stored states; `summary.n_samples` reports the post-preprocessing row count fed to the model. A row choice in `data.select` (`row_sample_ids`, `filter_column`, `filter_values`, `drop_missing_y`) picks the training rows: the manifest keeps it as a record, and a prediction ignores it, so every row of the new data gets a result *(audit F28, 2026-12-24)*.

`applicability` (strict JSON, no NaN):
| Field | Type | Notes |
|---|---|---|
| `model_node` | `NodeId` | The model node (PLS, PCR or MLR); its `predictions` output is the prediction |
| `input_node` | `NodeId` | The data source node the new dataset replaces |
| `n_train` | int ≥ 3 | Rows the PLS was fitted on |
| `n_components` | int ≥ 1 | Latent variables of the PLS state (for `search_max`, the count `validate.cv` chose) |
| `confidence` | float in (0.5, 1) | Confidence of both limits (default 0.95, export option `confidence`) |
| `axis` | `{unit, values}` | Axis of the data source dataset the model was trained on; `unit` ∈ §4.1 axis units, `values` finite, strictly monotonic |
| `signal_unit` | str, non-empty, or absent | *(proposed bug #228)* `signal_unit` (§4.1) of the data source dataset the model was trained on. New data in another unit → `422 MODEL_SIGNAL_UNIT_MISMATCH` (`params.expected`, `found`); convert it first. Absent in packages written before 0.2.0: `predict` refuses them (`MODEL_PACKAGE_INVALID`, `reason: applicability`), export the model again |
| `y_columns`, `y_min`, `y_max` | `str[]`, `float[]`, `float[]` | Training Y range per column, original units, equal lengths |
| `t2_limit` | float > 0 | Hotelling T² limit for new rows in PLS score space: A(n−1)(n+1)/(n(n−A))·F(confidence; A, n−A) (METHODS.md N33 limit of `explore.pca`) |
| `q_limit` | float > 0 or null | Jackson–Mudholkar limit of Q on the residual eigenvalues of the training X (the `explore.pca` rule, N34); null when the model's components span X (MLR: Q is 0 for every row), and then no row is outside Q *(null proposed T6.07a)* |
| `q_limit_approximated` | bool | `true` when Jackson–Mudholkar was undefined and Box's χ² limit was used (N34) |
T² uses the training score variances (`scores` of the PLS state, ddof 1); Q is the squared residual of the scaled, centred X after the scores, `‖x₀ − t Pᵀ‖²`. A sample is *outside T²* / *outside Q* when its value is above the limit. `y_range_warning` is true when any predicted value is below `y_min` or above `y_max`.

Reading refuses (code `MODEL_PACKAGE_INVALID`): not a zip / corrupt / truncated / encrypted or patched entries / other compression → `reason: zip` (`detail`); any other entry name, a repeated entry, a missing `manifest.json`, or a `states/<i>/` with no manifest entry → `reason: entry` (`entry`); more than 10 000 entries, total actual streamed/declared uncompressed size > 2 GiB, `manifest.json` > 16 MiB, or any `states/<i>/state.json` > 16 MiB (R52 closed) → `too_large`; state indexes are ASCII without leading zeros, at most 9 digits; a state `load_state` rejects (pickled or object array, bad `state.json`, missing file, an extra array file, a `.npy` v1.0/v2.0/v3.0 header whose shape needs more bytes than the file holds) → `reason: state` (`index`, `detail`); manifest problems → `json` / `schema` / `version` as §6.1. When a package is *used* to predict, also `reason: pipeline` (the embedded pipeline has error issues, a block is not installed or has another MAJOR version: `detail`), `reason: applicability` (missing, or not consistent with the states: axis length, Y columns, `model_node` or `input_node` not in the pipeline) and `reason: state` (a state lacks an array a block needs, or its arrays do not fit: `index`, `detail`). The embedded pipeline is migrated with the pipeline migrations; its `version` error carries `location: "pipeline"`. Unpacking writes only to a temporary folder, under names that passed the entry check.

### 6.5 Versions and migrations
`vibechem_engine.formats.migrations`: `CURRENT_VERSIONS` (`pipeline`: 3, `project`: 1, `model`: 1) and one function per step, registered with `@migration(kind, from_version)`, that takes the parsed JSON of version n and returns version n + 1 (it must set `format_version`). Pipeline v1 → v2 adds `groups: []`, `frames: []`, and `notes: null` on each node (rejecting v1 documents that already contain those keys). Pipeline v2 → v3 adds `annotations: []` (rejecting v2 documents that already contain `annotations`). Loading runs the chain up to the current version, then validates.
**Upgrade on open** *(Quan 2026-12-24)*: `load_pipeline` then turns a file that was of format 1 or 2, or that holds `validate.cv`, `validate.nested_cv` or `validate.grid_search`, into the Phase 7 forms (`upgrade_to_validation_v3`): one `validate.validation` node with its `tests`, `one_of` groups, frames for visual groups. Nothing is asked. A format 3 file changes only when a validation block converts; one that does not (e.g. no fold block connected) stays as it is. Opening a project writes each upgraded pipeline back after a copy to `<pipeline_id>.vcp.json.bak-<YYYYMMDDTHHMMSSZ>`, with `revision + 1`; a pipeline that cannot be read or written is left alone and does not stop the project from opening. While the project is open its pipelines are read as stored, so the engine holds the nodes the canvas shows. A file newer than the app, or with no path, → `reason: version`. Block versions (`block_version`) are separate: a block's own parameter changes are handled by the block (later step), not by the file format. The converted test keeps the id of the old fold block in `seed_node` (§2.6), so an upgraded pipeline gives the numbers it gave before, also with shuffled folds *(audit F09)*. Two things still differ: rows of one replicate are never split now, which the old fold blocks without groups did; and a random step in the `search_space` of an old grid search has a new node id. A pipeline upgraded before this field existed has no `seed_node`; its backup file still holds the old form.

### 6.6 `.vcz` project archive and cache index
`.vcz` = zip of the project folder. A project over the limits below (100 000 files and folders, 16 GiB) is not exported (`EXPORT_TOO_LARGE`), nor one with a file name that reading refuses (`EXPORT_FILE_NAME_INVALID`). Files the system puts into folders (`Icon\r`, `.DS_Store`, `Thumbs.db`, `desktop.ini`) are left out. The result cache is outside it and never archived; `include_cache` only decides about a `cache/` folder that a version before 2026-12-24 left in the project. Empty folders are not stored.

**Reading** *(audit F11, `vibechem_engine.formats.archive`)*. The archive may be hostile, so everything below is checked before the first file is written, and the sizes again while unpacking. Refused with `PROJECT_FILE_INVALID`:
- `reason: zip` (`detail`): not a zip, corrupt, truncated, encrypted or patched entries, compression other than stored or deflate;
- `reason: entry` (`entry`): no `project.json` at the top; a name that is absolute or has a drive letter, a backslash, NUL or another control character, one of `<>:"|?*`, an empty, `.` or `..` part, a part that ends in a dot or a space, is longer than 255 UTF-16 units (a whole name: 1 024 characters) or is a name Windows reserves (`CON`, `NUL`, `COM1`, …, also with a suffix), on every system; a symbolic link or another special file; two entries with one name, also when they differ only in case or Unicode form; a file where another entry needs a folder;
- `reason: too_large` (`limit`): more than 100 000 files and folders, more than 16 GiB unpacked (declared or real), or a `project.json` over 16 MiB;
- `reason: json` / `schema` / `version`: `project.json` breaks §6.2 (§6.1).

Files are only ever created in the new folder, never replaced, and `project.json` is written last, so a folder left by a stopped engine is not taken for a project. The sub-folders of a new project (§2.4) are created when the archive has none.

**Cache folder (T2.06, `vibechem_engine.cache`; `vibechem_engine.project.cache_dir`).** One folder per project, outside the project folder *(Quan 2026-12-24)*: `%LOCALAPPDATA%\VibeChem\cache\<project_id>` on Windows, `~/Library/Caches/VibeChem/<project_id>` on macOS, `${XDG_CACHE_HOME:-~/.cache}/vibechem/<project_id>` on Linux; `<VIBECHEM_CACHE_DIR>/<project_id>` when that environment variable is set (tests, CI). `cache_cap_bytes` caps each project's folder. Key: `result_key` = `res_` + SHA-256 of the canonical JSON (sorted keys, `","`/`":"` separators, ASCII, no NaN) of `{key_version: 2, kind, block_id, block_version, params, inputs: [[port_id, input result key, rule], …] (sorted by port, edge order kept within a port), seed, fold, part, output, versions}`, one key per task output; `versions` = `{"vibechem-core", "vibechem-engine", "vibechem-native"}` installed package versions (`null` when native is not installed), so an upgrade never serves the old build's results *(T5.00, R105 d; `key_version` 1 entries miss once)*. Task and node ids are not hashed.
```
<cache>/entries/<64 hex>/state.json       one State, layout of save_state (§6.4)
<cache>/entries/<64 hex>/arrays/<j>.npy
<cache>/entries/<64 hex>/entry.json       {"entry_version": 1, "key": "res_…", "size_bytes": int, "files": {"state.json": "<sha256>", "arrays/0.npy": "<sha256>", …}}
<cache>/tmp/                              staging; an entry is written here and renamed into entries/
```
There is no global index file: the index is the set of `entry.json` files, read when the cache is opened (`tmp/` is emptied then). `size_bytes` = the data files (not `entry.json`); recency (LRU) = the `entry.json` modification time, set on every put and hit. After a put, least recently used entries are deleted until the total is ≤ `cache_cap_bytes` (§2.2 settings), never the entry just written; the freed bytes are the `cache.evicted` event's `freed_bytes`. An entry whose `entry.json` is invalid, whose folder name differs from its key, or whose file fails its checksum or `load_state` is deleted and counts as a miss (recompute, ARCHITECTURE §3.6).

### 6.7 Template file `templates/<template_id>.vct.json` *(proposed T6.15)*
Format **1**; also the shape of the built-in templates in the engine package (`vibechem_engine.templates`).
| Field | Type | Notes |
|---|---|---|
| `format_version` | `1` | |
| `template_id` | `tpl_` + `[0-9A-Za-z_]+` | built-ins: `tpl_general_pls`, `tpl_nir_pls`, `tpl_explore_pca`, `tpl_classification_plsda` |
| `title_key` | str or null | i18n key of a built-in's title |
| `name` | str, non-empty or null | user template name |
| `description_key` | str or null | i18n key of a built-in's description |
| `task` | `regression \| classification \| exploration` or null | |
| `nodes` | node[] | exactly as §6.3 |
| `edges` | edge[] | exactly as §6.3 |
| `groups` | group[] | default `[]`; exactly as §6.3 |
| `frames` | frame[] | default `[]`; exactly as §6.3 |
Exactly one of `title_key` and `name` is set (built-ins use `title_key`, user templates `name`). The node, edge, group and frame objects and their cross-checks are those of §6.3: unique ids, every edge, group and frame names existing nodes (RISKS R50), no node in more than one group, promoted params inside their group. Invalid → `TEMPLATE_FILE_INVALID`.

## 7. Error codes catalogue
Each code is defined in exactly one module (listed), so searching for a code finds its origin (QA.md §5). This table is the single registry of codes, errors and warnings alike (ARCHITECTURE.md ADR-010). Rows marked *warning* use the translation key `warnings.<area>.<name>` instead of `errors.<area>.<name>`; a block warning (*warning (node)*) is raised as `VibeChemWarning` and does not stop the node.
| Code | HTTP / where | Defined in | Meaning |
|---|---|---|---|
| `AUTH_TOKEN_INVALID` | 401 | `engine/api` | Missing or wrong session token |
| `ORIGIN_FORBIDDEN` | 403 | `engine/api` | Request not from the app |
| `REQUEST_INVALID` | 422 / 400 / 404 / 405 | `engine/api` | The request breaks the route's schema: `params.errors` = list of `{location, detail}` (`location` dotted, e.g. `body.cores_to_use`); `400` when the body is not JSON. Also unknown paths (`404`) and methods (`405`), with `params.detail` *(proposed T4.01a)* |
| `ENGINE_INTERNAL_ERROR` | 500 | `engine/api` | Uncaught engine error (a bug); logged with its traceback and the body's `trace_id` *(proposed T4.01a)* |
| `BLOCK_NOT_FOUND` | 404 | `engine/api` | `GET /blocks/{block_id}` for an unknown block (`params.block_id`) *(proposed T4.01a)* |
| `PROJECT_NOT_FOUND` | 404 | `engine/project` | `project_id` is not the open project (`params.project_id`) *(proposed T4.01a)* |
| `PROJECT_PATH_NOT_FOUND` | 422 | `engine/project` | Open on a folder without `project.json` (`params.path` = that folder), or create into a folder that does not exist (`params.path` = the missing folder; only the project folder itself is made) *(proposed T4.01a)* |
| `LINKED_FILES_SKIPPED` | warning (export preflight) | `engine/api` | A `.vcz` export left out symlinks or junctions; the paths are in `preflight.warning_details` (§2.9) *(R144 d)* |
| `PROJECT_PATH_NOT_EMPTY` | 409 | `engine/project` | Create into a non-empty folder |
| `PROJECT_PATH_NOT_WRITABLE` | 422 | `engine/project` | No write permission |
| `PROJECT_ALREADY_OPEN` | 409 | `engine/project` | Another project is open |
| `IMPORT_FORMAT_UNKNOWN` | 422 | `core/io` | File type not recognised (`params.format`: the extension or `format_hint`) |
| `IMPORT_FILE_INVALID` | 422 / warning | `core/io` | The file cannot be read as a table: `params.reason` ∈ `encoding` (not UTF-8), `empty` (also: a spectrum with fewer than 2 points), `no_spectra` (headerless file with one column), `row_length` (+ `row`, `expected`, `found`), `duplicate_column` (+ `column`; also a clash between merged files), `no_id_match` (+ `leading_zero_matches`: a file joined by sample ID shares no ID with the files before it; the number of samples that `normalize_numeric_ids: true` would match, 0 if none) *(Stage 5)*, `corrupt` (unreadable Excel, JCAMP-DX, SPC, SPA, PerkinElmer, WDF or OPUS file, e.g. truncated, or a point count that disagrees with the header) *(proposed T1.05; vendor formats T1.06b)*; `unsupported` (+ `feature` ∈ `compound`, `peak_table` for JCAMP-DX, `spc_version` + `version` for SPC; `wdf_map` for WDF maps, `opus_block` + `block` and `opus_series` for OPUS *(proposed T1.06b)*), `axis` (axis values not finite and strictly monotonic) *(proposed T1.06)* |
| `IMPORT_DUPLICATE_SAMPLE_IDS` | warning | `core/io` | Repeated sample IDs (`params.count`: number of IDs that occur more than once) |
| `IMPORT_NON_NUMERIC_VALUES` | warning | `core/io` | Spectral cells that are empty or not finite numbers, read as NaN (`params.count`, `params.column`: the first such column) *(proposed T1.05)* |
| `IMPORT_AXIS_MISMATCH` | warning | `core/io` | Spectra on different axes were put on the union axis, missing points NaN; the import result has `needs_interpolation: true` (`params.axes`: number of distinct axes) *(proposed T1.06)* |
| `DATASET_IN_USE` | 409 | `engine/project` | Dataset referenced by a pipeline (`params.dataset_id`, `params.pipeline_ids` *(params proposed T4.01b)*) |
| `PIPELINE_REVISION_CONFLICT` | 409 | `engine/api` | Stale `If-Match` revision |
| `PIPELINE_PORT_TYPE_MISMATCH` | 422 | `engine/graph` | Incompatible edge |
| `PIPELINE_REQUIRED_INPUT_MISSING` | 422 | `engine/graph` | Unconnected required port |
| `PIPELINE_CYCLE` | 422 | `engine/graph` | Graph has a cycle |
| `PIPELINE_INPUT_MULTIPLE_EDGES` | 422 | `engine/graph` | Second edge into an input with `multiple: false` (§4.4) |
| `PIPELINE_GROUP_MEMBER_INVALID` | 422 (validate issue) | `engine/graph` | A node cannot be a member of an executable group (`params.group_id`, `kind`, `block_id`, `reason`: e.g. a model in `best_of`/`all_of`, a non-step, a row-changing block, or mixed targets/classes) *(Stage 7, ADR-013)* |
| `PIPELINE_GROUP_TOO_DEEP` | 422 (validate issue) | `engine/graph` | Executable groups nest deeper than two levels (`params.group_id`, `kind`, `limit` = 2) *(Stage 7, ADR-013)* |
| `PIPELINE_GROUP_TOO_SMALL` | 422 (validate issue) | `engine/graph` | An executable group has fewer members than its kind allows (`params.group_id`, `kind`, `n_members`, `minimum`) *(Stage 7, ADR-013)* |
| `PIPELINE_GROUP_TIES_INVALID` | 422 (validate issue) | `engine/graph` | An ordering tie in a `best_of` group cannot be satisfied (`params.group_id`, `kind`, `tie`) *(Stage 7, ADR-013)* |
| `PIPELINE_GROUP_UNRESOLVED` | 422 (validate issue) | `engine/graph` | An open executable group or side input has no chosen member yet (`params.group_id`) *(Stage 7, ADR-013)* |
| `PIPELINE_VALIDATION_REQUIRED` | 422 (validate issue) | `engine/graph` | An executable group or `try` values need a downstream `validate.validation` node to choose and score them (`params.reason`: `no_validation` or `rows_change`; optional `group_id`) *(Stage 7, ADR-013)* |
| `PIPELINE_TOO_MANY_COMBINATIONS` | 422 (validate issue) | `engine/graph` | Executable group and `try` combinations exceed the limit of 1000 (`params.n_combinations`, `limit`, `n_one_after_another`, `tie`, `n_tied`) *(Stage 7, ADR-013)* |
| `PIPELINE_BLOCK_UNKNOWN` | 422 (validate issue) | `engine/graph` | A node's `block_id` is not installed (`params.block_id`; e.g. a file from a newer version or a removed plug-in) *(proposed T4.01b, R50)* |
| `PIPELINE_PORT_UNKNOWN` | 422 (validate issue) | `engine/graph` | An edge names a port its block does not have (`port_id` = the edge's port, `params.direction` ∈ `input`, `output`, `params.edge_id`) *(proposed T4.01b, R50)* |
| `PIPELINE_CONVERSION_UNSUPPORTED` | 422 (validate issue) | `engine/pipeline` | An edge needs an implicit §4.4 conversion the engine does not execute yet (`params.from_type`, `to_type`, `rule`; on the receiving node and port) *(proposed T4.01b, R71 b)* |
| `PIPELINE_BLOCK_VERSION_MISMATCH` | 422 (validate issue) | `engine/pipeline` | A node's `block_version` has another MAJOR version than the installed block (`params.block_id`, `found`, `installed`): parameters or results may differ, so it cannot run *(proposed T4.01b, R71 c)* |
| `PIPELINE_BLOCK_VERSION_CHANGED` | warning (validate issue) | `engine/pipeline` | Same MAJOR, other MINOR or PATCH, and a version in between changed what the block calculates (`results_version` of the block class); runs with the installed block. `POST …/validate` gives one issue for the whole pipeline: `node_id` null, `params.node_ids` the blocks concerned *(Quan 2026-12-25)*; a prediction gives one warning per block type (`params.block_id`, `found`, `installed`) *(R71 c)* |
| `PIPELINE_NOT_FOUND` | 404 | `engine/api` | No pipeline with this id in the open project (`params.pipeline_id`) *(proposed T4.01b)* |
| `TEMPLATE_NOT_FOUND` | 404 | `engine/api` | No built-in or user template with this id (`params.template_id`) *(proposed T6.15)* |
| `IMPORT_NOT_FOUND` | 404 | `engine/api` | Commit of an `import_id` that was never inspected, was already committed, was evicted after inactivity/source-cap (4 sources / 30 min TTL), or belongs to a closed project (`params.import_id`) *(proposed T4.01b)* |
| `DATASET_NOT_FOUND` | 404 | `engine/project` | No dataset with this id in the open project (`params.dataset_id`) *(proposed T4.01b)* |
| `DATASET_DAMAGED` | 422 | `engine/project` | The files of a stored dataset (§6.2) are missing, cannot be parsed or do not fit together: `params.dataset_id`, `params.name` (its name, or its id when the name cannot be read), `params.detail` (English) *(audit 2, 2026-12-25)* |
| `DATASET_VALUES_NOT_FINITE` | 422 | `engine/project` | Commit refused: a spectral `X` cell or a `y` cell is `±inf` (`params.role` ∈ `X`, `y`; `params.count` cells; `params.column` the first such column) — fix the file or leave the column out (RISKS R74; empty cells are allowed in `X` since D4, 2026-12-14, and in `y` since 2026-12-25) |
| `DATA_MISSING_VALUES_REMOVED` | warning (node) | `engine/runners` | Engine run-entry N1 guard (METHODS.md N1, D4 2026-12-14): rows with `NaN` in `X` were removed once at pipeline entry because an immediate downstream block is neither `data.impute` nor `data.interpolate` (`params.count`, `params.sample_ids`) |
| `PIPELINE_FOLDS_SOURCE_MISMATCH` | 422 | `engine/compiler` | Folds and the re-fitted subgraph come from different datasets (§4.6) |
| `PIPELINE_LEAKAGE` | 422 | `engine/compiler` | Fit step would see validation/test data |
| `PIPELINE_TEST_BRANCH_MISMATCH` | 422 (node error) | `engine/runners` | `validate.test_set`: the test spectra's branch is not the start of the model's training chain, so the remaining preprocessing cannot be replayed (§4.6; `params.port_id`, `expected` and `found`: the block ids of the training chain and of the test branch, `" > "`-joined, or `"none"`) *(proposed bug #227, RISKS R142)* |
| `PIPELINE_RUNNING` | 409 | `engine/api` | Change blocked during run |
| `RUN_ALREADY_ACTIVE` | 409 | `engine/scheduler` | Run already active on this pipeline/project |
| `RUN_NOT_FOUND` | 404 | `engine/api` | No run with this id in the open project during this engine session (`params.run_id`) *(proposed T4.02b)* |
| `RUN_PIPELINE_INVALID` | 422 | `engine/api` | Run refused: the pipeline (cut to the targets) has validate errors; body `issues` as `POST …/validate` (`params.pipeline_id`) *(proposed T4.02b)* |
| `RUN_OUT_OF_MEMORY` | node error | `engine/scheduler` | A task ran out of memory again after the concurrency was halved and it was retried alone; the message advises fewer cores, a higher memory budget or smaller data *(proposed T2.09)* |
| `RESULT_NOT_FOUND` | 404 | `engine/api` | No readable result with this key from a run of this engine session, and no dataset of the project with it (`params.result_key`) *(proposed T4.02c)* |
| `RESULT_TOO_LARGE_USE_EXPORT` | 413 | `engine/api` | Use export for very large data |
| `EXPORT_FORMAT_UNAVAILABLE` | 422 | `engine/api` | Format needs the desktop app (e.g. PDF) |
| `EXPORT_FILE_NAME_INVALID` | 422 (export `failed`) | `engine/api` | A file of the project has a name that opening a `.vcz` refuses (§6.6 `entry`), e.g. `a?.html` or two names that differ only in case: `params.file`, relative to the project folder *(audit 2, 2026-12-25)* |
| `EXPORT_TOO_LARGE` | 422 (export `failed`) | `engine/api` | The project is over a limit of opening a `.vcz` (§6.6), so the file could never be opened: `params.entries` files and folders (at most `params.max_entries`), `params.gigabytes` unpacked (at most `params.max_gigabytes`, GiB). Copy the project folder instead *(audit 2, 2026-12-25)* |
| `MODEL_PACKAGE_INVALID` | 422 | `engine/formats` | Bad or unsafe model file (`params.reason`, §6.4; `pipeline`, `applicability` and `state` also when predicting, T6.13a) |
| `PIPELINE_FILE_INVALID` | 422 | `engine/formats` | A pipeline file breaks §6.3 (`params.reason`, §6.1) *(proposed T2.03)* |
| `TEMPLATE_FILE_INVALID` | 422 | `engine/formats` | A template file breaks §6.7 (`params.reason`, §6.1) *(proposed T6.15)* |
| `PROJECT_FILE_INVALID` | 422 | `engine/formats` | `project.json` breaks §6.2 (`params.reason`, §6.1) *(proposed T2.03)*, or a `.vcz` archive is refused (also `params.reason` `zip`, `entry` and `too_large`, §6.6) *(audit F11)* |
| `MODEL_AXIS_MISMATCH` | 422 | `engine/formats` | New data's axis doesn't match the model |
| `MODEL_SIGNAL_UNIT_MISMATCH` | 422 / warning (node) | `engine/formats` | New data's `signal_unit` is not the one the model was trained on (`params.expected`, `found`; §6.4 `applicability.signal_unit`) *(proposed bug #228)* |
| `VALIDATION_GROUPS_IGNORED` | warning | `core/blocks/validate`, `core/blocks/split` | Spectra of one sample group are on both sides (`params.n_groups`); raised by `validate.cv` when its `Folds` have `groups_respected = false` *(T2.10a)*, and by the hold-out split blocks when a group really is in both train and test: not for `group_aware = false` with one spectrum per group *(R25, 2026-12-25)* |
| `VALIDATION_REPLICATES_MISMATCH` | warning (node) | `core/blocks/validate` | `validate.compare`: the wired results do not name the same replicate for every common sample (only some name one, or the names differ), so each of the `params.n_samples` samples counts on its own and the p-values can be too small (`params.port_id`; METHODS.md#model-comparison) *(audit R143, 2026-12-25)* |
| `VALIDATION_CLASS_MISSING_IN_FOLD` | warning | `core/blocks/validate` | PLS-DA CV: a class of the model is absent from a fold's training rows, so that fold predicts 0 for it (`params.class`, `params.fold`, `params.repeat`; METHODS.md N29) *(proposed T2.10b, for Quan)* |
| `VALIDATION_Y_SCALES_DIFFER` | warning | `core/blocks/validate` | Unscaled PLS2 CV (fitted Y scale 1 for every column: `scale` = false and no `y_transform`, or one that only centres): largest / smallest Y column variance `params.ratio` > `params.threshold` (parameter `y_variance_ratio`, default 10, a heuristic), so the largest column dominates the summed PRESS that picks the LV count (METHODS.md N28) *(proposed T2.10b, for Quan)* |
| `VALIDATION_SEARCH_PARALLEL_ONLY` | warning | `core/blocks/validate` | Grid search above the serial limit: N·M = `params.n_iterations` > 1000, run only because `params.workers` (> 1) workers share it; on the search node; the engine runner checks it before any branch is built and adds it to the search node's warnings (METHODS.md N31) *(proposed T2.10c, Quan 2026-11-28 option A)* |
| `VALIDATION_FOLDS_INVALID` | node error | `core/blocks/validate` | CV `Folds` are not a partition: a row is predicted twice (`params.reason` = `duplicate_prediction`) or never (`missing_prediction`) in repeat `params.repeat` (METHODS.md N23) *(proposed T2.10a)* |
| `BLOCK_CONSTANT_SPECTRA` | node error / warning (node) | `core/blocks/preprocess` | A spectrum has zero variance (e.g. SNV cannot scale it): `params.rows` (row positions), or `params.reference` (`mean`/`input`) when the MSC reference is constant *(params proposed T1.07)* |
| `BLOCK_MSC_SLOPE_INVALID` | node error | `core/blocks/preprocess` | MSC/EMSC: a spectrum's fitted slope on the reference is ≤ 0 (anti-correlated or constant spectrum); `params.rows` *(proposed T1.07)* |
| `BLOCK_AXIS_NOT_UNIFORM` | warning (node) | `core/blocks/preprocess` | Savitzky–Golay: the axis steps deviate by more than 1 % from the mean step, so derivatives are taken per point (`params.max_deviation`: largest relative deviation, e.g. `0.46`) *(proposed T1.08)* |
| `BLOCK_DIVISOR_INVALID` | node error | `core/blocks/preprocess` | Normalisation: the number a spectrum would be divided by is 0, not finite, or not positive where it must be: a spectrum's area (≤ 0), the value of the attribute column (≤ 0), or a point of the reference spectrum (0 or not finite); `params.rows` (row positions) for the first two, `params.points` (axis positions) for the reference *(proposed T6.01b)* |
| `BLOCK_CONSTANT_COLUMNS` | warning (node) | `core/blocks/preprocess` | Autoscaling/Pareto/range scaling: training columns with zero variance are centred and left unscaled (scale 1) (`params.columns`: column positions in X, or in y with `target = y`) *(proposed T1.09)* |
| `BLOCK_VALUES_NOT_POSITIVE` | node error | `core/blocks/preprocess` | Signal conversion: a spectrum has a value ≤ 0 where the formula takes a logarithm or divides by it (transmittance → absorbance, log(1/R), Kubelka–Munk), so the result would be infinite or undefined; `params.rows` (row positions) (METHODS.md#convert) *(proposed T6.01a)* |
| `BLOCK_MISSING_VALUES` | node error | `core/block` | Guard error (METHODS.md N1, N14): a block received `NaN` in `X` (or in a used `y`; for `X` the block contract checks it for every `preprocess`, `explore`, `model`, `select` and `split` block), all rows had `NaN` at N1 entry, `data.impute` (`action = error`, non-constant all-NaN training column, or `remove_columns` kept column still containing `NaN` at apply time), or `predict()` received `NaN` without an immediate `data.impute`/`data.interpolate` block; `params.port_id`. The code does not tell `X` from `y`, so its text names the fix for both: remove the rows, and for a missing `y` the option `drop_missing_y` of `data.select` *(audit F23)* |
| `BLOCK_CONSTANT_RESPONSE` | node error | `core/blocks/split` | SPXY: every response value is equal (with `group_aware`: every group-mean value, BUG #58), so the y term of the joint distance is undefined (METHODS.md N13; no fall-back to Kennard–Stone); `params.port_id` *(proposed T1.10)*. PLS (`model.pls`): every training y column is constant *(proposed T1.12a)* |
| `BLOCK_PLS_COMPONENTS_CAPPED` | warning (node) | `core/blocks/model` | PLS with `n_components_mode = search_max`: the searched maximum LV count is above n_min = min(n_train − 1, p) and was capped (`params.from`, `params.to`) (Quan 2026-11-26) *(proposed T1.12a)* |
| `BLOCK_PLS_EQUIVALENT_MLR` | warning (node) | `core/blocks/model` | PLS fitted with n_min = min(n_train − 1, p) components: equivalent to multiple linear regression (least squares, no latent-variable regularisation; with p ≥ n the training rows are fitted exactly) (`params.n_components`) (Quan 2026-11-26) *(proposed T1.12a)* |
| `BLOCK_SPLIT_STRATUM_TOO_SMALL` | warning (node) | `core/blocks/split` | Stratified random split: strata with fewer than 2 sampling units are put in training (`params.strata`: stratum labels — class names, or y-bin numbers from 0) *(proposed T1.10)* |
| `BLOCK_PLS_PRECISION_LOST` | warning (node) | `core/blocks/model` | PLS with `algorithm = simpls`: the scores of the first `params.n_components` components deviate from orthonormal by more than 1e-6 (`params.max_deviation`: largest deviation), so the components from that LV count on are dropped (set to 0; predictions for more LVs equal those for one LV fewer); NIPALS keeps them (METHODS.md#simpls) (decided, Quan 2026-11-26) |
| `BLOCK_PCA_COMPONENTS_CAPPED` | warning (node) | `core/blocks/explore` | PCA: `n_components` is above n_max = min(n_train − 2, p − 1) and was capped (`params.from`, `params.to`) (METHODS.md N33) *(proposed T6.04a)* |
| `BLOCK_PCA_Q_LIMIT_APPROXIMATED` | warning (node) | `core/blocks/explore` | PCA: the Jackson–Mudholkar Q limit is undefined (h₀ ≤ 0, `params.h0`), so the limit is Box's g·χ² approximation (METHODS.md N34) *(proposed T6.04a)* |
| `BLOCK_PCR_COMPONENTS_CAPPED` | warning (node) | `core/blocks/model` | PCR with `n_components_mode = search_max`: `n_components` is above n_min = min(n_train − 1, p, rank of the centred X) and was capped (`params.from`, `params.to`) (METHODS.md#pcr, N35) *(proposed T6.07a)* |
| `BLOCK_MLR_UNDERDETERMINED` | node error | `core/blocks/model` | MLR: the centred training X has rank below its number of variables (more variables than training rows minus one, or collinear columns), so least squares has no unique solution (`params.n_train`, `params.n_variables`, `params.rank`); select variables first (METHODS.md#mlr, N35) *(proposed T6.07a)* |
| `BLOCK_SOLVER_NOT_CONVERGED` | warning (node) | `core/blocks/model` | Lasso, Elastic Net or NIPALS PLS: the iterative solver reached `params.max_iter` before meeting its tolerance; the last coefficients are used (METHODS.md#lasso, N36, RISKS R31/R49) *(proposed T6.07b)* |
| `BLOCK_CLASS_TOO_SMALL` | node error | `core/blocks/model` | Classifier (`model.lda`, `model.qda`, `model.pca_lda`, `model.knn`, `model.simca` *(T6.08b: ≥ 3 rows per class)*): training data cannot support the model (`params.reason` ∈ `too_few_classes`, `class_too_small`, `singular_covariance`, `too_few_samples`, plus `minimum`, `found`, `class_name`) (METHODS.md#classifiers) *(proposed T6.08a)* |
| `BLOCK_PCA_LDA_COMPONENTS_CAPPED` | warning (node) | `core/blocks/model` | PCA-LDA with `n_components_mode = search_max`: `n_components` is above n_min = min(n_train − 1, p, rank of the centred X) and was capped (`params.from`, `params.to`) (METHODS.md#classifiers) *(proposed T6.08a)* |
| `BLOCK_SIMCA_COMPONENTS_CAPPED` | warning (node) | `core/blocks/model` | SIMCA: `n_components` is above a class's n_max = min(n_class − 2, p − 1) and that class model was fitted with n_max components (`params.class_name`, `params.from`, `params.to`) (METHODS.md#simca) *(proposed T6.08b)* |
| `BLOCK_SIMCA_REJECTS_OWN` | warning (node) | `core/blocks/model` | SIMCA: a class of up to 100 training rows rejects far more of its own left-out rows than `alpha` promises (METHODS.md#simca, self-check): `params.class_name`, `params.n` rows, `params.percent` rejected, `params.expected` = 100 · `alpha` *(Quan 2026-12-25)* |
| `BLOCK_SELECTION_EMPTY` | node error / warning (node) | `core/blocks/select` | Variable selection (`select.vip`, `select.selectivity_ratio`, `select.jackknife`): no variable passed the selection criterion (score/threshold or the absolute t test, or the first iterative jackknife test found nothing significant), so the `spectra` output would have no columns (`params.port_id`, `params.method` ∈ `vip`, `selectivity_ratio`, `jackknife`, `spa` (no usable chain); METHODS.md#vip-selection) *(proposed T6.06a)*. Also emitted as a **warning** by `validate.permutation` (`params.count`, `params.n_permutations`) when shuffled-Y rounds trigger empty selection (`R135`, Phase 7 DC-01) |
| `BLOCK_SELECTION_INSIGNIFICANT_KEPT` | warning (node) | `core/blocks/select` | Iterative jackknife (`iterative = true`): `params.count` of the kept variables have |t| ≤ `t_threshold`, because removing them did not improve RMSECV or nothing was significant in a later iteration (METHODS.md#jackknife) *(proposed T6.06a)* |
| `BLOCK_STATS_INSUFFICIENT_SAMPLES` | node error | `core/blocks/stats` | Statistical test (`stats.*`) cannot be computed without producing a silent NaN: `params.test` and `params.reason` ∈ `too_few_samples`, `too_few_groups`, `wrong_group_count`, `empty_cell`, `zero_df`, `zero_variance`, `unequal_pair_lengths` (plus context such as `minimum`, `found`, `group`, `factor`) (METHODS.md §12) *(proposed T6.09a)* |
| `METRIC_UNDEFINED` | warning | `core/metrics` | A metric cannot be computed for the set and is NaN (METHODS.md §8): `params.metric` (result name, e.g. `secv`, or `sensitivity`/`specificity`/`auc` with `params.class`), `params.reason` ∈ `n_lt_2`, `constant_y`, `constant_prediction` (slope/intercept), `zero_rmse` (RPD/RPIQ of a perfect fit), `class_absent`, `only_class` |
| `METRIC_FEW_SAMPLES` | warning | `core/metrics` | CV or test set smaller than ISO 12099:2010 asks for: `params.metric` (`secv`/`sep` with `params.minimum` 20, `bias_cv`/`bias_p` with 10), `params.n`; also raised by `validate.iso12099` (`sep`, `bias`), where `params.n` counts replicates when they are averaged |
| `METRIC_CLASSES_SEVERELY_UNBALANCED` | warning | `core/metrics` | The true classes of a classification set are severely unbalanced: class ratio (largest / smallest class count, metric `class_ratio_*`) `params.ratio` > `params.threshold` (parameter `severe_imbalance_ratio`, default 20); `params.set` ∈ `c`, `cv`, `p`. Macro and weighted means are always reported, the warning only flags the ratio (METHODS.md N22, N27) *(proposed T2.10a, for Quan; raised from T2.10b)* |
| `BLOCK_INPUT_REQUIREMENT_MISSING` | 422 (validate issue) / node error / warning (node) | `core/block` | Input lacks content the port `requires` (Y, classes, groups, spatial, predictions, `predictive_model`) (§4.3); also raised as a pre-run validate issue by `engine/graph` (`Pipeline.validate()`, `T8`/`F-06`), as a pre-run validate **warning** on `model.pls` (`requirement` = `validated_n_components`) when `n_components_mode = search_max` has no downstream validation node (`DC-18`), and as a **warning** by `validate.test_set` (`requirement` = `validated_n_components`) when an unvalidated `search_max` model feeds a test set (`T5`). Scaling blocks with `target = y` raise it when y is absent or columns differ (`params.port_id`, `params.requirement` = `y`, `params.expected`) *(proposed T1.09)*; `model.pls` raises it on `y_transform` (`requirement` ∈ `y_scaling_transform`, `y_scaled_by_transform`) (`B19`); grouped CV/split blocks raise `requirement` = `groups` when group labels are empty; plot blocks (`blocks.plot.*`) use `requirement` ∈ `single_input` (more than one of the spectra/table/results/model inputs connected), `data` (none connected, an empty input or result table, or no figure into `plot.combine`), `predictions` (Results without predictions), `spectral_model` (a model input without `axis` plus `loadings`/`coefficients`) and `spatial` (spectral map without positions) |
| `BLOCK_INPUT_ROWS_MISMATCH` | node error | `core/block` | `rows_match` inputs share too few sample IDs (§4.5) |
| `BLOCK_INPUT_AXIS_MISMATCH` | node error | `core/block` | Input axis differs from the matched port or the fitted state's axis (§4.5) |
| `BLOCK_PARAM_INVALID` | 422 (validate issue) / node error | `core/block` | A parameter value breaks its schema: unknown key, type, bounds, odd, choices or constraint (`params.reason`, §5.3) *(proposed T1.03)* |

## 8. Proposals — revise 261206 *(proposed revise 261206; each lands with its step)*
Source: `revise_261206` plan, approved by Quan 2026-12-06 (Q1, Q2). Each item is built and frozen by the step named; until then it is a proposal and no code may use it.

### 8.1 Block metadata `search_key` (T4.06e) — *landed in §2.3 (T4.06e)*
- New field on each block in `GET /blocks` (§2.3): `search_key` — an i18n key. Its value per language is a comma-separated list of aliases and keywords, e.g. EN `SG, Savitzky-Golay, smoothing, derivative`. The library search matches title + aliases (fuzzy).

### 8.2 Block cost and estimates (T4.02d) — *landed in §2.3, §2.6 (T4.02d)*
- New block metadata field `cost`: `"light" | "heavy"`. Heavy = fits a model, or loops over folds, searches, permutations or bootstrap. Light = the rest.
- `POST …/validate` (§2.6) returns per node `est_s`: estimated seconds from the data shape and the block's cost model; `null` when unknown. A light block with `est_s` > 2 counts as heavy for auto-run. *(Auto-run uses §9.3; `est_s` stays in the response for the canvas run estimate.)*

### 8.3 Auto-run lane (T4.02d) — *landed in §2.7, ADR-011 (T4.02d)*
- Run request (§2.7) keeps `mode`: `"incremental" | "full"` (cache policy) and gains `lane`: `"manual" | "auto"` (default `"manual"`, Quan Option A 2026-12-08).
- `auto` computes only stale/uncomputed nodes that are light or pinned (§8.4), on full data. A new edit cancels the running auto run and starts another (client debounce 250 ms). Auto runs never return `RUN_ALREADY_ACTIVE`: they are replaced.
- A manual run cancels a running auto run and starts. Manual runs stay one at a time per project.
- Results and cache keys (§6.6) are the same whichever lane computed them.
- ADR-011 (two run lanes) recorded in ARCHITECTURE.md §7.

### 8.4 Per-node auto-run pin (T4.02d) — *landed in §6.3 (T4.02d)*
- Optional node field `auto_run`: `true | false | null` (null = follow `cost`), accepted on v1 `Node` (default `null`).

### 8.5 Pipeline format v2: groups, frames, notes (T4.13a) — *landed in §6.3, §6.5, ADR-012 (T4.13a)*
- `groups[]`: `group_id` (`grp_…`), `label`, `node_ids`, `promoted_params[]` (each `{node_id, param}`), `collapsed`.
- `frames[]`: `frame_id` (`frm_…`), `label`, `node_ids`, `color` = a class token or `null`, `notes`.
- `notes` on nodes and frames: plain text, ≤ 2,000 characters.
- The engine flattens groups before compiling, so cache keys and results are identical to the flat pipeline. Validation reports issues inside a group at the inner node.
- v1 files load unchanged and are saved as v2 only after an edit (§6.5 migration framework).
- Replaces §4.7 point 2's "no container nodes" for the *canvas* only (validation semantics via `refit_per_fold` are unchanged). Recorded as ADR-012 in ARCHITECTURE.md §7.

### 8.6 WebSocket event `system.usage` (T4.09c)
- Sent about every 1 s while a run, import or export is active and every 3 s when idle while a client is connected (§3): `cpu_percent`, `cores_used`, `cores_total`, `ram_used_bytes`, `ram_total_bytes`, `gpus[]` (`name`, `util_percent`, `mem_used_bytes`, `mem_total_bytes`). Whole-machine numbers (psutil). GPUs from `nvidia-ml-py` (NVIDIA only, optional import); otherwise `gpus: []`.

### 8.7 Learn content
- Learn text lives in the renderer (`app/renderer/src/learn/`, i18n namespace `learn`), not in the API: no new route. References come from the block's `references` (F-75) only.

## 9. Phase 7 overhaul contracts *(accepted 2026-12-22, `plan_phase7.md` §14.2)*
Each contract below lands in its named Phase 7 stage and supersedes the matching earlier section where noted.

### 9.1 Persistent settings (`userData/settings.json`, Stage 2.3 / R79)
- Stored atomically by Electron main (`app/main/settings.ts`), schema-versioned (`schema_version: 1`, `profiles[name]`, default profile `"default"`, optional top-level `lowMemoryMode` boolean that calls `app.disableHardwareAcceleration()` on next launch), and replayed to `PUT /settings` on every engine start/restart (`cores_to_use`, `memory_budget_fraction`, `cache_cap_bytes`, `default_seed`).
- Default cores (§2.2 / A10): `clamp(physical_cores // 3, 1, 8)`, capped further when machine/free RAM is low.

### 9.2 Import roles, multi-sheet Excel, and multi-output Data nodes (Stages 1.4, 2.2, 5.1)
- Table roles as the import window names them (Quan, 2026-12-30): `Feature` (`spectral_columns`, `ranges`), `Target` (`y`), `Factor`, `Sample ID` (`sample_id`), `Replicate` (`group_id`), `Metadata` (`info`), `Skip`. Among the `Factor` columns, the class (`class_label`) is the column the reader suggested as `class_label`, else a column named `class` / `label` / `target_class` / `variety` / `origin`, else the first in file order; the others are sent as `factors`, and no column is sent twice. A text column named `Replicate` / `rep` / `replicate_id` is suggested as `group_id` (Replicate), not as a Factor. Blocks that take a metadata column to group by (`group_column`, `split.by_column`, folds from a column) also find the class column by its own name (`SpectralDataset.label_columns`). The data type a user sets in the window decides which roles a column can have; the user's overridden types are sent as `column_types` (§2.5) and stored on the dataset.
- `IMPORT_FILE_INVALID` adds reasons `axis` (`column` or `row`, shuffled/headerless axes; also emitted as a warning for two-run axes), `no_spectra` (`column`, `count`), and `duplicate_column` (metadata merge clash); `read_table` exposes `sheet` and `sheets`.
- Overlapping spectral ranges become multiple named outputs on one `data.dataset` node sharing `source_id`, `row_index`, targets, and groups so leakage rules still hold. Import executes as a cancellable background job outside the global engine lock (ADR-015).

### 9.3 Fixed computation limits replacing `est_s` (Stage 2.5 / ADR-014)
- Each repeating/slow block declares multiplying parameters, `fits(params, n, p)`, and a measured `weight` (`scripts/measure_limits.py`).
- `POST …/validate` returns deterministic `fits` and `values = fits × n × p × weight` alongside per-block `fits_limit` and global `100_000_000` values threshold (replacing wall-clock `est_s` for auto-run decisions and static `cost="heavy"`).

### 9.4 Block parameter UI metadata (Stage 6.3 / §5)
- `BlockDetail.params[]` adds optional `essential: bool` (primary controls above "More settings"), `control: "slider" | "segmented" | "range_on_spectrum" | "column_picker" | null`, and `preview: bool` (supports live side-by-side preview).

### 9.5 Port types and model `.vcm` updates (Stages 1.5, 7.1, 8.0)
- `Figure` port type added in Stage 8.0 for the ten plot blocks and `Combine plots`.
- `.vcm` packages (`§6.4`) support `preprocess.cut` and `select.*` upstream, `model.plsda`, and `y_units` (stored in state/applicability and returned on prediction results).

### 9.6 Pipeline format v3 (Stage 7.3 / ADR-013, ADR-015)
- Adds `node.try` (value sweep lists/ranges), `validate.validation` `tests[]` (with optional `inner` test, max 2 levels), executable `groups[]` (`kind: "best_of" | "one_of" | "all_of"`, `members`, `allow_skip`, `scaling_last`, `allow_none`, `ties`, `folded`), and free canvas `notes[]` (`kind: "text" | "arrow"`).
- Replaces §4.7 point 2's "no container nodes" rule. Automatic in-memory migration converts v1/v2 fold+CV, nested CV, grid search, and visual groups cleanly without changing numerical results.

### 9.7 Named profiles (`userData/profiles.json`, Stage 9.3 / `plan_phase7.md` §3.3)
- Stored atomically by Electron main (`app/main/profiles.ts`): `{"schema_version": 1, "active": "<profile id>" | null, "profiles": { "<profile id>": { "name", "settings" } }}`. Profile ids are UUIDs; a name is 1–80 trimmed characters on one line (control characters refused; a duplicate name gets a ` (2)` suffix); an unreadable or newer-version file is moved to `profiles.json.bak` before a new file is written. Never holds passwords, locks, data, results, models or computer settings.
- `ProfileSettings` keys (unknown keys are refused): `importSetups` (`{ columnPresets: { "<signature>": { roles: { "<column>": "<role>" }, ranges: [{ name, from, to }] } }, missingValueWords: [string], decimal: "." | "," | null }`), `validation` (`{ scheme?, folds? (integer ≥ 2), seed? (integer ≥ 0) }`), `figureStyle` (`{ journalSize?, font?, palette?, dpi? (integer ≥ 1), fileType? }`), `reports` (`{ choices: { "<key>": string | number | boolean }, templates: [{ name, content }] }`), `favoriteBlocks: [string]`, `recentProjects: [absolute path]`, `defaultFolder: absolute path | null`, `language: "en" | "ja" | "vi" | "zh" | null`, `theme: "daylight" | "moonlight" | null`, `seenHints: [string]`, `dismissedHints: { "<hint id>": integer ≥ 0 }`. Folder paths may come from another OS (POSIX or Windows absolute) and may not contain `..` segments.
- Portable profile export (`exportProfile`; imported by `importProfile` with a 5,000,000-character limit and `__proto__` rejected):
```json
{
  "kind": "vibechem-profile",
  "schema_version": 1,
  "profile": { "name": "Ann", "settings": {} }
}
```
Importing validates every field above and adds the profile without making it active; switching profiles changes only `active`, never a project or computer setting.

### 9.8 Crash recovery (`userData/session-state.json`, Stage 9.4 / `plan_phase7.md` §12.6)
- `userData/session-state.json` (`app/main/crashRecovery.ts`, written atomically through `<file>.tmp` rename): `{ "cleanExit": bool, "crashedAt": ISO 8601 string | null, "lastProjectPath": string | null, "lastPipelineId": string | null, "autosaveSnapshotPath": string | null }`. At app start the previous marker is read; when it says `cleanExit: false` and any place field is set, `crashedAt` is set if missing and the app offers `{ lastProjectPath, lastPipelineId, autosaveSnapshotPath, crashedAt, automatic }`. The new session immediately writes `cleanExit: false`; a clean quit sets it to `true`. A reloaded window after a crash restores automatically (`automatic: true`); a second window crash within 60 s asks first and a third gives up. Dismissing clears `crashedAt` and the offer.
- Engine crash payload (`app/main/engine.ts`, passed to the engine status listener when a supervised engine that crashed stops or restarts): `{ "crashedNodeId": string, "crashedBlockName": string, "crashCountForNode": int, "locked": bool }`, naming the block that was running when the engine ended. `locked` becomes `true` when `crashCountForNode` reaches 2 (`CRASHES_TO_LOCK`); a locked block is not offered "run again" and stays locked for that app session (crashes are counted per `(node_id, block_name)`).
