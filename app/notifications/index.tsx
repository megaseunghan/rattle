/**
 * S20 알림 (확정 2026-12-03, 질문함 #31 A안 '두 칸'): 맨 위 '확인할 일'(홈 알림 카드와 같은 자료, 처리하면 사라짐)과
 * 아래 날짜별 '소식'(알림 이벤트, 밀거나 길게 눌러 지우기). 역할별 보이는 범위는 서버 규칙 그대로다.
 * 소식은 최근 50건을 먼저 보이고 '더 보기'로 이어 받는다(아키텍처 A3·RN P8, 2026-12-04).
 * 근무 알림(대타·급여 정정, 결원·대타 시안 M1): 직원 본인 알림은 내 근무 탭으로, 사장·점장 알림은 이 화면에서 읽음 처리만 한다.
 */
import { useMemo, useRef } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { router } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing, Type } from '../../constants/designTokens';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useNotificationList } from '../../lib/hooks/useNotifications';
import { isScheduleNotificationType, scheduleNotificationDestination } from '../../lib/services/notifications';
import { AppBar, EmptyState } from '../../lib/components/ui';
import { NotificationSwipeRow } from '../../lib/components/NotificationSwipeRow';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { GrayNotice } from '../../lib/components/notifications/GrayNotice';
import { CheckCard } from '../../lib/components/notifications/CheckCard';
import { useCheckItems } from '../../lib/components/notifications/useCheckItems';
import { groupByDay } from '../../lib/components/notifications/days';
import type { AppNotification } from '../../types';

export default function NotificationsScreen() {
  const { notifications, loading, error, unreadCount, refetch, markRead, markAllRead, dismiss, deletingId, hasMore, loadingMore, moreError, loadMore } = useNotificationList();
  const checks = useCheckItems(true);
  const { user, store, currentRole, storeRole, devPreviewMode } = useAuth();
  const scope = JSON.stringify([user?.id, store?.id, currentRole, devPreviewMode]);
  const deleting = useRef(false);
  const scrollGesture = useMemo(() => Gesture.Native(), []);
  const days = groupByDay(notifications);

  async function deleteNotification(id: string) {
    if (deleting.current || deletingId || devPreviewMode !== 'self') return false;
    deleting.current = true;
    try { return await dismiss(id); }
    finally { deleting.current = false; }
  }
  function open(n: AppNotification) {
    if (!n.is_read) void markRead(n.id);
    if (isScheduleNotificationType(n.type)) {
      // 대타 요청·수락·급여 정정 확인은 내 근무 탭 맨 위 카드에서 처리한다.
      if (scheduleNotificationDestination(n.type) === 'work') router.navigate({ pathname: '/(tabs)', params: { targetTab: 'work', homeScope: 'store' } } as never);
    }
    else if (n.category === 'board') { if (n.board_post_id) router.push({ pathname: '/board/[id]', params: { id: n.board_post_id } } as never); }
    else if (n.category === 'members') router.push('/settings/members');
    // 휴대폰 바꾸기 승인은 멤버 관리의 '출퇴근 휴대폰 변경'에서 한다(질문함 #48).
    else if (n.type === 'attendance_device_changed') { if (storeRole === 'owner' || storeRole === 'manager') router.push('/settings/members'); }
    else if (n.type === 'attendance_missing_checkout' || n.type === 'attendance_labor_failed') {
      if (storeRole === 'owner' || storeRole === 'manager') router.push({ pathname: '/payroll', params: n.attendance_work_date ? { month: n.attendance_work_date.slice(0, 7) } : {} });
      else if (n.type === 'attendance_missing_checkout' && n.attendance_punch_id) router.push({ pathname: '/attendance/correction', params: { punchId: n.attendance_punch_id } });
    }
  }

  const firstLoad = (loading && notifications.length === 0) || (checks.loading && checks.items.length === 0);
  const nothing = !firstLoad && !error && !checks.error && notifications.length === 0 && checks.items.length === 0;
  const refreshing = !firstLoad && loading;
  const allRead = unreadCount > 0 && <Pressable accessibilityRole="button" accessibilityLabel="모두 읽음" disabled={!!deletingId}
    accessibilityState={{ disabled: !!deletingId }} onPress={() => { void markAllRead(); }} style={({ pressed }) => [styles.allRead, pressed && styles.pressed]}>
    <Text style={styles.allReadText}>모두 읽음</Text>
  </Pressable>;

  return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
    <AppBar title="알림" onBack={() => router.back()} rightSlot={allRead || undefined} />
    <GestureDetector gesture={scrollGesture}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void refetch(); void checks.refetch(); }} />}>
      {firstLoad ? <LoadingSkeleton />
        : nothing ? <EmptyState icon="notifications-outline" title="새 알림이 없어요" description="확인할 일과 매장 소식이 생기면 여기 모여요." />
        : <>
          {checks.error && <GrayNotice text="확인할 일을 불러오지 못했어요." action="다시 시도" onPress={() => { void checks.refetch(); }} />}
          {checks.items.length > 0 && <View style={styles.section}>
            <View style={styles.capRow}>
              <Text accessibilityRole="header" style={styles.cap}>확인할 일</Text>
              <View style={styles.count}><Text style={styles.countText}>{checks.items.length}</Text></View>
            </View>
            <View style={styles.checks}>{checks.items.map(item => <CheckCard key={item.key} item={item} />)}</View>
          </View>}
          {error && <GrayNotice text={error} action="다시 시도" onPress={() => { void refetch(); }} />}
          {days.length > 0 && <View style={styles.section}>
            <Text accessibilityRole="header" style={styles.cap}>소식</Text>
            {days.map(day => <View key={`${scope}:${day.key}`} style={styles.dayGroup}>
              <Text style={styles.day}>{day.label}</Text>
              <View style={styles.list}>{day.items.map((n, index) => <View key={`${scope}:${n.id}`} style={index > 0 && styles.divider}>
                <NotificationSwipeRow item={n} disabled={!!deletingId} onDeleteRequest={() => deleteNotification(n.id)} scrollGesture={scrollGesture} onPress={() => open(n)} />
              </View>)}</View>
            </View>)}
            {moreError && <GrayNotice text={moreError} action="다시 시도" onPress={() => { void loadMore(); }} />}
            {hasMore && !moreError && <Pressable accessibilityRole="button" accessibilityLabel="지난 소식 더 보기" disabled={loadingMore}
              accessibilityState={{ disabled: loadingMore, busy: loadingMore }} onPress={() => { void loadMore(); }}
              style={({ pressed }) => [styles.more, pressed && styles.pressed]}>
              <Text style={styles.moreText}>{loadingMore ? '불러오는 중…' : '지난 소식 더 보기'}</Text>
            </Pressable>}
          </View>}
          {(days.length > 0 || checks.items.length > 0) && <Text style={styles.foot}>
            {days.length > 0 ? '소식은 왼쪽으로 밀면 지울 수 있어요.\n' : ''}확인할 일은 처리하면 사라져요.
          </Text>}
        </>}
    </ScrollView></GestureDetector>
    {checks.sheet}
  </SafeAreaView>;
}

