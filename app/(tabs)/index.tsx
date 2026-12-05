import { scheduleIdleTask } from '../../lib/utils/scheduleIdleTask';
/* S04 매장 홈 · 2026-11-27 확정 시안: 알림 → 출퇴근 → 근무표 → 오늘 할 일 → 손익.
 * 사장·점장 알림에는 처리 전 스케줄 변경 신청 카드가 맨 위에 온다(근무표 편집 SCHED, 2026-12-01 Q4).
 * 그다음 출퇴근 정정 요청 카드 → 승인·반려 시트(내 근무 매장판에서 옮김, 2026-12-04 확정 시안).
 * 맨 아래 '내 근무' 바로가기는 하단 '내 근무' 탭이 생겨 뺐다(사용자 결정 2026-12-01, 기능 후보 F8). */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Text, StyleSheet, ScrollView, RefreshControl, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors } from '../../constants/colors';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useEmployees } from '../../lib/hooks/useEmployees';
import { DailyOperationsHome } from '../../lib/components/DailyOperationsHome';
import { homeFinancialAccess } from '../../lib/utils/homeWorkflow';
import { useNotifications } from '../../lib/hooks/useNotifications';
import { useTossSync } from '../../lib/hooks/useTossSync';
import { useTabPager } from '../../lib/contexts/TabPagerContext';
import { openSection } from '../../lib/navigation/sections';
import { useStoreFillPrompt } from '../../lib/hooks/useStoreFillPrompt';
import { resolveSelfEmployee, resolveSelfEmployeeId } from '../../lib/utils/resolveSelfEmployee';
import { HomeAttendanceCard } from '../../lib/components/HomeAttendanceCard';
import { HomeAlertStack } from '../../lib/components/home/alerts/HomeAlertStack';
import { HomeWeekSchedule } from '../../lib/components/home/schedule/HomeWeekSchedule';
import { HomeProfitSection } from '../../lib/components/home/profit/HomeProfitSection';
import { HomeGreeting } from '../../lib/components/home/HomeGreeting';
import { HomeFillPromptSheet, fillAlertCards } from '../../lib/components/home/HomeFillPrompt';
import { scheduleRequestCards } from '../../lib/components/home/alerts/scheduleRequestCard';
import { usePendingScheduleRequestCount } from '../../lib/hooks/usePendingScheduleRequestCount';
import { useRefreshOnReturn } from '../../lib/query/useRefreshOnReturn';
import { useCorrectionInbox } from '../../lib/components/work/store/CorrectionInbox';
import { useBoardSummary } from '../../lib/hooks/useBoard';
import { boardNoticeCards } from '../../lib/components/home/alerts/boardNoticeCard';
import { HomePushPrompt } from '../../lib/components/home/HomePushPrompt';

/** 홈이 보여주는 자료. 스택 화면에서 돌아오면 이 중 오래된 활성 쿼리만 다시 받는다. */
const HOME_SCREEN_DOMAINS = ['board', 'home-workflow', 'cleaning', 'attendance-punches', 'attendance-corrections', 'schedule', 'home-alerts', 'financial', 'employees'] as const;
/** 펼친 알림 아래로 이만큼 내려가면 자동으로 접는다(확정 시안과 같은 기준). */
const FOLD_OFFSET = 60;

/** 펼친 알림을 스크롤로 지나치면 접고, 줄어든 높이만큼 스크롤 위치를 보정한다. */
function useAlertAutoFold(identity: string) {
  const scrollRef = useRef<ScrollView>(null);
  const scrollY = useRef(0);
  const layout = useRef({ y: 0, height: 0 });
  const folding = useRef<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => { setExpanded(false); }, [identity]);
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = event.nativeEvent.contentOffset.y;
    scrollY.current = y;
    if (expanded && folding.current == null && y > layout.current.y + layout.current.height * 0.6 - FOLD_OFFSET) {
      folding.current = layout.current.height;
      setExpanded(false);
    }
  }, [expanded]);
  const onAlertLayout = useCallback((event: LayoutChangeEvent) => {
    const { y, height } = event.nativeEvent.layout;
    layout.current = { y, height };
    if (folding.current == null) return;
    const shrink = folding.current - height;
    folding.current = null;
    if (shrink > 0 && scrollY.current > 0) scrollRef.current?.scrollTo({ y: Math.max(0, scrollY.current - shrink), animated: false });
  }, []);
  return { scrollRef, expanded, setExpanded, onScroll, onAlertLayout };
}

