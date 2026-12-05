# PAYLOG AI

PayPay・楽天ペイ専用のキャッシュレス自動家計簿アプリ（iPhone / Android / Web）。

- PayPay：公式の「取引履歴のダウンロード」CSVを取り込み（登録前にプレビュー、二重登録防止）
- 楽天ペイ：「ご利用内容確認メール」を Gmail で自動転送 → 自動登録
- Android：PayPay・楽天ペイの支払い通知から「仮登録」→ CSV・メールが来たら自動で「確定」に置き換え
- 辞書で分からない店は AI（Gemini）で自動分類
- 毎月1日にCSV取り込みをお知らせ（端末内の通知）
- 非公式API・スクレイピングは使いません。PayPay・楽天のID/パスワードも預かりません。

## フォルダ構成

| 場所 | 中身 |
|---|---|
| `src/app/` | 画面（Expo Router）。ホーム・履歴・取り込み・分析・設定・ログイン・二段階認証 |
| `src/lib/core/` | 読み取り・重複判定・分類・集計（画面に依存しない部分。テストあり） |
| `src/lib/store.ts` | 保存先（ローカルモード / Supabase） |
| `supabase/migrations/` | データベース（RLSで本人のデータだけ見える） |
| `supabase/functions/ai-insights/` | AI分析（Gemini APIキーはサーバー側だけ） |
| `workers/rakuten-mail/` | 楽天ペイのメールを受け取るCloudflare Worker |
| `tests/` | 自動テスト |

## まず動かす（ローカルモード・アカウント不要）

```bash
npm install
npx expo start
```

iPhone の「Expo Go」アプリでQRコードを読むと動きます。データはその端末だけに保存されます。

## テスト

```bash
npm test          # 読み取り・重複防止・集計・メール受信のテスト
npm run typecheck # 型チェック
```

## 本番構成のセットアップ

1. Supabase でプロジェクト「paylog-ai」を作成（リージョン：東京）
2. キー類を環境変数に入れて、一括スクリプトを実行：
   ```bash
   bash scripts/setup-cloud.sh   # DB作成・AI関数公開・メール受信Worker公開
   ```
3. Cloudflare で受信用ドメインの Email Routing を有効化 → Catch-all を Worker に向ける
4. `.env.example` をコピーして `.env` を作り、URLなどを入れる

## アプリのビルド（Macなしでも可）

| 目的 | コマンド |
|---|---|
| 実機テスト用（通知読み取りも動く） | `npx eas-cli@latest build --profile development --platform android` |
| iPhone テスト配布 | `npx eas-cli@latest build --profile preview --platform ios` |
| ストア提出用 | `npx eas-cli@latest build --profile production --platform all` |

※ Android の通知読み取りは Expo Go では動きません（開発ビルドが必要）。

## 自動チェック

GitHub に送ると `.github/workflows/ci.yml` が、テスト・型チェック・3環境のビルド・Android ネイティブ（Kotlin）のビルドを自動で行います。

## 実物での確認が必要なこと

- PayPay CSV の正確な列名（現在は「取引日」「出金金額」などの言葉で列を探す方式）
- 楽天ペイのメールの書式・送信元ドメイン・電子署名（DKIM）の見え方
- Android の PayPay・楽天ペイのパッケージ名と通知の文面（`PaylogNotificationListener.kt` の `TARGET_PACKAGES`）
- Gemini のモデル名（`GEMINI_MODEL` で変更可能。初期値 `gemini-2.5-flash`）
