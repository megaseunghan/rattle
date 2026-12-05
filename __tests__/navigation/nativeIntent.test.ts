import { redirectSystemPath } from '../../app/+native-intent';

// iOS scene 구조에서는 카카오톡 로그인 복귀 주소(kakao{앱키}://oauth?code=…)가 JS 링크 이벤트로도 넘어온다.
// 라우터가 이 주소를 화면 경로로 해석하면 '화면을 찾을 수 없어요'로 이동하므로 무시한다(처리는 카카오 SDK가 한다).
describe('redirectSystemPath', () => {
  it.each([true, false])('카카오 복귀 주소는 화면 이동에 쓰지 않는다(initial=%s)', initial => {
    expect(redirectSystemPath({ path: 'kakao0123456789abcdef0123456789abcdef://oauth?code=abc&state=x', initial })).toBeNull();
    expect(redirectSystemPath({ path: 'KAKAO0123456789ABCDEF0123456789ABCDEF://oauth', initial })).toBeNull();
  });

  it.each([
    'rattle:///?code=pkce-code',
    'rattle:///attendance/scanner',
    '/settings/account',
    'https://example.com/kakao',
    'kakaotalk-like/path',
  ])('다른 주소(%s)는 그대로 둔다', path => {
    expect(redirectSystemPath({ path, initial: false })).toBe(path);
    expect(redirectSystemPath({ path, initial: true })).toBe(path);
  });
});
