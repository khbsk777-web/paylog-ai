#!/usr/bin/env bash
# Edge Function を共通コード（src/lib/core）ごと1ファイルにまとめる（Supabaseへ配布する用）
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist-functions/gmail-ingest
npx --yes esbuild supabase/functions/gmail-ingest/index.ts --bundle --format=esm --platform=neutral \
  --target=es2022 --external:npm:* --outfile=dist-functions/gmail-ingest/index.ts
echo "✅ dist-functions/gmail-ingest/index.ts"
