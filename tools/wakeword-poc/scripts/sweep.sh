#!/bin/sh
# usage: scripts/sweep.sh <candidate> "<thresholds>" "<boosts>" <parallel> <extra eval args...>
cand=$1; thrs=$2; boosts=$3; par=$4; shift 4
for b in $boosts; do for t in $thrs; do
  echo "node --experimental-transform-types --disable-warning=ExperimentalWarning scripts/eval.ts $cand $t $b $*"
done; done | xargs -P "$par" -I{} sh -c "{}"
