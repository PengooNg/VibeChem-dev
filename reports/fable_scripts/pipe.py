"""Build and run a pipeline document in-process: nodes {id: (block_id, params)}, wires "a.port>b.port"."""

from vibechem import Pipeline, results_of
from vibechem_core.blocks import default_registry

REGISTRY = default_registry()


def doc(nodes, wires):
    return {
        "format_version": 1, "pipeline_id": "ppl_audit", "name": "audit", "revision": 0,
        "nodes": [
            {"node_id": k, "block_id": b, "block_version": REGISTRY.meta(b).version, "params": p,
             "position": {"x": i * 200, "y": 0}, "label": None}
            for i, (k, (b, p)) in enumerate(nodes.items())
        ],
        "edges": [
            {"edge_id": f"eg_{i}", "from_node": w.split(">")[0].split(".")[0], "from_port": w.split(">")[0].split(".")[1],
             "to_node": w.split(">")[1].split(".")[0], "to_port": w.split(">")[1].split(".")[1]}
            for i, w in enumerate(wires)
        ],
        "created_at": "2026-12-24T00:00:00Z", "updated_at": "2026-12-24T00:00:00Z",
    }


def go(nodes, wires, data, *, seed=0, workers=1, sources=None):
    """Run; returns (results by node, the run). Raises with the node errors when it failed."""
    nodes = {"src": ("data.dataset", {"dataset_id": "cal"}), **nodes}
    pipe = Pipeline(doc(nodes, wires))
    run = pipe.run({"cal": data, **(sources or {})}, seed=seed, max_workers=workers)
    if run.status != "succeeded":
        raise RuntimeError(f"{run.status}: { {k: str(v) for k, v in dict(run.errors).items()} }")
    return results_of(run, pipe), run
