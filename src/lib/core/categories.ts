// カテゴリと、無料の「店名辞書」による自動分類
// 辞書で決まらない店だけをAIに回す（AIの利用回数を減らすため）

export interface Category {
  id: string;
  name: string;
  color: string;
}

export const CATEGORIES: Category[] = [
  { id: 'food', name: '食費', color: '#E8875B' },
  { id: 'convenience', name: 'コンビニ', color: '#F2B544' },
  { id: 'cafe', name: 'カフェ・外食', color: '#B07D62' },
  { id: 'daily', name: '日用品', color: '#6BA292' },
  { id: 'drug', name: 'ドラッグストア', color: '#7FB3D5' },
  { id: 'transport', name: '交通・車', color: '#5D7FB8' },
  { id: 'shopping', name: '買い物', color: '#A47DC2' },
  { id: 'hobby', name: '趣味・娯楽', color: '#D47AA8' },
  { id: 'utility', name: '公共料金・通信', color: '#7A8B99' },
  { id: 'transfer', name: '送金', color: '#9AA5B1' },
  { id: 'other', name: 'その他', color: '#B8BEC6' },
];

export const categoryById = (id: string) => CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[CATEGORIES.length - 1];

const DICTIONARY: [RegExp, string][] = [
  [/セブン.?イレブン|ファミリーマート|ファミマ|ローソン|ミニストップ|セイコーマート|デイリーヤマザキ|ポプラ/i, 'convenience'],
  [/スターバックス|スタバ|ドトール|タリーズ|コメダ|マクドナルド|モスバーガー|すき家|吉野家|松屋|ガスト|サイゼリヤ|スシロー|くら寿司|はま寿司|丸亀|ケンタッキー|カフェ|珈琲|食堂|ラーメン|焼肉|居酒屋|ほっともっと|hotto ?motto|ほっかほっか亭|出前館|Uber ?Eats|menu/i, 'cafe'],
  [/イオン|西友|ライフ|マックスバリュ|業務スーパー|サニー|トライアル|ハローデイ|マルキョウ|スーパー|生鮮|肉|青果/i, 'food'],
  [/ウエルシア|マツモトキヨシ|マツキヨ|スギ薬局|ツルハ|ココカラ|コスモス|サンドラッグ|ダイコク|ドラッグ|薬局/i, 'drug'],
  [/ダイソー|セリア|キャンドゥ|ニトリ|無印|カインズ|コーナン|ホームセンター|グッデイ|ナフコ/i, 'daily'],
  [/ENEOS|エネオス|出光|コスモ石油|ガソリン|駐車場|パーキング|タイムズ|JR|西鉄|地下鉄|タクシー|バス/i, 'transport'],
  [/Amazon|アマゾン|楽天市場|ヤフー|Yahoo|ユニクロ|GU|ZARA|しまむら|ヨドバシ|ビックカメラ|ヤマダ|エディオン|ケーズ|メルカリ|セカンドストリート|2nd STREET/i, 'shopping'],
  [/映画|シネマ|カラオケ|ゲーム|書店|ブックオフ|TSUTAYA|温泉|スパ|ジム|フィットネス|トレカ|カード/i, 'hobby'],
  [/電力|ガス|水道|NHK|携帯|モバイル|ドコモ|au|ソフトバンク|楽天モバイル/i, 'utility'],
];

export interface LearnedRule {
  merchantKey: string; // normalizeMerchant 済み
  categoryId: string;
}

/** ユーザーが直した内容（学習ルール）→ 辞書 の順で探す。見つからなければ null */
export function categorizeByRules(merchant: string, learned: LearnedRule[], normalize: (s: string) => string): string | null {
  const key = normalize(merchant);
  const hit = learned.find((r) => r.merchantKey === key);
  if (hit) return hit.categoryId;
  for (const [re, id] of DICTIONARY) if (re.test(merchant)) return id;
  return null;
}
