/**
 * 알림 배지와 알림 목록(아키텍처 A3·RN P8, 2026-12-04).
 * - 배지(useNotifications): 안 읽은 수만 센다(행을 받지 않음). 화면이 보이는 동안 5분마다, 앱이 앞으로 올 때 바로 다시 센다.
 * - 목록(useNotificationList, S20 알림 화면): 최근 50건을 받고 '더 보기'로 이어 받는다. 화면에 들어올 때·앱이 앞으로 올 때 첫 쪽을 다시 받는다.
 * 두 조회는 같은 조건(내 설정·권한·본인이 지운 알림)을 서버 필터로 건다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useAuth } from '../contexts/AuthContext';
import {
  countUnreadNotifications, dismissNotification, getNotificationPage, getNotificationPreferences, markAllNotificationsRead,
  markNotificationRead, NotificationAudience, NotificationPage, preferencesOrDefault,
} from '../services/notifications';
import { AppNotification } from '../../types';
import { queryClient, queryKeys, useQueryScope, isAccessDenied } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import { getErrorMessage } from '../utils/error';
import { subscribeNotificationPolling } from '../query/notificationPolling';

const READ_STALE_MS = 15_000;
/** 첫 쪽을 새로 받을 때마다 바뀌는 표식. '더 보기' 응답이 늦게 와도 새로 받은 목록에는 붙이지 않는다. */
type ListData = NotificationPage & { generation: number };
let listGeneration = 0;
type Keys = ReturnType<typeof notificationKeys>;
function notificationKeys(scope: string, storeId: string) {
  return {
    list: queryKeys.store(scope, storeId, 'notifications', 'list'),
    unread: queryKeys.store(scope, storeId, 'notifications', 'unread'),
    // 알림 설정 화면(useNotificationSettings)과 같은 키: 설정을 바꾸면 바로 같은 값을 쓴다.
    preferences: queryKeys.store(scope, storeId, 'notifications', 'preferences'),
  };
}

function useNotificationContext() {
  const { store, user, canManageStore, canReadFinancials, devPreviewMode } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id ?? '';
  const userId = user?.id ?? '';
  const keys = useMemo(() => notificationKeys(scope, storeId), [scope, storeId]);
  const audience = useCallback(async (): Promise<NotificationAudience> => {
    const preferences = await queryClient.fetchQuery({
      queryKey: keys.preferences, queryFn: () => getNotificationPreferences(storeId, userId), staleTime: STALE_TIME.config,
    }).catch(preferencesOrDefault);
    return { allowFinancial: canReadFinancials, canManageStore, preferences };
  }, [keys.preferences, storeId, userId, canReadFinancials, canManageStore]);
  return { storeId, userId, scopeId: `${scope}:${storeId}`, keys, audience, canManageStore, canReadFinancials, devPreviewMode, ready: !!storeId && !!userId };
}

const activeLifecycle = {
  isActive: () => AppState.currentState === 'active',
  subscribeActive: (callback: () => void) => {
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') callback(); });
    return () => subscription.remove();
  },
};

/** 탭·앱바 배지. 이름은 예전 그대로 두어 탭 화면들이 고치지 않고 쓴다. */
export function useNotifications(): { unreadCount: number; refetch: () => Promise<void> } {
  const { storeId, scopeId, keys, audience, ready } = useNotificationContext();
  const query = useQuery({ queryKey: keys.unread, queryFn: async () => countUnreadNotifications(storeId, await audience()), enabled: false }, queryClient);
  const load = useCallback(async (force: boolean) => {
    if (!ready) return;
    try {
      await queryClient.fetchQuery({ queryKey: keys.unread, queryFn: async () => countUnreadNotifications(storeId, await audience()), staleTime: force ? 0 : READ_STALE_MS });
    } catch { /* The query error hides the badge below. */ }
  }, [ready, storeId, audience, keys.unread]);
  const refetch = useCallback(() => load(true), [load]);
  // Only focused subscribers start reads; sharing a query does not create more timers.
  useFocusEffect(useCallback(() => {
    if (!ready) return;
    return subscribeNotificationPolling(`${scopeId}:unread`, () => load(false), activeLifecycle);
  }, [ready, scopeId, load]));
  const unreadCount = !ready || isAccessDenied(query.error) ? 0 : query.data ?? 0;
  return { unreadCount, refetch };
}

