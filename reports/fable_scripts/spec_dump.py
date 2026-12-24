"""Print every block's ports and parameters in one line each."""
from vibechem_core.blocks import default_registry


def port(p):
    return f"{p.port_id}:{p.port_type}{'' if p.required else '?'}{'+' if p.multiple else ''}{'!' + ','.join(p.requires) if p.requires else ''}"


for b in default_registry():
    m = b.metadata()
    ps = []
    for name, s in m.params:
        d = s.to_dict(name, m.block_id)
        opt = list(s.choices or ())
        o = "" if not opt else "|" + "/".join(str(x.get("value") if isinstance(x, dict) else x) for x in opt)
        r = "".join(f" {k}={d[k]}" for k in ("min", "max", "constraint") if d.get(k) is not None)
        ps.append(f"{name}={str(d.get('default'))[:40]}{o}{r}")
    print(f"{m.block_id}{'*' if m.fitted else ''} ({', '.join(map(port, m.inputs))}) -> ({', '.join(map(port, m.outputs))}) :: {'; '.join(ps)}")
