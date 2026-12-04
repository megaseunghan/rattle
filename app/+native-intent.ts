/**
 * 시스템이 앱에 넘기는 주소를 라우터가 화면 경로로 쓰기 전에 거른다(expo-router native intent).
 *
 * iOS scene 구조(`enableSceneSupport`)에서는 카카오톡 로그인 복귀 주소(`kakao{네이티브 앱 키}://oauth?code=…`)가
 * 카카오 SDK에 처리된 뒤에도 JS 링크 이벤트로 다시 넘어온다. 라우터가 이 주소를 `oauth` 경로로 읽으면
 * '화면을 찾을 수 없어요'로 이동하므로 화면 이동에 쓰지 않는다. 다른 주소는 그대로 둔다.
 */
const KAKAO_RETURN_URL = /^kakao[0-9a-f]+:\/\//i;

export function redirectSystemPath({ path }: { path: string; initial: boolean }): string | null {
  return KAKAO_RETURN_URL.test(path) ? null : path;
}
