#!/bin/zsh
set -e
cd "${0:A:h}"
if [[ -x /opt/homebrew/bin/node ]]; then
  exec /opt/homebrew/bin/node engine/agent.mjs setup
fi
exec node engine/agent.mjs setup
