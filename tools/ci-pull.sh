#!/bin/sh
# Resolve public Docker Official Images without inheriting runner logins.
# Only the selected reference goes to stdout. Preserve every tag and digest.
set -eu
image=${1:?expected a public image reference}
case "$image" in
  node:*|postgres:*|python:*@sha256:*|mariadb@sha256:*|wordpress@sha256:*) ;;
  *) echo "Unexpected CI image" >&2; exit 2 ;;
esac
case "$image" in *[!a-zA-Z0-9_.:@-]*) exit 2 ;; esac
config=$(mktemp -d)
trap 'rm -rf "$config"' EXIT
for registry in docker.io/library mirror.gcr.io/library; do
  ref="$registry/$image"
  if docker --config "$config" pull "$ref" >&2; then
    printf '%s\n' "$ref"
    exit 0
  fi
  echo "Could not pull $ref" >&2
done
exit 1
