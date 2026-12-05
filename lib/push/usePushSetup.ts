import { useEffect, useState } from 'react';
import { useRouter, useSegments } from 'expo-router';
import { useAuth } from '../contexts/AuthContext';
import { configurePushHandling, subscribePushTaps, syncPushToken, type PushTapData } from './pushNotifications';
import { scheduleNotificationDestination } from '../services/notifications';

/**
 * ApplicationRoot에 한 번 붙인다(매장폰은 ApplicationRoot를 불러오지 않으므로 푸시를 쓰지 않는다).
 * (1) 앱이 켜져 있을 때 온 알림 표시와 Android 채널 준비
 * (2) 로그인돼 있고 이미 허용이면 토큰 등록 — 권한 창은 띄우지 않는다
 * (3) 알림을 누르면 그 매장으로 바꾼 뒤 이동. 게시판은 글 상세(`/board/<postId>`), 근무(대타·급여 정정)는 직원 알림이면
 *     내 근무 탭(`targetTab: 'work'`), 사장·점장 알림이면 알림 화면. 내 매장 목록에 없는 매장이면 무시한다.
 */
export function usePushSetup(): void {
  const { user, store, stores, storesLoaded, loading, switchStore } = useAuth();
  const router = useRouter();
  const segments = useSegments();
  const userId = user?.id ?? null;
  // 로그인·매장 준비 전에 눌린 알림 한 건은 준비될 때까지 들고 있는다.
  const [pendingTap, setPendingTap] = useState<PushTapData | null>(null);

  useEffect(() => {
    configurePushHandling();
    return subscribePushTaps(setPendingTap);
  }, []);

  useEffect(() => {
    if (userId) void syncPushToken();
  }, [userId]);

  // 로그인 화면에 있는 동안은 RootNavigator가 곧 홈으로 바꾼다(router.replace). 그 전에 이동하면 글 화면이 덮인다.
  const leavingAuth = segments[0] === '(auth)' && !segments.includes('select-store') && !segments.includes('join-store');
  const ready = !loading && !!userId && storesLoaded && !!store && !leavingAuth;

  useEffect(() => {
    if (!pendingTap || !ready || !store) return;
    const tap = pendingTap;
    setPendingTap(null);
    if (!stores.some(item => item.id === tap.storeId)) return;
    void (async () => {
      try {
        if (store.id !== tap.storeId) await switchStore(tap.storeId);
        if (tap.type === 'board') {
          if (tap.postId) router.push({ pathname: '/board/[id]', params: { id: tap.postId } });
        } else if (scheduleNotificationDestination(tap.kind) === 'work') {
          router.navigate({ pathname: '/(tabs)', params: { targetTab: 'work', homeScope: 'store' } });
        } else {
          router.push('/notifications');
        }
      } catch { /* 매장을 바꾸지 못하면 이동하지 않는다. */ }
    })();
  }, [pendingTap, ready, store, stores, switchStore, router]);
}
