import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';
import { getPushPermission, requestPushPermission, syncPushToken, type PushPermission } from './pushNotifications';

export interface PushPermissionState {
  /** 아직 모르면 null */
  permission: PushPermission | null;
  /** 'undetermined'면 OS 창을 띄우고, 'denied'면 OS 설정 앱을 연다. 끝나면 다시 읽고 허용이면 토큰 등록. */
  enable: () => Promise<void>;
}

/** 알림 설정 화면용. 화면에 들어올 때와 앱이 다시 앞으로 올 때 상태를 다시 읽는다. */
export function usePushPermission(): PushPermissionState {
  const [permission, setPermission] = useState<PushPermission | null>(null);
  const mounted = useRef(true);

  const show = useCallback((next: PushPermission) => {
    if (mounted.current) setPermission(next);
    return next;
  }, []);

  useEffect(() => {
    mounted.current = true;
    void getPushPermission().then(show);
    // OS 설정 앱에서 허용하고 돌아오면 여기서 다시 읽고 토큰을 등록한다.
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') return;
      void getPushPermission().then(next => { if (show(next) === 'granted') void syncPushToken(); });
    });
    return () => { mounted.current = false; subscription.remove(); };
  }, [show]);

  const enable = useCallback(async () => {
    const current = show(await getPushPermission());
    if (current === 'denied') {
      try { await Linking.openSettings(); } catch { /* 설정 앱을 열지 못하면 상태는 그대로다. */ }
      return;
    }
    const next = current === 'undetermined' ? show(await requestPushPermission()) : current;
    if (next === 'granted') void syncPushToken();
  }, [show]);

  return { permission, enable };
}
