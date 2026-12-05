// app.json を読み込み、公開先に合わせて URL の先頭（baseUrl）だけを切り替える
// 例：GitHub Pages（https://<名前>.github.io/paylog-ai/）向けは EXPO_BASE_URL=/paylog-ai
module.exports = ({ config }) => ({
  ...config,
  experiments: {
    ...(config.experiments ?? {}),
    ...(process.env.EXPO_BASE_URL ? { baseUrl: process.env.EXPO_BASE_URL } : {}),
  },
});
