#!/bin/sh
set -eu
cd -P -- "$(dirname -- "$0")/.."
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
if [ "$(uname -s)" != Darwin ]; then
  printf '%s\n' '此入口用于 macOS。在 Windows 上请双击 control.cmd。' >&2
  exit 1
fi
if ! command -v node >/dev/null 2>&1 || ! node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)"; then
  printf '%s\n' '需要 Node.js 22 或更新版本。请安装后重试，也可在已有 Node 的终端运行 node bin/moyu.mjs control。' >&2
  exit 1
fi
if [ "$1" = verify ]; then
  exec node test/mac-check.mjs
fi
exec node bin/portable.mjs "$@"
