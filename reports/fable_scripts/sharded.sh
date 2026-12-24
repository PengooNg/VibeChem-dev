#!/bin/sh
# sharded.sh <script.py> <n>: run a check script as n parallel processes.
# build_coverage.py keeps the newest result of each check, so old logs need no cleaning.
i=0
while [ $i -lt "$2" ]; do
  AUDIT_SHARD=$i/$2 OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2 uv run --no-sync python -W ignore "$1" 2>/dev/null &
  i=$((i + 1))
done
wait