function LoadingSkeleton() {
  return <SkeletonGroup label="알림 불러오는 중" style={styles.section}>
    <Skeleton width={72} height={13} radius={6} />
    <View style={styles.skeletonCard}><Skeleton width="72%" height={16} /><Skeleton width="48%" height={13} /></View>
    <Skeleton width={40} height={13} radius={6} style={styles.skeletonCap} />
    <View style={styles.list}>{[0, 1, 2].map(i => <View key={i} style={[styles.skeletonRow, i > 0 && styles.divider]}>
      <Skeleton width={36} height={36} radius={12} />
      <View style={styles.skeletonText}><Skeleton width={i % 2 ? '60%' : '78%'} height={15} /><Skeleton width="90%" height={13} /><Skeleton width="30%" height={11} /></View>
    </View>)}</View>
  </SkeletonGroup>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  scroll: { paddingHorizontal: Spacing.screenX, paddingTop: 8, paddingBottom: 40, gap: 16 },
  section: { gap: 8 },
  capRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cap: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.gray500, paddingHorizontal: 4 },
  count: { borderRadius: 8, backgroundColor: Colors.bg, paddingHorizontal: 8, paddingVertical: 2 },
  countText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.action },
  checks: { gap: 8 },
  dayGroup: { gap: 6 },
  day: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.gray500, paddingHorizontal: 4, paddingTop: 2 },
  list: { backgroundColor: Colors.white, borderRadius: 20, overflow: 'hidden' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  foot: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 19, color: Colors.gray500, textAlign: 'center' },
  allRead: { minHeight: 44, paddingLeft: 12, justifyContent: 'center' },
  allReadText: { color: Colors.action, fontSize: Type.sm, fontFamily: Fonts.wantedSemiBold },
  pressed: { opacity: 0.65 },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: Colors.white },
  moreText: { color: Colors.action, fontSize: Type.sm, fontFamily: Fonts.wantedSemiBold },
  skeletonCard: { backgroundColor: Colors.white, borderRadius: 16, padding: 16, gap: 8 },
  skeletonCap: { marginTop: 8 },
  skeletonRow: { flexDirection: 'row', gap: 12, padding: 14, minHeight: 76 },
  skeletonText: { flex: 1, gap: 6 },
});
