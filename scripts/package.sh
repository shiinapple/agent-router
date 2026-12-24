#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
git diff --quiet HEAD -- AI_SETUP.md SKILL.md agents scripts references LICENSE README.md || {
  echo "请先提交要打包的修改。打包使用当前 HEAD。" >&2
  exit 1
}
mkdir -p dist
git archive --format=zip --prefix=agent-router/ -o dist/agent-router.zip HEAD -- \
  AI_SETUP.md SKILL.md agents scripts references README.md LICENSE SECURITY.md CONTRIBUTING.md CHANGELOG.md
shasum -a 256 dist/agent-router.zip
