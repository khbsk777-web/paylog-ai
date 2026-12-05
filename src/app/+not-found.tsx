// 知らないURLで開かれたときはホームへ（Web公開時に index.html などで開かれる場合の対策）
import { Redirect } from 'expo-router';

export default function NotFound() {
  return <Redirect href="/" />;
}
