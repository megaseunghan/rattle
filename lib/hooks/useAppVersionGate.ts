import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import * as Updates from 'expo-updates';
import { fetchAppVersionRequirement, isRuntimeBelowMinimum } from '../services/appVersion';

export type AppVersionGate = { status: 'ok' } | { status: 'update_required'; storeUrl: string };

/**
 * 앱 시작 때 한 번 서버 최소 runtimeVersion과 이 빌드의 값을 비교한다(로그인 전에도 동작).
 * 조회에 실패하거나 값을 해석하지 못하면 막지 않는다(fail open): 서버 장애·통신 끊김 때 멀쩡한 앱까지 못 쓰게 되는 것이
 * 옛 빌드를 잠깐 더 쓰게 두는 것보다 피해가 크고, 옛 빌드는 다음 실행 때 다시 확인된다.
 * 개발 실행(Updates 꺼짐)과 웹은 확인하지 않는다.
 */
export function useAppVersionGate(): AppVersionGate {
  const [gate, setGate] = useState<AppVersionGate>({ status: 'ok' });
  useEffect(() => {
    const platform = Platform.OS;
    const runtime = Updates.runtimeVersion;
    if (!Updates.isEnabled || !runtime || (platform !== 'ios' && platform !== 'android')) return;
    let active = true;
    fetchAppVersionRequirement(platform)
      .then(requirement => {
        if (active && requirement && isRuntimeBelowMinimum(runtime, requirement.minRuntimeVersion)) {
          setGate({ status: 'update_required', storeUrl: requirement.storeUrl });
        }
      })
      .catch(() => { /* fail open: 위 주석 */ });
    return () => { active = false; };
  }, []);
  return gate;
}
