import { UserFacingError } from '../utils/error';
import { supabase } from '../supabase';

let lastUrl: string | null = null;
let lastResult: Promise<boolean> | null = null;

/**
 * 브라우저 완료와 딥링크가 중복 도착해도 인증 코드를 한 번만 교환한다.
 *
 * PKCE 코드(`?code=`)만 처리한다. 주소 조각의 `access_token`·`refresh_token`으로 세션을 바꾸는
 * 분기는 두지 않는다: 남이 만든 링크 한 번으로 확인 없이 다른 계정으로 바뀌기 때문이다(보안 검토 #2).
 * PKCE 코드는 이 기기가 로그인을 시작할 때 저장한 검증값이 있어야 교환되므로 남의 코드로는 바뀌지 않는다.
 */
export function completeAuthCallback(url: string, redirectUrl: string): Promise<boolean> {
  let callback: URL;
  try {
    callback = new URL(url);
    const expected = new URL(redirectUrl);
    if (callback.protocol !== expected.protocol || callback.host !== expected.host ||
        callback.pathname.replace(/\/$/, '') !== expected.pathname.replace(/\/$/, '')) {
      return Promise.resolve(false);
    }
  } catch { return Promise.resolve(false); }
  const fragment = new URLSearchParams(callback.hash.slice(1));
  const code = callback.searchParams.get('code');
  const error = callback.searchParams.get('error_description') ?? fragment.get('error_description') ??
    callback.searchParams.get('error') ?? fragment.get('error');
  if (error) return Promise.reject(new UserFacingError('로그인 인증이 완료되지 않았어요. 다시 시도해 주세요.'));
  if (!code) return Promise.resolve(false);
  if (lastUrl === url && lastResult) return lastResult;
  lastUrl = url;
  lastResult = (async () => {
    const result = await supabase.auth.exchangeCodeForSession(code);
    if (result.error) throw result.error;
    return true;
  })();
  const pending = lastResult;
  pending.catch(() => {
    if (lastResult === pending) { lastUrl = null; lastResult = null; }
  });
  return pending;
}
