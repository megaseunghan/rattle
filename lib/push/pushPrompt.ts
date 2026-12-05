/**
 * 홈의 푸시 안내 카드를 보여 줄지 정한다(docs/intent/매장-게시판과-푸시.md: 권한은 안내를 보여 준 뒤에 묻는다).
 * '나중에'는 계정마다 기기에 따로 기억한다.
 */
import * as SecureStore from 'expo-secure-store';
import { getPushPermission } from './pushNotifications';

/** SecureStore 키에는 영숫자와 `.`·`-`·`_`만 쓸 수 있다. 계정 ID(UUID)는 이 범위 안이다. */
const SAFE_USER_ID = /^[A-Za-z0-9._-]{1,128}$/;
const laterKey = (userId: string): string | null => (SAFE_USER_ID.test(userId) ? `push.prompt.later.${userId}` : null);

/** 홈 안내 카드를 보여 줄지: 권한이 아직 'undetermined'이고, 이 계정이 '나중에'를 누른 적이 없을 때만 true. 던지지 않는다. */
export async function shouldShowPushPrompt(userId: string): Promise<boolean> {
  try {
    const key = laterKey(userId);
    if (!key) return false;
    if (await getPushPermission() !== 'undetermined') return false;
    return (await SecureStore.getItemAsync(key)) === null;
  } catch { return false; }
}

/** '나중에' — 다시 띄우지 않는다. 기억하지 못하면 다음에 앱을 켤 때 한 번 더 보일 수 있다. 던지지 않는다. */
export async function dismissPushPrompt(userId: string): Promise<void> {
  try {
    const key = laterKey(userId);
    if (key) await SecureStore.setItemAsync(key, '1');
  } catch { /* 다음에 다시 보일 뿐이다. */ }
}