function adjustUnread(keys: Keys, change: (count: number) => number) {
  queryClient.setQueryData<number>(keys.unread, count => (count == null ? count : Math.max(0, change(count))));
}

/** S20 알림 화면 목록. 읽음·삭제는 목록과 배지 캐시를 함께 고친다. */
export function useNotificationList() {
  const { storeId, userId, scopeId, keys, audience, canManageStore, canReadFinancials, devPreviewMode, ready } = useNotificationContext();
  const { unreadCount, refetch: refetchUnread } = useNotifications();
  const scopeRef = useRef(scopeId);
  scopeRef.current = scopeId;
  useEffect(() => () => { scopeRef.current = ''; }, []);
  const removing = useRef(new Set<string>());
  const [deleting, setDeleting] = useState<{ scope: string; id: string } | null>(null);
  const [writeError, setWriteError] = useState<{ scope: string; message: string } | null>(null);
  const [more, setMore] = useState<{ scope: string; status: 'loading' | 'failed' } | null>(null);
  const firstPage = useCallback(async (): Promise<ListData> => ({ ...(await getNotificationPage(storeId, await audience())), generation: ++listGeneration }), [storeId, audience]);
  const query = useQuery({ queryKey: keys.list, queryFn: firstPage, enabled: false }, queryClient);
  const load = useCallback(async (force: boolean) => {
    if (!ready) return;
    try { await queryClient.fetchQuery({ queryKey: keys.list, queryFn: firstPage, staleTime: force ? 0 : READ_STALE_MS }); }
    catch { /* The query error is displayed below. */ }
  }, [ready, keys.list, firstPage]);
  const refetch = useCallback(async () => { await Promise.all([load(true), refetchUnread()]); }, [load, refetchUnread]);
  useFocusEffect(useCallback(() => {
    if (!ready) return;
    void load(false);
    return activeLifecycle.subscribeActive(() => { void load(false); });
  }, [ready, load]));

  const loadMore = useCallback(async () => {
    const forScope = scopeId;
    const current = queryClient.getQueryData<ListData>(keys.list);
    if (!ready || !current?.hasMore || query.isFetching || (more?.scope === forScope && more.status === 'loading')) return;
    setMore({ scope: forScope, status: 'loading' });
    try {
      const page = await getNotificationPage(storeId, await audience(), current.nextOffset);
      if (scopeRef.current !== forScope) return;
      queryClient.setQueryData<ListData>(keys.list, prev => {
        // 그사이 첫 쪽을 다시 받았거나 다른 '더 보기'가 붙었으면 이어 붙이지 않는다(다음 '더 보기'가 새 위치에서 시작).
        if (!prev || prev.generation !== current.generation || prev.nextOffset !== current.nextOffset) return prev;
        const seen = new Set(prev.items.map(n => n.id));
        return { ...prev, items: [...prev.items, ...page.items.filter(n => !seen.has(n.id))], hasMore: page.hasMore, nextOffset: page.nextOffset };
      });
      setMore(null);
    } catch {
      if (scopeRef.current === forScope) setMore({ scope: forScope, status: 'failed' });
    }
  }, [scopeId, keys.list, ready, query.isFetching, more, storeId, audience]);

  const settle = useCallback(async () => {
    await queryClient.cancelQueries({ queryKey: keys.list, exact: true });
    await queryClient.cancelQueries({ queryKey: keys.unread, exact: true });
  }, [keys.list, keys.unread]);
  const changeRead = useCallback(async (id?: string) => {
    if (!ready || devPreviewMode !== 'self' || scopeRef.current !== scopeId) return;
    try {
      const wasUnread = !!id && queryClient.getQueryData<ListData>(keys.list)?.items.some(n => n.id === id && !n.is_read);
      if (id) await markNotificationRead(id);
      else await markAllNotificationsRead(storeId);
      if (scopeRef.current !== scopeId) return;
      // Discard a GET started before this write, then publish to every observer.
      await settle();
      if (scopeRef.current !== scopeId) return;
      queryClient.setQueryData<ListData>(keys.list, page => page && { ...page, items: page.items.map(n => !id || n.id === id ? { ...n, is_read: true } : n) });
      if (!id) queryClient.setQueryData<number>(keys.unread, 0);
      else if (wasUnread) { adjustUnread(keys, count => count - 1); void refetchUnread(); }
      setWriteError(null);
    } catch {
      if (scopeRef.current === scopeId) setWriteError({ scope: scopeId, message: '알림을 읽음으로 바꾸지 못했어요. 다시 시도해주세요.' });
    }
  }, [ready, devPreviewMode, scopeId, keys, storeId, settle, refetchUnread]);
  const dismiss = useCallback(async (id: string) => {
    if (!ready || devPreviewMode !== 'self' || scopeRef.current !== scopeId) return false;
    const notice = queryClient.getQueryData<ListData>(keys.list)?.items.find(n => n.id === id);
    if (!notice || (notice.category === 'members' && !canManageStore) || (!canReadFinancials && ['sales', 'profit'].includes(notice.category))) return false;
    const request = `${scopeId}:${id}`;
    if (removing.current.has(request)) return false;
    removing.current.add(request); setDeleting({ scope: scopeId, id });
    try {
      await dismissNotification(storeId, userId, id);
      if (scopeRef.current !== scopeId) return false;
      await settle();
      if (scopeRef.current !== scopeId) return false;
      queryClient.setQueryData<ListData>(keys.list, page => page && {
        ...page, items: page.items.filter(n => n.id !== id), nextOffset: Math.max(0, page.nextOffset - (page.items.some(n => n.id === id) ? 1 : 0)),
      });
      // 바로 1을 빼 보여 주고, 그사이 끝난 배지 조회가 이미 반영했을 수 있으니 서버에서 다시 센다.
      if (!notice.is_read) { adjustUnread(keys, count => count - 1); void refetchUnread(); }
      setWriteError(null); return true;
    } catch (error) {
      if (scopeRef.current === scopeId) setWriteError({ scope: scopeId, message: getErrorMessage(error, '알림을 삭제하지 못했어요. 목록은 유지했어요.') });
      return false;
    } finally {
      removing.current.delete(request);
      if (scopeRef.current === scopeId) setDeleting(null);
    }
  }, [ready, devPreviewMode, scopeId, keys, canManageStore, canReadFinancials, storeId, userId, settle, refetchUnread]);
  const markRead = useCallback((id: string) => changeRead(id), [changeRead]);
  const markAllRead = useCallback(() => changeRead(), [changeRead]);
  const visible = !ready || isAccessDenied(query.error) ? null : query.data;
  const notifications = (visible?.items ?? [])
    .filter(n => (n.category !== 'members' || canManageStore) && (canReadFinancials || !['sales', 'profit'].includes(n.category)));
  const moreState = more?.scope === scopeId ? more.status : null;
  // 배지 조회가 실패해도 목록에 안 읽은 알림이 보이면 '모두 읽음'을 띄운다.
  const shownUnread = Math.max(unreadCount, notifications.filter(n => !n.is_read).length);
  return { notifications, loading: query.isFetching,
    error: writeError?.scope === scopeId ? writeError.message : query.error ? '알림을 불러오지 못했어요. 다시 시도해주세요.' : null,
    hasMore: !!visible?.hasMore, loadingMore: moreState === 'loading', moreError: moreState === 'failed' ? '알림을 더 불러오지 못했어요.' : null, loadMore,
    dismiss, deletingId: deleting?.scope === scopeId ? deleting.id : null,
    unreadCount: shownUnread, refetch, markRead, markAllRead };
}
