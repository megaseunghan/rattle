/* design-system: DESIGN.md 「탭 구조·주요 화면 시안 확정 · 2026-11-30」 매출 S25 B안 — 달력 먼저, 날짜를 눌러 하루 시트.
 * 상단 바 '매장 › 매출'(SectionShell), 본문 큰 제목 없음, 맨 위 작은 ‹ 11월 › + 글자 탭 '달력 | 목록', 상단 바 +·추가 버튼 없음.
 * POS 연결 확인·자동 받기·영업일 집계는 예전 화면 그대로다. 입력·수정·삭제는 사장·점장·정규직, 파트타이머는 보기만(서버 RLS도 같은 기준). */
import { useState, useCallback, useRef, useEffect, useContext } from 'react';
import { View, Text, StyleSheet, ScrollView, Alert, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { SectionShell } from '../../lib/components/section/SectionShell';
import { GlassBackdrop } from '../../lib/components/GlassBackdrop';
import { getErrorMessage } from '../../lib/utils/error';
import { useTossSync } from '../../lib/hooks/useTossSync';
import { usePosAnalytics } from '../../lib/hooks/usePosAnalytics';
import { useAuth } from '../../lib/contexts/AuthContext';
import { queryClient, queryKeys, useQueryScope, isAccessDenied } from '../../lib/query';
import { STALE_TIME } from '../../lib/query/staleTimes';
import { useRefreshOnReturn } from '../../lib/query/useRefreshOnReturn';
import { getStoreDetails } from '../../lib/services/stores';
import { useManualSales } from '../../lib/hooks/useManualSales';
import { getAutoSyncRange, getBusinessDayRange } from '../../lib/services/posAnalytics';
import { TabPagerContext } from '../../lib/contexts/TabPagerContext';
import { canGoNextMonth, formatMonthLabel, kstDate, shiftMonth } from '../../lib/calendar/monthGrid';
import { kstDateOf } from '../../lib/work/dates';
import { LedgerMonthBar } from '../../lib/components/ledger/LedgerMonthBar';
import { LedgerSummaryCard } from '../../lib/components/ledger/LedgerSummaryCard';
import { AmountCalendar } from '../../lib/components/ledger/AmountCalendar';
import type { LedgerSort } from '../../lib/components/ledger/LedgerDayList';
import { ManualSalesView } from '../../lib/components/sales/ManualSalesView';
import { PosSalesView } from '../../lib/components/sales/PosSalesView';
import { InlineToast } from '../../lib/components/purchase/PurchaseUi';

type SyncStatus = 'unregistered' | 'connected';
type SalesTab = 'calendar' | 'list';

const TABS = [{ key: 'calendar', label: '달력' }, { key: 'list', label: '목록' }] as const;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const TOAST_MS = 2400;
const TOAST_BOTTOM = 32;
const NO_AMOUNTS: ReadonlyMap<string, string> = new Map();
const NO_DATES: ReadonlySet<string> = new Set();

type StoreConnection = { toss_merchant_id: string | null };

/** 매장 정보에 POS 연결 필드가 실려 왔을 때만 값을 돌려준다. 필드가 없으면 모름(undefined). */
function connectionFromStore(store: { toss_merchant_id?: string | null } | null | undefined): StoreConnection | undefined {
  if (!store || !('toss_merchant_id' in store) || store.toss_merchant_id === undefined) return undefined;
  return { toss_merchant_id: store.toss_merchant_id ?? null };
}

/** 이번 달과 지난달을 한 번에 받는다(지난달 같은 날까지 비교용). 영업일 마감 기준 범위. */
function monthRange(month: string, closingTime: string): { from: Date; to: Date } {
  const from = new Date(getBusinessDayRange(`${shiftMonth(month, -1)}-01`, closingTime).from);
  const to = new Date(getBusinessDayRange(`${shiftMonth(month, 1)}-01`, closingTime).from);
  return { from, to };
}

const MANUAL_SALES_DOMAINS = ['sales'] as const;

/**
 * 스택 화면에서 돌아와 다시 포커스될 때만 실행한다(첫 포커스 제외).
 * 콜백이 바뀔 때마다 다시 실행되는 useFocusEffect 특성 때문에 탭 활성화 effect와 겹쳐 같은 요청을
 * 두 번 보내던 문제를 막으려고, 등록 콜백은 고정하고 최신 처리만 ref로 부른다.
 */
function useFocusReturn(onReturn: () => void) {
  const latest = useRef(onReturn);
  latest.current = onReturn;
  const focusedOnce = useRef(false);
  useFocusEffect(useCallback(() => {
    if (focusedOnce.current) latest.current();
    focusedOnce.current = true;
  }, []));
}

function useToast() {
  const [message, setMessage] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const show = useCallback((text: string) => {
    if (timer.current) clearTimeout(timer.current);
    setMessage(text);
    timer.current = setTimeout(() => setMessage(''), TOAST_MS);
  }, []);
  return { message, show };
}

export function PosScreen({ active = true }: { active?: boolean }) {
  const tabScope = useContext(TabPagerContext);
  const { store, canManageStore, storeRole } = useAuth();
  const { lastSyncAt, loadTodaySales, syncByMonth, autoSyncing, autoSyncRecent, error: syncError } = useTossSync();
  const canEditSales = !!canManageStore || storeRole === 'employee';
  const toast = useToast();
  const today = kstDate();

  const accessScope = useQueryScope();
  const connectionConfig = `${store?.closing_time ?? '23:00'}:${store?.toss_merchant_id ?? ''}`;
  const connectionIdentity = `${accessScope}:${store?.id ?? ''}:${connectionConfig}`;
  const connectionKey = queryKeys.store(accessScope, store?.id ?? '', 'pos', 'connection', connectionConfig);
  const connectionDenied = isAccessDenied(queryClient.getQueryState(connectionKey)?.error);
  const cachedConnection = connectionDenied ? undefined : queryClient.getQueryData<Awaited<ReturnType<typeof getStoreDetails>>>(connectionKey);
  // 앱 시작 때 받은 매장 정보(부트스트랩)에 POS 연결 여부가 있으면 첫 화면을 그 값으로 바로 연다.
  // 서버 연결 확인(getStoreDetails)은 아래에서 그대로 다시 하며, 결과가 다르면 그 값으로 바뀐다.
  // 연결 확인이 거절된 적이 있으면 부트스트랩 값으로 화면을 먼저 열지 않는다(거절 안내 전 "미연동" 화면 깜빡임 방지).
  const initialConnection = connectionDenied ? undefined : cachedConnection ?? connectionFromStore(store);
  const [status, setStatus] = useState<SyncStatus>(() => initialConnection?.toss_merchant_id ? 'connected' : 'unregistered');
  const [loadingStatus, setLoadingStatus] = useState(!initialConnection);

  const initialMonth = tabScope?.selectedMonth && MONTH.test(tabScope.selectedMonth) ? tabScope.selectedMonth : today.slice(0, 7);
  const [month, setMonth] = useState(initialMonth);
  const monthRef = useRef(initialMonth);
  const [tab, setTab] = useState<SalesTab>('calendar');
  const [sort, setSort] = useState<LedgerSort>('new');
  const [syncing, setSyncing] = useState(false);

  const statusStore = useRef<string | undefined>(initialConnection ? connectionIdentity : undefined);
  const statusRequest = useRef(0);
  const currentStoreId = useRef(connectionIdentity);
  currentStoreId.current = connectionIdentity;
  const [statusError, setStatusError] = useState<string | null>(null);
  useEffect(() => () => { statusRequest.current += 1; }, []);

  const closingTime = (store?.closing_time as string | null | undefined)?.slice(0, 5) ?? '23:00';
  const initialRange = monthRange(month, closingTime);
  const { summaries, loadingSummaries, fetchSummariesByRange, error: summariesError } = usePosAnalytics(initialRange.from, initialRange.to);
  // 지금 매장·달의 POS 매출을 한 번이라도 받아 봤는지. 받기 전에는 빈 달('받은 매출이 없어요') 대신 불러오는 중으로 둔다.
  const [posAnswered, setPosAnswered] = useState<string | null>(null);
  const fetchMonthSummaries = useCallback(async (target: string, force = false) => {
    const identity = currentStoreId.current;
    const { from, to } = monthRange(target, closingTime);
    await fetchSummariesByRange(from, to, force);
    if (currentStoreId.current === identity && monthRef.current === target) setPosAnswered(`${identity}|${target}`);
  }, [closingTime, fetchSummariesByRange]);

  // POS 미연동이 확인된 활성 화면에서만 직접 입력 매출을 받는다(진입은 enabled 전환과 재사용 시간이 맡는다).
  const manualSalesActive = active && !loadingStatus && currentStoreId.current === statusStore.current && status === 'unregistered';
  const manual = useManualSales(month, manualSalesActive);
  const previousManual = useManualSales(shiftMonth(month, -1), manualSalesActive);
  // 품목별 화면 등 스택 화면에서 돌아오면 오래된 경우에만 다시 받는다. 저장은 서비스 무효화가 바로 반영한다.
  useRefreshOnReturn({ active: manualSalesActive, storeId: store?.id, domains: MANUAL_SALES_DOMAINS });

  const applyMonth = useCallback((next: string) => {
    if (next === monthRef.current) return;
    monthRef.current = next;
    setMonth(next);
    if (status === 'connected') void fetchMonthSummaries(next);
  }, [status, fetchMonthSummaries]);

  useEffect(() => {
    const selected = tabScope?.selectedMonth;
    if (!selected || !MONTH.test(selected) || selected === monthRef.current || !active) return;
    applyMonth(selected);
  }, [tabScope?.selectedMonth, active, applyMonth]);

  function changeMonth(offset: number) {
    const next = shiftMonth(monthRef.current, offset);
    if (offset > 0 && !canGoNextMonth(monthRef.current, today)) return;
    tabScope?.setSelectedMonth(next);
    applyMonth(next);
  }

  const loadStoreStatus = useCallback(async (recheck = false) => {
    if (!store) return;
    const request = ++statusRequest.current;
    const valid = () => request === statusRequest.current && currentStoreId.current === connectionIdentity;
    setStatusError(null);
    // Re-entering the same store must not replace its content with a full-screen loader.
    if (statusStore.current !== connectionIdentity) setLoadingStatus(true);
    try {
      const data = await queryClient.fetchQuery({
        queryKey: queryKeys.store(accessScope, store.id, 'pos', 'connection', connectionConfig),
        // 연결·해제는 서버 웹훅이 기록해 앱 무효화가 없다. 연결된 매장만 30분 재사용하고,
        // 미연동 상태와 스택 화면(POS 설정 등)에서 돌아온 때는 항상 다시 확인한다.
        queryFn: () => getStoreDetails(store.id),
        staleTime: recheck ? 0 : query => (query.state.data?.toss_merchant_id ? STALE_TIME.config : 0),
      });
      if (!valid()) return;
      const newStatus: SyncStatus = data.toss_merchant_id ? 'connected' : 'unregistered';
      setStatus(newStatus);
      statusStore.current = connectionIdentity;
      setLoadingStatus(false);
      if (newStatus === 'connected') {
        // Match the range and cache identity used by usePosAnalytics. Settings refresh
        // the store context; connection data must not override that selected config.
        const ct = closingTime;
        // Show saved sales immediately, independently of the slower POS import.
        const refreshSaved = () => Promise.all([loadTodaySales(), fetchMonthSummaries(monthRef.current)]);
        const saved = refreshSaved();
        // Recent changes stay fresh while the expensive history repair is throttled
        // independently (30 minutes vs six hours across hook instances).
        await autoSyncRecent(ct, 2);
        if (valid()) await autoSyncRecent(ct, 30);
        await saved;
        if (valid()) await refreshSaved();
      }
    } catch {
      if (valid()) setStatusError('매출 정보를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.');
    } finally { if (valid()) setLoadingStatus(false); }
  }, [store, accessScope, connectionConfig, connectionIdentity, closingTime, loadTodaySales, fetchMonthSummaries, autoSyncRecent]);

  useEffect(() => { if (active) void loadStoreStatus(); }, [active, loadStoreStatus]);
  // Pager activation is handled above. A stack settings screen can blur/focus
  // this mounted page without changing active; revalidate that return as well.
  useFocusReturn(() => { if (active) void loadStoreStatus(true); });
  const businessDay = getAutoSyncRange(closingTime).from;
  const shownBusinessDay = useRef(businessDay);
  useEffect(() => {
    if (!active || status !== 'connected' || shownBusinessDay.current === businessDay) return;
    shownBusinessDay.current = businessDay;
    void fetchMonthSummaries(monthRef.current);
  }, [active, status, businessDay, fetchMonthSummaries]);

  async function handleManualSync() {
    if (syncing) return;
    setSyncing(true);
    try {
      const target = monthRef.current;
      if (canManageStore) await syncByMonth(Number(target.slice(0, 4)), Number(target.slice(5, 7)));
      await Promise.all([loadTodaySales(true), fetchMonthSummaries(target, true)]);
    } catch (e: unknown) {
      Alert.alert('매출을 받지 못했어요', getErrorMessage(e));
    } finally {
      setSyncing(false);
    }
  }

  const waitingForStatus = connectionDenied || loadingStatus || currentStoreId.current !== statusStore.current;
  const firstDate = store?.created_at ? kstDateOf(store.created_at) : null;

  return (
    <SafeAreaView style={[styles.container, tabScope && styles.transparent]} edges={tabScope ? ['left', 'right'] : ['top', 'left', 'right', 'bottom']}>
      {!tabScope && <GlassBackdrop />}
      {/* 하루 시트(모달)가 이 스크롤 안에 그려져서, 기본값이면 키보드가 떠 있을 때 시트 안 첫 터치를 이 스크롤이 가로채 키보드만 내린다. */}
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <LedgerMonthBar monthLabel={formatMonthLabel(month, today)} canNext={canGoNextMonth(month, today)}
          onPrev={() => changeMonth(-1)} onNext={() => changeMonth(1)} tabs={TABS} activeTab={tab} onTab={setTab} />
        {statusError && <View style={styles.notice}>
          <Text style={styles.noticeText}>{statusError}</Text>
          <Pressable onPress={() => { void loadStoreStatus(); }} accessibilityRole="button" style={styles.noticeAction}>
            <Text style={styles.noticeActionText}>다시 시도</Text>
          </Pressable>
        </View>}
        {waitingForStatus
          ? <View style={styles.stack}>
              <LedgerSummaryCard title={`${Number(month.slice(5, 7))}월 매출`} state={{ kind: 'loading', rows: [] }} />
              <AmountCalendar month={month} today={today} amounts={NO_AMOUNTS} dashed={NO_DATES} loading describe={() => ''} onSelect={() => {}} />
            </View>
          : status === 'connected'
            ? <PosSalesView month={month} today={today} tab={tab} sort={sort} onToggleSort={() => setSort(v => (v === 'new' ? 'old' : 'new'))}
                summaries={summaries} loading={!statusError && (loadingSummaries || posAnswered !== `${connectionIdentity}|${month}`)} syncing={autoSyncing || syncing}
                failed={!!(summariesError || syncError || statusError)} lastSyncAt={lastSyncAt ?? null} onSync={() => { void handleManualSync(); }} />
            : <ManualSalesView storeId={store?.id ?? ''} month={month} today={today} firstDate={firstDate} tab={tab} sort={sort}
                onToggleSort={() => setSort(v => (v === 'new' ? 'old' : 'new'))} canEdit={canEditSales}
                current={manual} previous={previousManual} onToast={toast.show} />}
      </ScrollView>
      <InlineToast message={toast.message} bottom={TOAST_BOTTOM} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  transparent: { backgroundColor: 'transparent' },
  scroll: { paddingHorizontal: 16, paddingTop: 0, paddingBottom: 48, gap: 12 },
  stack: { gap: 12 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 14, paddingRight: 6, paddingVertical: 4, backgroundColor: Colors.gray100, borderRadius: 14 },
  noticeText: { flex: 1, fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 20, color: Colors.gray600 },
  noticeAction: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  noticeActionText: { fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.action },
});

/** 더보기 바로가기 화면(상단 바 '매장 › 매출'). */
export default function PosScreenRoute() {
  return <SectionShell title="매출"><PosScreen /></SectionShell>;
}
