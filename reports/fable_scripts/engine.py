"""A small client for the real engine process (python -m vibechem_engine.api) over HTTP."""

import io
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

import pyarrow as pa
from vibechem_core.blocks import default_registry

REG = default_registry()


def nid(name):
    """A node id the file format accepts."""
    return name if name.startswith("nd_") else "nd_" + re.sub("[^0-9A-Za-z]", "", name)


class Engine:
    def __init__(self, log_dir=None):
        env = dict(os.environ)
        if log_dir:
            env["VIBECHEM_LOG_DIR"] = str(log_dir)
        t = time.perf_counter()
        self.p = subprocess.Popen([sys.executable, "-m", "vibechem_engine.api"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env, text=True)
        hello = json.loads(self.p.stdout.readline())
        self.port, self.token = hello["port"], hello["token"]
        self.listening_s = time.perf_counter() - t
        assert self("GET", "/health")[0] == 200
        self.ready_s = time.perf_counter() - t

    def __call__(self, method, path, body=None, headers=None, raw=False, token=None):
        """(status, parsed JSON or bytes). Never raises on 4xx/5xx."""
        h = {"Authorization": f"Bearer {self.token if token is None else token}", "Content-Type": "application/json", **(headers or {})}
        data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{self.prefix}{path}", data, h, method=method)
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                status, content, kind = r.status, r.read(), r.headers.get("content-type", "")
        except urllib.error.HTTPError as e:
            status, content, kind = e.code, e.read(), e.headers.get("content-type", "")
        if raw or not content:
            return status, content
        return status, json.loads(content) if "json" in kind else content

    prefix = "/api/v1"

    def ok(self, method, path, body=None, **k):
        s, b = self(method, path, body, **k)
        if s >= 400:
            raise RuntimeError(f"{method} {path} -> {s} {str(b)[:600]}")
        return b

    def stop(self):
        self.p.kill()
        self.p.wait()


class Project:
    def __init__(self, engine, path, *, create=True):
        self.e = engine
        self.path = path
        b = engine.ok("POST", "/projects" if create else "/projects/open", {"path": str(path), **({"name": "audit"} if create else {})})
        self.id = b["project_id"]
        self.manifest = b
        self.url = f"/projects/{self.id}"

    def __call__(self, method, path, body=None, **k):
        return self.e(method, self.url + path, body, **k)

    def ok(self, method, path, body=None, **k):
        return self.e.ok(method, self.url + path, body, **k)

    def load(self, csv, name="d", **changes):
        """Import a table with the suggested roles (changed by ``changes``); the dataset object."""
        b = self.ok("POST", "/imports", {"paths": [str(csv)]})
        r = dict(b["suggested_roles"])
        s = r.pop("spectral_columns")
        roles = {**r, "spectral_columns": {"from": s["from"], "to": s["to"]}, "axis_unit": s["axis_unit"], "signal_unit": "absorbance", **changes}
        return self.ok("POST", f"/imports/{b['import_id']}/commit", {"name": name, "roles": roles})

    def pipeline(self, nodes, wires, name="p"):
        """Create and fill a pipeline; nodes {id: (block, params)}, wires 'a.port>b.port'."""
        d = self.ok("POST", "/pipelines", {"name": name})
        d["nodes"] = [{"node_id": nid(k), "block_id": b, "block_version": REG.meta(b).version, "params": p, "position": {"x": i % 10 * 220, "y": i // 10 * 160}, "label": None} for i, (k, (b, p)) in enumerate(nodes.items())]
        d["edges"] = []
        for i, w in enumerate(wires):
            (a, ap), (b, bp) = (q.split(".") for q in w.split(">"))
            d["edges"].append({"edge_id": f"eg_{i}", "from_node": nid(a), "from_port": ap, "to_node": nid(b), "to_port": bp})
        return self.put(d)

    def put(self, d):
        return self.ok("PUT", f"/pipelines/{d['pipeline_id']}", d, headers={"If-Match": str(d["revision"])})

    def run(self, d, wait=True, **body):
        r = self.ok("POST", "/runs", {"pipeline_id": d["pipeline_id"], "revision": d["revision"], **body})
        return self.wait(r["run_id"]) if wait else r["run_id"]

    def wait(self, run_id, seconds=300):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            b = self.ok("GET", f"/runs/{run_id}")
            if b["status"] not in ("queued", "running"):
                return b
            time.sleep(0.05)
        raise TimeoutError(run_id)

    def outputs(self, d, node):
        return self.ok("GET", f"/pipelines/{d['pipeline_id']}/nodes/{nid(node)}/outputs")

    def data(self, key, query=""):
        s, b = self("GET", f"/results/{key}/data{query}", raw=True)
        if s >= 400:
            raise RuntimeError(f"data {key} -> {s} {b[:300]}")
        return pa.ipc.open_stream(io.BytesIO(b)).read_all()
