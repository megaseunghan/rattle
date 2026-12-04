import * as Crypto from 'expo-crypto';
import { initializeKakaoSDK } from '@react-native-kakao/core';
import { login, logout } from '@react-native-kakao/user';
import { supabase } from '../../lib/supabase';
import { resetKakaoSdkForTest, signInWithKakaoNative, signOutKakaoSdk } from '../../lib/services/kakaoAuth';

jest.mock('../../lib/supabase', () => ({ supabase: { auth: { signInWithIdToken: jest.fn() } } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(), digestStringAsync: jest.fn(), CryptoDigestAlgorithm: { SHA256: 'SHA-256' } }));
let mockExtra: Record<string, unknown> | undefined;
const TEST_KEY = '0123456789abcdef0123456789abcdef';
jest.mock('expo-constants', () => ({ __esModule: true, default: { get expoConfig() { return { extra: mockExtra }; } } }));

beforeEach(() => {
  jest.resetAllMocks();
  resetKakaoSdkForTest();
  mockExtra = { kakaoNativeAppKey: TEST_KEY };
  (initializeKakaoSDK as jest.Mock).mockResolvedValue(undefined);
  (Crypto.randomUUID as jest.Mock).mockReturnValue('raw-nonce');
  (Crypto.digestStringAsync as jest.Mock).mockResolvedValue('hashed-nonce');
  (login as jest.Mock).mockResolvedValue({ idToken: 'kakao-id-token', accessToken: 'a' });
  (logout as jest.Mock).mockResolvedValue(undefined);
  (supabase.auth.signInWithIdToken as jest.Mock).mockResolvedValue({ data: {}, error: null });
});

it('카카오에는 해시 nonce를 보내고 Supabase에는 같은 카카오 제공자로 ID 토큰과 원문 nonce를 넘긴다', async () => {
  expect(await signInWithKakaoNative()).toBe(true);
  expect(initializeKakaoSDK).toHaveBeenCalledWith(TEST_KEY);
  expect(Crypto.digestStringAsync).toHaveBeenCalledWith('SHA-256', 'raw-nonce');
  expect(login).toHaveBeenCalledWith({ nonce: 'hashed-nonce' });
  // 웹 OAuth로 가입한 계정과 같은 provider('kakao')로 보내야 Supabase가 같은 카카오 회원번호의 기존 계정에 이어 준다.
  expect(supabase.auth.signInWithIdToken).toHaveBeenCalledWith({ provider: 'kakao', token: 'kakao-id-token', nonce: 'raw-nonce' });
});

it('SDK 초기화는 앱 실행 중 한 번만 한다', async () => {
  await signInWithKakaoNative();
  await signInWithKakaoNative();
  expect(initializeKakaoSDK).toHaveBeenCalledTimes(1);
});

it('초기화에 실패하면 다음 시도에서 다시 초기화한다', async () => {
  (initializeKakaoSDK as jest.Mock).mockRejectedValueOnce(new Error('init failed'));
  await expect(signInWithKakaoNative()).rejects.toThrow();
  expect(await signInWithKakaoNative()).toBe(true);
  expect(initializeKakaoSDK).toHaveBeenCalledTimes(2);
});

it.each(['Cancelled', 'AccessDenied'])('사용자가 닫거나 동의하지 않은 경우(%s)는 오류가 아니라 취소로 돌려준다', async code => {
  (login as jest.Mock).mockRejectedValue(Object.assign(new Error('closed'), { code }));
  expect(await signInWithKakaoNative()).toBe(false);
  expect(supabase.auth.signInWithIdToken).not.toHaveBeenCalled();
});

it('카카오 SDK의 다른 오류는 로그인 실패로 올린다', async () => {
  (login as jest.Mock).mockRejectedValue(Object.assign(new Error('misconfigured'), { code: 'MisConfigured' }));
  await expect(signInWithKakaoNative()).rejects.toThrow();
  expect(supabase.auth.signInWithIdToken).not.toHaveBeenCalled();
});

it('ID 토큰이 없으면(OpenID Connect 꺼짐) Supabase를 부르지 않고 실패한다', async () => {
  (login as jest.Mock).mockResolvedValue({ accessToken: 'a' });
  await expect(signInWithKakaoNative()).rejects.toThrow();
  expect(supabase.auth.signInWithIdToken).not.toHaveBeenCalled();
});

it('Supabase가 토큰을 거절하면(키 설정 누락 등) 로그인 실패로 올린다', async () => {
  (supabase.auth.signInWithIdToken as jest.Mock).mockResolvedValue({ data: {}, error: new Error('Unacceptable audience') });
  await expect(signInWithKakaoNative()).rejects.toThrow('Unacceptable audience');
});

it.each([{}, { kakaoNativeAppKey: '__KAKAO_NATIVE_APP_KEY__' }, { kakaoNativeAppKey: 'ZmFrZS1rZXktaGFzaC1mb3ItdGVzdHM=' }])(
  '앱 설정의 네이티브 앱 키가 없거나 모양이 틀리면 카카오 창을 열지 않고 실패한다(%#)', async extra => {
    mockExtra = extra;
    await expect(signInWithKakaoNative()).rejects.toThrow();
    expect(initializeKakaoSDK).not.toHaveBeenCalled();
    expect(login).not.toHaveBeenCalled();
  });

it('실패하면 원인 구분용 오류 코드만 남기고 토큰·메시지는 남기지 않는다', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  (login as jest.Mock).mockRejectedValue(Object.assign(new Error('secret detail'), { code: 'MisConfigured' }));
  await expect(signInWithKakaoNative()).rejects.toThrow();
  expect(warn).toHaveBeenLastCalledWith('kakao_login_failed', 'MisConfigured');
  (login as jest.Mock).mockResolvedValue({ idToken: 'kakao-id-token' });
  (supabase.auth.signInWithIdToken as jest.Mock).mockResolvedValue({ data: {}, error: Object.assign(new Error('Unacceptable audience'), { code: 'bad_oauth_callback' }) });
  await expect(signInWithKakaoNative()).rejects.toThrow();
  expect(warn).toHaveBeenLastCalledWith('kakao_login_failed', 'bad_oauth_callback');
  expect(JSON.stringify(warn.mock.calls)).not.toContain('kakao-id-token');
  warn.mockRestore();
});

it('로그아웃 때 카카오 SDK 토큰도 지우고, 실패해도 오류를 내지 않는다', async () => {
  await signOutKakaoSdk();
  expect(logout).toHaveBeenCalledTimes(1);
  (logout as jest.Mock).mockRejectedValue(new Error('no token'));
  await expect(signOutKakaoSdk()).resolves.toBeUndefined();
  mockExtra = {};
  resetKakaoSdkForTest();
  await expect(signOutKakaoSdk()).resolves.toBeUndefined();
});
