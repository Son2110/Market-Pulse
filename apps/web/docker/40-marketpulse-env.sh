#!/bin/sh
set -eu
SOURCE="${DEFAULT_MARKET_SOURCE-fixture}"
case "$SOURCE" in
  fixture|observed) ;;
  *)
    echo "Invalid DEFAULT_MARKET_SOURCE configuration." >&2
    exit 1
    ;;
esac
printf 'window.__MP_DEFAULT_MARKET_SOURCE__ = "%s";\n' "$SOURCE" > /tmp/env-config.js
