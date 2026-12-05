/**
 * 휴대폰 푸시 알림용 기기 토큰을 서버에 등록·해제한다(docs/intent/매장-게시판과-푸시.md).
 * 서버(`20261205151000_push_tokens.sql`)는 로그인한 본인 토큰만 받는다. 같은 기기에서 다른 계정으로 로그인하면
 * 토큰 주인이 그 계정으로 바뀐다. 오류 코드: PUSH_AUTH_REQUIRED, PUSH_TOKEN_INVALID.
 */
import { supabase } from '../supabase';

export type PushPlatform = 'ios' | 'android';

export async function registerPushToken(token: string, platform: PushPlatform): Promise<void> {
  const { error } = await supabase.rpc('register_push_token', { p_token: token, p_platform: platform });
  if (error) throw new Error(error.message);
}

/** 로그인 상태에서만 지울 수 있다. 로그아웃할 때는 세션을 끊기 전에 부른다. */
export async function unregisterPushToken(token: string): Promise<void> {
  const { error } = await supabase.rpc('unregister_push_token', { p_token: token });
  if (error) throw new Error(error.message);
}
