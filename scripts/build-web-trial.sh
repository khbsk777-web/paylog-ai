#!/usr/bin/env bash
# iPhoneのブラウザで試せる「お試し版（ローカルモード）」を作る
# - クラウド接続情報（.env）は入れない（データは端末内だけ）
# - 出力：dist-trial/（index.html と js/ と assets/）
set -euo pipefail
cd "$(dirname "$0")/.."

restore() { [ -f /tmp/paylog.env.bak ] && mv /tmp/paylog.env.bak .env || true; }
trap restore EXIT
[ -f .env ] && mv .env /tmp/paylog.env.bak

rm -rf /tmp/paylog-trial dist-trial
EXPO_OFFLINE=1 CI=1 npx expo export --platform web --output-dir /tmp/paylog-trial --clear

mkdir -p dist-trial/js
entry=$(ls /tmp/paylog-trial/_expo/static/js/web/entry-*.js)
hash=$(basename "$entry" .js | sed 's/entry-//' | cut -c1-8)
cp "$entry" "dist-trial/js/app-$hash.js"
sed -i 's#"/assets/node_modules/#"./assets/node_modules/#g' "dist-trial/js/app-$hash.js"
mkdir -p dist-trial/assets/node_modules/expo-router/assets/react-navigation/elements
cp /tmp/paylog-trial/assets/node_modules/expo-router/assets/react-navigation/elements/back-icon*.png \
   dist-trial/assets/node_modules/expo-router/assets/react-navigation/elements/
sed -e "s#src=\"/_expo/static/js/web/entry-[^\"]*\"#src=\"./js/app-$hash.js\"#" \
    -e 's#<link rel="icon" href="/favicon.ico" />##' \
    -e 's#<html lang="en">#<html lang="ja">#' /tmp/paylog-trial/index.html > dist-trial/index.html

if grep -qE "https://[a-z]{20}\.supabase\.co|sb_publishable_[A-Za-z0-9]" dist-trial/js/*.js; then
  echo "❌ クラウド接続情報が混入しています"; exit 1
fi
echo "✅ dist-trial/ を作成しました"
