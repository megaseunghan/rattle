/**
 * 카카오 네이티브 로그인(2026-12-04): 카카오 SDK로 ID 토큰을 받아 Supabase `signInWithIdToken`으로 세션을 만든다.
 * 웹 OAuth와 달리 동의 화면에 Supabase 주소가 보이지 않는다.
 *
 * - nonce: 카카오에는 SHA-256 hex, Supabase에는 원문을 보낸다(Apple과 같은 방식). Supabase가 토큰의 nonce와 대조한다.
 * - 웹으로 가입한 계정과 같은 카카오 앱이므로 회원번호(sub)가 같아 Supabase가 기존 계정에 이어 준다.
 *   Supabase 카카오 Client ID 칸에 'REST 키,네이티브 앱 키'가 모두 있어야 이 토큰(aud=네이티브 앱 키)을 받는다.
 * - 탈퇴 시 카카오 연결 끊기는 서버(`delete-account`·`account-unlink-retry`)가 맡는다. 앱에서 unlink하지 않는다.
 */
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import { supabase } from '../supabase';
import { UserFacingError } from '../utils/error';

/** 사용자가 카카오 창을 닫았거나(Cancelled) 동의 화면에서 취소한(AccessDenied) 경우의 SDK 오류 코드 */
const KAKAO_CANCEL_CODES = new Set(['Cancelled', 'AccessDenied']);
/** 카카오 네이티브 앱 키 모양(32자리 hex). 자리표시자·키 해시 같은 잘못된 값으로 SDK를 초기화하지 않는다. */
const NATIVE_APP_KEY_PATTERN = /^[0-9a-f]{32}$/;

let sdkReady: Promise<void> | null = null;

// 카카오 네이티브 모듈은 불러오는 순간 네이티브 쪽을 찾는다. 앱 시작 때가 아니라 카카오를 쓸 때만 불러와,
// 모듈이 없는 옛 개발 빌드에서도 앱 전체가 아니라 카카오 로그인만 실패하게 한다.
const loadKakaoCore = () => require('@react-native-kakao/core') as typeof import('@react-native-kakao/core');
const loadKakaoUser = () => require('@react-native-kakao/user') as typeof import('@react-native-kakao/user');

function getNativeAppKey(): string {
  const key = Constants.expoConfig?.extra?.kakaoNativeAppKey;
  if (typeof key !== 'string' || !NATIVE_APP_KEY_PATTERN.test(key)) {
    throw new UserFacingError('카카오 로그인을 준비하지 못했어요. 앱을 업데이트한 뒤 다시 시도해 주세요.');
  }
  return key;
}

/** 앱 실행 중 한 번만 초기화한다. 실패하면 다음 시도에서 다시 초기화한다. */
function ensureKakaoSdk(): Promise<void> {
  if (!sdkReady) {
    const pending = Promise.resolve().then(async () => {
      const appKey = getNativeAppKey();
      const { initializeKakaoSDK } = loadKakaoCore();
      await initializeKakaoSDK(appKey);
    });
    sdkReady = pending;
    pending.catch(() => { if (sdkReady === pending) sdkReady = null; });
  }
  return sdkReady;
}

function errorCode(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : 'unknown';
}

/** 실패 원인 구분용으로 오류 코드만 남긴다(토큰·메시지 원문은 남기지 않는다). */
function warnKakaoFailure(error: unknown): void {
  console.warn('kakao_login_failed', errorCode(error));
}

/** false는 사용자가 카카오 창을 닫은 경우다. 오류와 구분한다. */
export async function signInWithKakaoNative(): Promise<boolean> {
  let idToken: string | undefined;
  let nonce: string;
  try {
    await ensureKakaoSdk();
    const { login } = loadKakaoUser();
    nonce = Crypto.randomUUID();
    const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, nonce);
    // 카카오톡이 있으면 카카오톡으로, 없거나 실패하면 카카오계정 화면으로 SDK가 알아서 넘긴다.
    ({ idToken } = await login({ nonce: hashedNonce }));
  } catch (error) {
    if (KAKAO_CANCEL_CODES.has(errorCode(error))) return false;
    warnKakaoFailure(error);
    throw error;
  }
  // ID 토큰은 카카오 콘솔의 OpenID Connect가 켜져 있어야 나온다.
  if (!idToken) {
    warnKakaoFailure({ code: 'missing_id_token' });
    throw new UserFacingError('카카오 로그인을 마치지 못했어요. 다시 시도해 주세요.');
  }
  const { error } = await supabase.auth.signInWithIdToken({ provider: 'kakao', token: idToken, nonce });
  if (error) {
    warnKakaoFailure(error);
    throw error;
  }
  return true;
}

/** Rattle 로그아웃 때 기기에 남은 카카오 SDK 토큰도 지운다. 실패해도 로그아웃을 막지 않는다. */
export async function signOutKakaoSdk(): Promise<void> {
  try {
    await ensureKakaoSdk();
    const { logout } = loadKakaoUser();
    await logout();
  } catch {
    // 카카오 토큰이 없거나(웹 로그인 계정 등) SDK를 준비하지 못해도 Rattle 로그아웃은 이미 진행됐다.
  }
}

/** 테스트 전용: 초기화 상태를 비운다. */
export function resetKakaoSdkForTest(): void {
  sdkReady = null;
}