export function HomeScreen({ active = true }: { active?: boolean }) {
  const { store, user, storeRole, canManageStore, devPreviewEmployeeId, canReadFinancials, access, realRole, devPreviewMode } = useAuth();
  // 관리자 미리보기(직원 화면 보기) 중에는 관리 카드(정정 요청)를 받지 않는다.
  const managing = canManageStore && !(realRole === 'admin' && devPreviewMode !== 'self');
  const { innerGestureActive } = useTabPager();
  const { refetch: refetchNotifications } = useNotifications();
  const { employees, refetch: refetchEmp } = useEmployees();
  const fillPrompt = useStoreFillPrompt(store?.id ?? null, { active });
  const scheduleRequests = usePendingScheduleRequestCount(active);
  const corrections = useCorrectionInbox(active && managing);
  // 꼭 확인할 공지가 있을 때만 알림 카드 맨 위에 한 장(게시판 A안, 2026-12-05).
  const board = useBoardSummary(active);

  const today = new Date();
  const { todaySales, loadTodaySales, autoSyncOnForeground } = useTossSync();
  // 로그인 본인에 연결된 직원 → 출퇴근·내 근무(관리자 테스트 미리보기 시엔 선택된 직원)
  const myEmployee = resolveSelfEmployee(employees, user?.id, devPreviewEmployeeId);
  // 출퇴근 조회는 직원 목록·시급을 기다리지 않고 권한 응답의 본인 직원 ID로 바로 시작한다.
  const myEmployeeId = resolveSelfEmployeeId(access?.employee_id, devPreviewEmployeeId, employees);
  const fold = useAlertAutoFold(`${store?.id}:${user?.id}`);

  const [refreshing, setRefreshing] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  async function loadAll(force = false) {
    await Promise.all([
      // 직원 목록은 useEmployees(useQuery, 30분)가 자동으로 받는다. 당겨서 새로고침에서만 강제로 다시 받는다.
      ...(force ? [refetchEmp(true)] : []),
      ...(force ? [refetchNotifications()] : []),
      ...(force && canManageStore ? [scheduleRequests.refetch().catch(() => undefined)] : []),
      ...(force && managing ? [corrections.refetch().catch(() => undefined)] : []),
      ...(force ? [board.refetch().catch(() => undefined)] : []),
      ...(canManageStore ? [loadTodaySales(force)] : []),
    ]);
  }

  async function onRefresh() {
    setRefreshing(true);
    // 각 칸(알림·출퇴근·근무표·할 일·손익)은 refreshKey가 바뀌면 재사용 시간과 무관하게 다시 받는다.
    setRefreshKey(value => value + 1);
    try { await loadAll(true); } finally { setRefreshing(false); }
  }

  useEffect(() => {
    if (!active) return;
    return scheduleIdleTask(() => { void loadAll(); });
  }, [active, refetchEmp, refetchNotifications, loadTodaySales, canManageStore]);

  // Returning from another tab is also a refresh opportunity while AppState stays
  // active. The shared coordinator deduplicates this with root foreground sync.
  useEffect(() => {
    if (active) void autoSyncOnForeground();
  }, [active, autoSyncOnForeground]);

  useRefreshOnReturn({ active, storeId: store?.id, domains: HOME_SCREEN_DOMAINS });

  const monthLabel = `${today.getFullYear()}년 ${today.getMonth() + 1}월`;

  return (
    <SafeAreaView style={styles.container} edges={['left', 'right']}>
      <ScrollView keyboardShouldPersistTaps="handled"
        ref={fold.scrollRef}
        scrollEnabled={!innerGestureActive}
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        onScroll={fold.onScroll}
        scrollEventThrottle={32}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}
      >
        {/* 매장 근무가 없으면(연결된 직원 기록 없음) 출퇴근 칸 대신 알림 위 인사말(S04 확정 시안). */}
        {!myEmployeeId && <HomeGreeting />}
        <HomeAlertStack active={active} refreshKey={refreshKey} todaySales={todaySales} financial={canManageStore}
          expanded={fold.expanded} onExpandedChange={fold.setExpanded} leadingCards={[...boardNoticeCards(board.summary), ...scheduleRequestCards(scheduleRequests.count), ...(managing ? corrections.cards : []), ...fillAlertCards(fillPrompt)]} onLayout={fold.onAlertLayout} />
        <HomePushPrompt />
        {!!myEmployeeId && <HomeAttendanceCard employeeId={myEmployeeId} employee={myEmployee} active={active} refreshKey={refreshKey} />}
        <HomeWeekSchedule active={active} refreshKey={refreshKey} />
        <DailyOperationsHome active={active} refreshKey={refreshKey} isAdmin={canManageStore}
          {...homeFinancialAccess({ canReadFinancials, canManageStore, storeRole })} />
        {canReadFinancials && <HomeProfitSection key={`${store?.id}-${user?.id}-${canManageStore}`} active={active} refreshKey={refreshKey}
          onOpenPayroll={() => openSection('payroll')} />}
        <Text style={styles.footerCaption}>{store?.name ?? ''} · {monthLabel}</Text>
      </ScrollView>
      <HomeFillPromptSheet prompt={fillPrompt} />
      {managing && corrections.sheet}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  scroll: { paddingHorizontal: 20, paddingTop: 8, gap: 14, paddingBottom: 100 },
  footerCaption: { fontSize: 12, fontWeight: '500', color: Colors.gray500, textAlign: 'center' },
});
export default HomeScreen;
