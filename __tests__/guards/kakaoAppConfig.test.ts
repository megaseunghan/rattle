import appJson from '../../app.json';
import { isRuntimeBelowMinimum, parseRuntimeVersion } from '../../lib/services/appVersion';

// 키 값이 실패 메시지에 찍히지 않도록 값 대신 참/거짓만 비교한다.
const expo = appJson.expo as unknown as { plugins: unknown[]; extra: Record<string, unknown>; runtimeVersion: string };
const kakaoPlugin = expo.plugins.find(p => Array.isArray(p) && p[0] === '@react-native-kakao/core') as [string, { nativeAppKey?: unknown }] | undefined;

describe('카카오 네이티브 로그인 앱 설정', () => {
  it('플러그인 키(URL scheme)와 JS 초기화 키가 같은 값이다', () => {
    expect(kakaoPlugin).toBeDefined();
    expect(kakaoPlugin?.[1].nativeAppKey === expo.extra.kakaoNativeAppKey).toBe(true);
  });

  it('키가 자리표시자가 아닌 32자리 네이티브 앱 키 모양이다', () => {
    expect(/^[0-9a-f]{32}$/.test(String(expo.extra.kakaoNativeAppKey))).toBe(true);
  });

  it('runtime은 최소 버전 검사에서 읽히고 카카오 SDK 이전 빌드(1.1.0-sdk57)보다 높다', () => {
    expect(parseRuntimeVersion(expo.runtimeVersion)).not.toBeNull();
    expect(isRuntimeBelowMinimum('1.1.0-sdk57', expo.runtimeVersion)).toBe(true);
    expect(isRuntimeBelowMinimum(expo.runtimeVersion, '1.1.0-sdk57')).toBe(false);
  });
});
