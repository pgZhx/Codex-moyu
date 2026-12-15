#!/bin/sh
exec /bin/sh "$(dirname -- "$0")/scripts/portable.sh" uninstall --antigravity "$@"
