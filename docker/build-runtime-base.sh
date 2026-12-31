#!/bin/sh
# Builds the agent runtime base image from this repository's root: the base bakes the
# bundled dist/, so the package build must have run (pnpm build). Local build only —
# no registry login, no push. Tags agent-runtime-base:<package version> unless a tag
# is passed as the first argument.
set -eu

cd "$(dirname "$0")/.."

TAG="${1:-agent-runtime-base:$(node -p "require('./package.json').version")}"

if [ ! -f dist/index.js ]; then
  echo "build-runtime-base: dist/ is missing — run 'pnpm build' first (the base bakes the bundled dist)" >&2
  exit 1
fi

docker build -f docker/runtime.Dockerfile -t "$TAG" .
echo "built $TAG"
