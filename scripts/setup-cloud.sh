#!/usr/bin/env bash
# PAYLOG AI クラウド設定を一括で行うスクリプト
#
# 事前に用意するもの（すべて環境変数で渡す。ファイルに書かない）:
#   SUPABASE_PROJECT_REF       … Supabaseのプロジェクト（ダッシュボードURLの英数字）
#   SUPABASE_ACCESS_TOKEN      … Supabase の個人アクセストークン
#   SUPABASE_SERVICE_ROLE_KEY  … Supabase の service_role キー（Workerが使う）
#   GEMINI_API_KEY             … Google AI Studio のAPIキー
#   CLOUDFLARE_API_TOKEN       … Cloudflare のAPIトークン（Workers編集権限）
#
# 使い方:  bash scripts/setup-cloud.sh
set -euo pipefail

need() { [ -n "${!1:-}" ] || { echo "❌ 環境変数 $1 が設定されていません"; exit 1; }; }
for v in SUPABASE_PROJECT_REF SUPABASE_ACCESS_TOKEN SUPABASE_SERVICE_ROLE_KEY GEMINI_API_KEY CLOUDFLARE_API_TOKEN; do need "$v"; done

cd "$(dirname "$0")/.."
SB="npx --yes supabase@latest"

echo "① データベースを作成（RLS・二重登録防止つき）"
$SB link --project-ref "$SUPABASE_PROJECT_REF"
$SB db push

echo "② AI分析の関数を公開（APIキーはSupabaseの秘密情報に保存）"
$SB secrets set GEMINI_API_KEY="$GEMINI_API_KEY" --project-ref "$SUPABASE_PROJECT_REF"
$SB functions deploy ai-insights --project-ref "$SUPABASE_PROJECT_REF"

echo "③ 楽天ペイのメール受信Workerを公開"
SUPABASE_URL="https://${SUPABASE_PROJECT_REF}.supabase.co"
( cd workers/rakuten-mail
  npm ci
  sed -i.bak "s#https://YOUR-PROJECT.supabase.co#${SUPABASE_URL}#" wrangler.toml && rm -f wrangler.toml.bak
  printf '%s' "$SUPABASE_SERVICE_ROLE_KEY" | npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
  npx wrangler deploy )

echo ""
echo "✅ 完了。残りは手作業で："
echo "  - Cloudflare：受信用ドメインの Email Routing をオン → Catch-all を Worker『paylog-rakuten-mail』へ"
echo "  - Supabase：Authentication → Providers → Email の『Confirm email』をオン"
echo "  - .env に EXPO_PUBLIC_SUPABASE_URL=${SUPABASE_URL} と anon キー、受信ドメインを記入"
