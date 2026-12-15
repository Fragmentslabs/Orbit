#!/bin/sh
# thin wrapper: scripts/ev.sh <eval args...>
exec node --experimental-transform-types --disable-warning=ExperimentalWarning "$(dirname "$0")/eval.ts" "$@"
