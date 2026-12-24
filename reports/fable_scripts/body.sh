#!/bin/sh
# print block code without imports, params and blank lines
for f in "$@"; do echo "=== $f"; awk '/^(from|import) /{next} /^@dataclass/{skip=1} /^class .*\(Block/{skip=0} /^def /{skip=0} /^[A-Z_]+ *=/{skip=0} !skip' "packages/core/src/vibechem_core/blocks/$f.py" | grep -vE '^\s*($|#|"""$|(block_id|version|icon|references|params_type|custom_panel|tier|implementation|fitted) *=)' | sed -n '3,$p'; done
