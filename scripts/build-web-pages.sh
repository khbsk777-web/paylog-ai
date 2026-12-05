#!/usr/bin/env bash
# GitHub Pages 用の Web アプリを作る（ホーム画面に追加できる PWA）
# 使い方：bash scripts/build-web-pages.sh [/paylog-ai]
# ・.env の EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY（公開してよい値だけ）を使う
set -euo pipefail
cd "$(dirname "$0")/.."
BASE="${1:-/paylog-ai}"
OUT=dist-pages
[ -f .env ] || { echo "❌ .env がありません"; exit 1; }
grep -q '^EXPO_PUBLIC_SUPABASE_URL=https' .env || { echo "❌ .env に EXPO_PUBLIC_SUPABASE_URL がありません"; exit 1; }
rm -rf "$OUT"
EXPO_BASE_URL="$BASE" npx expo export -p web --output-dir "$OUT" --clear >/tmp/pages-build.log 2>&1 || { tail -30 /tmp/pages-build.log; exit 1; }

python3 - "$OUT" "$BASE" <<'PY'
import json, sys, re
from PIL import Image
out, base = sys.argv[1], sys.argv[2].rstrip('/')
for size in (180, 192, 512):
    Image.open('assets/icon.png').convert('RGB').resize((size, size), Image.LANCZOS).save(f'{out}/icon-{size}.png')
json.dump({
  "name": "PAYLOG AI", "short_name": "PAYLOG", "lang": "ja",
  "start_url": f"{base}/", "scope": f"{base}/", "display": "standalone",
  "background_color": "#FFFFFF", "theme_color": "#FFFFFF",
  "icons": [{"src": f"{base}/icon-192.png", "sizes": "192x192", "type": "image/png"},
            {"src": f"{base}/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable"}]
}, open(f'{out}/manifest.json', 'w', encoding='utf8'), ensure_ascii=False)
p = f'{out}/index.html'
h = open(p, encoding='utf8').read()
head = (f'<link rel="manifest" href="{base}/manifest.json">'
        f'<link rel="apple-touch-icon" href="{base}/icon-180.png">'
        '<meta name="apple-mobile-web-app-capable" content="yes">'
        '<meta name="mobile-web-app-capable" content="yes">'
        '<meta name="apple-mobile-web-app-title" content="PAYLOG AI">'
        '<meta name="apple-mobile-web-app-status-bar-style" content="default">'
        '<meta name="theme-color" content="#FFFFFF">')
h = re.sub(r'<title>.*?</title>', '<title>PAYLOG AI</title>', h, flags=re.S)
h = h.replace('</head>', head + '</head>', 1)
open(p, 'w', encoding='utf8').write(h)
open(f'{out}/404.html', 'w', encoding='utf8').write(h)  # 直接URLを開いても表示できるように
open(f'{out}/.nojekyll', 'w').write('')                  # _expo フォルダを公開するため
PY

# 秘密の値が混ざっていないか確認（公開してよい publishable / anon キーだけのはず）
# ・sb_secret_ の「実際のキー」、Googleのキー（AIza…）、service_role の JWT を探す（ライブラリ内の単語は対象外）
if grep -rlE "sb_secret_[A-Za-z0-9_-]{16}|AIza[0-9A-Za-z_-]{30}" "$OUT" >/dev/null; then
  echo "❌ 秘密のキーらしき文字が見つかりました。公開を中止します"; exit 1
fi
python3 - "$OUT" <<'PY'
import base64, json, re, sys, pathlib
for f in pathlib.Path(sys.argv[1]).rglob('*.js'):
    for tok in re.findall(r'eyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.', f.read_text(errors='ignore')):
        try: role = json.loads(base64.urlsafe_b64decode(tok + '==')).get('role')
        except Exception: continue
        if role == 'service_role': sys.exit(f'❌ service_role のキーが {f} に入っています。公開を中止します')
PY
echo "✅ $OUT/ を作成しました（baseUrl=$BASE）"
