import { NumericText } from '../../lib/components/ui/NumericText';
import { SectionShell } from '../../lib/components/section/SectionShell';
import { GlassBackdrop } from '../../lib/components/GlassBackdrop';
import { getErrorMessage } from '../../lib/utils/error';
import { useState, useCallback, useRef, useEffect, useContext, useMemo } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  Alert, ActivityIndicator, TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { AppIcon } from '../../lib/icons/AppIcon';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { useTossSync } from '../../lib/hooks/useTossSync';
import { usePosAnalytics } from '../../lib/hooks/usePosAnalytics';
import { useAuth } from '../../lib/contexts/AuthContext';
import { queryClient, queryKeys, useQueryScope, isAccessDenied } from '../../lib/query';
import { Skeleton, SkeletonGroup, SkeletonRows } from '../../lib/components/skeleton';
import { STALE_TIME } from '../../lib/query/staleTimes';
import { useRefreshOnReturn } from '../../lib/query/useRefreshOnReturn';
import { getStoreDetails } from '../../lib/services/stores';
import { useManualSales } from '../../lib/hooks/useManualSales';
import { DailySummary } from '../../types';
import { getAutoSyncRange, getBusinessDayRange } from '../../lib/services/posAnalytics';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { Badge, EmptyState } from '../../lib/components/ui';
import { TabPagerContext } from '../../lib/contexts/TabPagerContext';

type SyncStatus = 'unregistered' | 'connected';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

function getCalendarDays(year: number, month: number): (number | null)[] {
  const firstDay = new Date(year, month - 1, 1).getDay();
  const lastDate = new Date(year, month, 0).getDate();
  const days: (number | null)[] = Array(firstDay).fill(null);
  for (let i = 1; i <= lastDate; i++) days.push(i);
  while (days.length % 7 !== 0) days.push(null);
  return days;
}

function toDateKey(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

type StoreConnection = { toss_merchant_id: string | null };

/** 매장 정보에 POS 연결 필드가 실려 왔을 때만 값을 돌려준다. 필드가 없으면 모름(undefined). */
function connectionFromStore(store: { toss_merchant_id?: string | null } | null | undefined): StoreConnection | undefined {
  if (!store || !('toss_merchant_id' in store) || store.toss_merchant_id === undefined) return undefined;
  return { toss_merchant_id: store.toss_merchant_id ?? null };
}

/**
 * 스택 화면에서 돌아와 다시 포커스될 때만 실행한다(첫 포커스 제외).
 * 콜백이 바뀔 때마다 다시 실행되는 useFocusEffect 특성 때문에 탭 활성화 effect와 겹쳐 같은 요청을
 * 두 번 보내던 문제를 막으려고, 등록 콜백은 고정하고 최신 처리만 ref로 부른다.
 */
const MANUAL_SALES_DOMAINS = ['sales'] as const;

function useFocusReturn(onReturn: () => void) {
  const latest = useRef(onReturn);
  latest.current = onReturn;
  const focusedOnce = useRef(false);
  useFocusEffect(useCallback(() => {
    if (focusedOnce.current) latest.current();
    focusedOnce.current = true;
  }, []));
}

export function PosScreen({ active = true }: { active?: boolean }) {
  const tabScope = useContext(TabPagerContext);
  const { store, canManageStore } = useAuth();
  const {
    lastSyncAt, todaySales, todayOrderCount,
    loadTodaySales, syncByMonth, autoSyncing, autoSyncRecent, error: syncError,
  } = useTossSync();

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

  const initialMonth = tabScope?.selectedMonth ?? `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
  const [queryYear, setQueryYear] = useState(Number(initialMonth.slice(0, 4)));
  const [queryMonth, setQueryMonth] = useState(Number(initialMonth.slice(5)));
  const [syncing, setSyncing] = useState(false);
  const [selectedDay, setSelectedDay] = useState<number | null>(null);

  const statusStore = useRef<string | undefined>(initialConnection ? connectionIdentity : undefined);
  const statusRequest = useRef(0);
  const currentStoreId = useRef(connectionIdentity);
  currentStoreId.current = connectionIdentity;
  const [statusError, setStatusError] = useState<string | null>(null);
  useEffect(() => () => { statusRequest.current += 1; }, []);
  const selectedYearRef = useRef(Number(initialMonth.slice(0, 4)));
  const selectedMonthRef = useRef(Number(initialMonth.slice(5)));

  const closingTime = (store?.closing_time as string | null | undefined)?.slice(0, 5) ?? '23:00';
  const initialRange = getMonthRange(queryYear, queryMonth, closingTime);
  const { summaries, loadingSummaries, fetchSummariesByRange, error: summariesError } = usePosAnalytics(initialRange.from, initialRange.to);
  const summaryByDay = useMemo(() => {
    const grouped = new Map<string, DailySummary>();
    summaries.forEach(summary => grouped.set(summary.date, summary));
    return grouped;
  }, [summaries]);
  const calendarDays = useMemo(() => getCalendarDays(queryYear, queryMonth), [queryYear, queryMonth]);
  const monthTotal = useMemo(() => summaries.reduce((sum, summary) => sum + summary.totalAmount, 0), [summaries]);


  const manualYearMonth = `${queryYear}-${String(queryMonth).padStart(2, '0')}`;
  // POS 미연동이 확인된 활성 탭에서만 수기 매출을 받는다(탭 진입은 enabled 전환과 재사용 시간이 맡는다).
  const manualSalesActive = active && !loadingStatus && currentStoreId.current === statusStore.current && status === 'unregistered';
  useEffect(() => {
    if (!tabScope?.selectedMonth || tabScope.selectedMonth === manualYearMonth) return;
    const [year, month] = tabScope.selectedMonth.split('-').map(Number);
    setQueryYear(year); setQueryMonth(month); setSelectedDay(null);
    selectedYearRef.current = year; selectedMonthRef.current = month;
    if (active && status === 'connected') {
      const { from, to } = getMonthRange(year, month, closingTime);
      void fetchSummariesByRange(from, to);
    }
  }, [tabScope?.selectedMonth, active, status, closingTime, fetchSummariesByRange]);
  const { sales: manualSales, loading: loadingManualSales, total: manualTotal, ready: manualReady, refreshing: refreshingManualSales, error: manualError, actionError: manualActionError, removingId, refetch: refetchManualSales, remove: removeManualSale } = useManualSales(manualYearMonth, manualSalesActive);
  // 매출 추가 화면(스택 push)에서 돌아오면 오래된 경우에만 다시 받는다. 저장은 서비스 무효화가 바로 반영한다.
  useRefreshOnReturn({ active: manualSalesActive, storeId: store?.id, domains: MANUAL_SALES_DOMAINS });

  function prevQueryMonth() {
    const previous = new Date(queryYear, queryMonth - 2, 1);
    tabScope?.setSelectedMonth(`${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, '0')}`);
    setSelectedDay(null);
    if (queryMonth === 1) {
      const y = queryYear - 1; const m = 12;
      setQueryYear(y); setQueryMonth(m);
      selectedYearRef.current = y; selectedMonthRef.current = m;
      const { from, to } = getMonthRange(y, m, closingTime);
      fetchSummariesByRange(from, to);
    } else {
      const m = queryMonth - 1;
      setQueryMonth(m); selectedMonthRef.current = m;
      const { from, to } = getMonthRange(queryYear, m, closingTime);
      fetchSummariesByRange(from, to);
    }
  }

  function nextQueryMonth() {
    const now = new Date();
    if (queryYear === now.getFullYear() && queryMonth === now.getMonth() + 1) return;
    const next = new Date(queryYear, queryMonth, 1);
    tabScope?.setSelectedMonth(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`);
    setSelectedDay(null);
    if (queryMonth === 12) {
      const y = queryYear + 1; const m = 1;
      setQueryYear(y); setQueryMonth(m);
      selectedYearRef.current = y; selectedMonthRef.current = m;
      const { from, to } = getMonthRange(y, m, closingTime);
      fetchSummariesByRange(from, to);
    } else {
      const m = queryMonth + 1;
      setQueryMonth(m); selectedMonthRef.current = m;
      const { from, to } = getMonthRange(queryYear, m, closingTime);
      fetchSummariesByRange(from, to);
    }
  }

  function getMonthRange(year: number, month: number, ct: string): { from: Date; to: Date } {
    const monthKey = `${year}-${String(month).padStart(2, '0')}`;
    const nextMonth = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
    const from = new Date(getBusinessDayRange(`${monthKey}-01`, ct).from);
    const to = new Date(getBusinessDayRange(`${nextMonth}-01`, ct).from);
    return { from, to };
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
        const refreshSaved = () => {
          const { from, to } = getMonthRange(selectedYearRef.current, selectedMonthRef.current, ct);
          return Promise.all([loadTodaySales(), fetchSummariesByRange(from, to)]);
        };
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
  }, [store, accessScope, connectionConfig, connectionIdentity, closingTime, loadTodaySales, fetchSummariesByRange, autoSyncRecent]);

  useEffect(() => { if (active) void loadStoreStatus(); }, [active, loadStoreStatus]);
  // Pager activation is handled above. A stack settings screen can blur/focus
  // this mounted page without changing active; revalidate that return as well.
  useFocusReturn(() => { if (active) void loadStoreStatus(true); });
  const businessDay = getAutoSyncRange(closingTime).from;
  const shownBusinessDay = useRef(businessDay);
  useEffect(() => {
    if (!active || status !== 'connected' || shownBusinessDay.current === businessDay) return;
    shownBusinessDay.current = businessDay;
    const { from, to } = getMonthRange(queryYear, queryMonth, closingTime);
    void fetchSummariesByRange(from, to);
  }, [active, status, businessDay, queryYear, queryMonth, closingTime, fetchSummariesByRange]);


  async function handleManualSync() {
    setSyncing(true);
    try {
      const { from, to } = getMonthRange(queryYear, queryMonth, closingTime);
      if (canManageStore) await syncByMonth(queryYear, queryMonth);
      await Promise.all([loadTodaySales(true), fetchSummariesByRange(from, to, true)]);
    } catch (e: any) {
      Alert.alert('동기화 실패', getErrorMessage(e));
    } finally {
      setSyncing(false);
    }
  }

  const statusLabel = status === 'connected' ? 'Toss POS 연동' : 'Toss POS 미연동';

  return (
    <SafeAreaView style={[styles.container, tabScope && { backgroundColor: 'transparent' }]} edges={tabScope ? ['left', 'right'] : ['top', 'left', 'right', 'bottom']}>{!tabScope && <GlassBackdrop />}
      <View style={styles.header}>
        <View style={styles.headerTitle}>
          {status === 'connected' && lastSyncAt && (
            <Text style={styles.lastSync}>
              마지막 동기화{' '}
              {new Date(lastSyncAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}
            </Text>
          )}
        </View>
        <View style={styles.headerRight}>
          {status === 'connected' && (autoSyncing || syncing) && (
            <View style={styles.syncingBadge}>
              <ActivityIndicator size="small" color={Colors.primary} />
              <Text style={styles.syncingText}>동기화 중</Text>
            </View>
          )}
          <Badge label={statusLabel} variant={status === 'connected' ? 'auto' : 'neutral'} />
        </View>
      </View>

      {statusError && <View style={styles.notice}><Text style={styles.noticeText}>{statusError}</Text><TouchableOpacity onPress={() => { void loadStoreStatus(); }} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }}><Text style={{ color: Colors.action }}>다시 시도</Text></TouchableOpacity></View>}
      {connectionDenied || loadingStatus || currentStoreId.current !== statusStore.current
        ? <View style={styles.scroll}><SkeletonGroup label="매출 불러오는 중" style={styles.todayCard}><Skeleton width="28%" height={12} radius={6} /><Skeleton width="64%" height={38} /><Skeleton width="40%" height={12} radius={6} /></SkeletonGroup></View>
        : status === 'connected'
          ? (() => {
              const selectedKey = selectedDay ? toDateKey(queryYear, queryMonth, selectedDay) : null;
              const selectedSummary = selectedKey ? summaryByDay.get(selectedKey) ?? null : null;
              const today = new Date();
              const isToday = (day: number) =>
                queryYear === today.getFullYear() &&
                queryMonth === today.getMonth() + 1 &&
                day === today.getDate();

              return (
                <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
                  {/* 날짜 요약 카드 (선택된 날짜 or 오늘) */}
                  <View style={styles.todayCard}>
                    <Text style={styles.todayLabel}>
                      {selectedSummary ? `${queryMonth}월 ${selectedDay}일 매출` : '오늘 매출'}
                    </Text>
                    <Text style={styles.todayValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                      {(selectedSummary ? selectedSummary.totalAmount : todaySales).toLocaleString('ko-KR')}원
                    </Text>
                    <Text style={styles.todayOrderCount}>
                      주문 {selectedSummary ? selectedSummary.orderCount : todayOrderCount}건
                    </Text>
                  </View>

                  {/* 월 조회 */}
                  <View style={styles.querySection}>
                    <View style={styles.queryRow}>
                      <View style={styles.monthPickerRow}>
                        <TouchableOpacity onPress={prevQueryMonth} style={styles.monthNavBtn} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel="이전 달">
                          <AppIcon name="chevron-back" size={18} color={Colors.gray600} />
                        </TouchableOpacity>
                        <NumericText style={styles.monthPickerText}>{queryYear}년 {queryMonth}월</NumericText>
                        <TouchableOpacity onPress={nextQueryMonth} style={styles.monthNavBtn} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel="다음 달">
                          <AppIcon name="chevron-forward" size={18} color={Colors.gray600} />
                        </TouchableOpacity>
                      </View>
                      <TouchableOpacity
                        style={[styles.syncBtn, syncing && styles.syncBtnDisabled]}
                        onPress={handleManualSync}
                        disabled={syncing}
                        activeOpacity={0.7} accessibilityRole="button" accessibilityLabel="선택한 달 매출 조회" accessibilityState={{ disabled: syncing, busy: syncing }}
                      >
                        {syncing
                          ? <ActivityIndicator size="small" color={Colors.white} />
                          : <><AppIcon name="search-outline" size={15} color={Colors.white} /><Text style={styles.syncBtnText}>조회</Text></>
                        }
                      </TouchableOpacity>
                    </View>
                  </View>

                  {/* 월 합계 헤더 */}
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionTitle}>{queryYear}년 {queryMonth}월 매출</Text>
                    {monthTotal > 0 && (
                      <NumericText style={styles.sectionTotal}>{monthTotal.toLocaleString('ko-KR')}원</NumericText>
                    )}
                  </View>

                  {(autoSyncing || syncing || loadingSummaries) && <View style={styles.notice} accessibilityLiveRegion="polite"><ActivityIndicator size="small" color={Colors.primary} /><Text style={styles.noticeText}>{summaries.length ? '기존 매출을 보여드리고 있어요. 동기화가 끝나면 갱신돼요.' : '매출을 불러오는 중이에요. 잠시만 기다려 주세요.'}</Text></View>}
                  {(summariesError || syncError) && <View style={styles.notice}><Text style={styles.noticeText}>최신 매출을 불러오지 못했어요. 조회 버튼을 눌러 다시 시도해 주세요.</Text></View>}
                  {(
                      <>
                        {/* 캘린더 */}
                        <View style={styles.calendarCard}>
                          <View style={styles.weekRow}>
                            {WEEKDAYS.map((w, i) => (
                              <Text key={w} style={[styles.weekDay, i === 0 && styles.sundayText, i === 6 && styles.saturdayText]}>{w}</Text>
                            ))}
                          </View>
                          {Array.from({ length: Math.ceil(calendarDays.length / 7) }, (_, rowIdx) => (
                            <View key={rowIdx} style={styles.calendarRow}>
                              {calendarDays.slice(rowIdx * 7, (rowIdx + 1) * 7).map((day, colIdx) => {
                                if (!day) return <View key={`empty-${rowIdx}-${colIdx}`} style={styles.dayCell} />;
                                const key = toDateKey(queryYear, queryMonth, day);
                                const hasSales = summaryByDay.has(key);
                                const isSelected = selectedDay === day;
                                const todayFlag = isToday(day);
                                const isSun = colIdx === 0;
                                const isSat = colIdx === 6;
                                return (
                                  <TouchableOpacity
                                    key={day}
                                    style={styles.dayCell}
                                    accessibilityRole="button" accessibilityLabel={`${queryYear}년 ${queryMonth}월 ${day}일${todayFlag ? ' 오늘' : ''}${hasSales ? ' 매출 있음' : ''}`} accessibilityState={{ selected: isSelected }}
                                    onPress={() => setSelectedDay(isSelected ? null : day)}
                                    activeOpacity={0.7}
                                  >
                                    <View style={[styles.dayInner, isSelected && styles.daySelected, !isSelected && todayFlag && styles.dayToday]}>
                                      <Text style={[
                                        styles.dayText,
                                        isSun && !isSelected && styles.sundayText,
                                        isSat && !isSelected && styles.saturdayText,
                                        isSelected && styles.dayTextSelected,
                                        !isSelected && todayFlag && styles.dayTextToday,
                                      ]}>
                                        {day}
                                      </Text>
                                    </View>
                                    {hasSales && <View style={[styles.dot, isSelected && styles.dotSelected]} />}
                                  </TouchableOpacity>
                                );
                              })}
                            </View>
                          ))}
                        </View>

                        {/* 선택된 날짜 매출 요약 */}
                        {selectedDay !== null && (selectedSummary || !(loadingSummaries || autoSyncing || syncing || summariesError || syncError)) && (
                          selectedSummary ? (
                            <TouchableOpacity
                              style={styles.selectedDayCard}
                              accessibilityRole="button" accessibilityLabel={`${queryMonth}월 ${selectedDay}일 매출 ${selectedSummary.totalAmount.toLocaleString('ko-KR')}원, ${selectedSummary.orderCount}건 상세 보기`}
                              onPress={() => router.push(`/pos/${selectedSummary.date}?from=${encodeURIComponent(selectedSummary.dateFrom)}&to=${encodeURIComponent(selectedSummary.dateTo)}`)}
                              activeOpacity={0.75}
                            >
                              <View style={styles.selectedDayInfo}>
                                <Text style={styles.selectedDayDate}>{queryMonth}월 {selectedDay}일</Text>
                                <Text style={styles.selectedDayCount}>{selectedSummary.orderCount}건</Text>
                              </View>
                              <View style={styles.selectedDayRight}>
                                <NumericText style={styles.selectedDayAmount}>{selectedSummary.totalAmount.toLocaleString('ko-KR')}원</NumericText>
                                <View style={styles.dayCardChevron}>
                                  <AppIcon name="chevron-forward" size={14} color={Colors.gray400} />
                                </View>
                              </View>
                            </TouchableOpacity>
                          ) : (
                            <View style={styles.selectedDayEmpty}>
                              <Text style={styles.selectedDayEmptyText}>{queryMonth}월 {selectedDay}일 매출 없음</Text>
                            </View>
                          )
                        )}

                        {/* 날짜 미선택 + 데이터 없음 */}
                        {selectedDay === null && summaries.length === 0 && !loadingSummaries && !autoSyncing && !syncing && !summariesError && !syncError && (
                          <EmptyState
                            icon="storefront-outline"
                            title="이 달의 내역이 없어요"
                            description="조회 버튼을 눌러 데이터를 불러오세요"
                          />
                        )}
                      </>
                    )
                  }
                </ScrollView>
              );
            })()
          : (
            <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
              {/* ── 미연동: POS 연동 화면으로 안내 ── */}
              <View style={styles.infoCard}>
                <AppIcon name="storefront-outline" size={28} color={Colors.primary} style={{ marginBottom: 10 }} />
                <Text style={styles.infoTitle}>아직 POS가 연동되지 않았어요</Text>
                <Text style={styles.infoDesc}>
                  토스 포스에서 Rattle 서비스코드로 연동하면{'\n'}매출 데이터가 자동으로 표시됩니다.
                </Text>
                <TouchableOpacity
                  style={styles.applyBtn}
                  accessibilityRole="button"
                  onPress={() => router.push('/settings/pos-sync')}
                >
                  <Text style={styles.applyBtnText}>POS 연동하기</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.notice}>
                <AppIcon name="information-circle-outline" size={16} color={Colors.gray400} />
                <Text style={styles.noticeText}>
                  포스 설정 &gt; 서비스 연동에서 서비스코드를 입력하면 자동으로 연결됩니다.
                </Text>
              </View>

              {/* ── 화면 10/11: 수기 매출 ── */}
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>{queryYear}년 {queryMonth}월 수기 매출</Text>
                {manualTotal != null && manualTotal > 0 && <NumericText style={styles.sectionTotal}>{manualTotal.toLocaleString('ko-KR')}원</NumericText>}
              </View>

              <View style={styles.monthPickerRow}>
                <TouchableOpacity onPress={prevQueryMonth} style={styles.monthNavBtn} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel="이전 달">
                  <AppIcon name="chevron-back" size={18} color={Colors.gray600} />
                </TouchableOpacity>
                <NumericText style={styles.monthPickerText}>{queryYear}년 {queryMonth}월</NumericText>
                <TouchableOpacity onPress={nextQueryMonth} style={styles.monthNavBtn} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel="다음 달">
                  <AppIcon name="chevron-forward" size={18} color={Colors.gray600} />
                </TouchableOpacity>
              </View>

              {(manualError || manualActionError) && <ErrorMessage message={manualError || manualActionError!} onRetry={() => { void refetchManualSales(); }} />}
              {manualError && manualSales.length > 0 && <Text style={styles.noticeText}>마지막으로 조회한 내역이에요. 최신 상태는 다시 불러와 확인해주세요.</Text>}
              {refreshingManualSales && !loadingManualSales && <Text style={styles.noticeText}>수기 매출을 다시 불러오는 중이에요.</Text>}
              {loadingManualSales ? (
                <SkeletonRows count={4} avatar={false} label="수기 매출 불러오는 중" />
              ) : !manualReady && manualSales.length === 0 ? null : manualSales.length === 0 ? (
                <EmptyState
                  icon="cash-outline" illustration="sales"
                  title="이번 달 등록된 매출이 없어요"
                  description="POS 연동 전이라면 직접 등록해서 손익계산서에 반영할 수 있어요"
                  ctaLabel="매출 등록하기"
                  onCtaPress={() => router.push('/pos/new')}
                />
              ) : (
                <>
                  <View style={styles.manualList}>
                    {manualSales.map((s, i) => {
                      const parts: string[] = [];
                      if (Number(s.card_amount) > 0) parts.push(`카드 ${Number(s.card_amount).toLocaleString('ko-KR')}원`);
                      if (Number(s.cash_amount) > 0) parts.push(`현금 ${Number(s.cash_amount).toLocaleString('ko-KR')}원`);
                      if (Number(s.discount_amount) > 0) parts.push(`할인 -${Number(s.discount_amount).toLocaleString('ko-KR')}원`);
                      const methodLabel = parts.join(' · ') + (s.memo ? ` · ${s.memo}` : '');
                      const total = Number(s.card_amount) + Number(s.cash_amount);
                      return (
                      <View key={s.id} style={[styles.manualRow, i > 0 && styles.manualRowBorder]}>
                        <View style={styles.manualRowInfo}>
                          <Text style={styles.manualRowDate}>{s.date.slice(5).replace('-', '/')}</Text>
                          <Text style={styles.manualRowMethod} numberOfLines={1}>{methodLabel}</Text>
                        </View>
                        <NumericText style={styles.manualRowAmount}>{total.toLocaleString('ko-KR')}원</NumericText>
                        <TouchableOpacity
                          onPress={() => Alert.alert('삭제', '이 매출 기록을 삭제할까요?', [
                            { text: '취소', style: 'cancel' },
                            { text: '삭제', style: 'destructive', onPress: () => { void removeManualSale(s.id); } },
                          ])}
                          disabled={removingId !== null || refreshingManualSales || !!manualError || !!manualActionError}
                          accessibilityState={{ disabled: removingId !== null || refreshingManualSales || !!manualError || !!manualActionError, busy: removingId === s.id }}
                          style={styles.deleteManualBtn} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel={`${s.date} 수기 매출 삭제`}
                        >
                          <AppIcon name="trash-outline" size={16} color={Colors.negative} />
                        </TouchableOpacity>
                      </View>
                      );
                    })}
                  </View>
                  <TouchableOpacity style={styles.addManualBtn} accessibilityRole="button" accessibilityLabel="수기 매출 추가" onPress={() => router.push('/pos/new')} activeOpacity={0.7}>
                    <AppIcon name="add" size={16} color={Colors.primary} />
                    <Text style={styles.addManualBtnText}>매출 추가</Text>
                  </TouchableOpacity>
                </>
              )}
            </ScrollView>
          )
      }
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },

  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 14,
    flexWrap: 'wrap',
    gap: 12,
    backgroundColor: 'transparent',
  },
  headerTitle: { flexGrow: 1, minWidth: 120 },
  title: { fontSize: 22, fontWeight: '700', color: Colors.black, letterSpacing: -0.5 },
  lastSync: { fontSize: 12, color: Colors.gray400, marginTop: 3 },
  headerRight: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  syncingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.tinted,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  syncingText: { fontSize: 12, color: Colors.dark, fontWeight: '600' },

  scroll: { padding: 20, paddingTop: 8, paddingBottom: 48 },

  infoCard: {
    backgroundColor: Colors.white,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: Colors.homeBorder,
    padding: 24,
    alignItems: 'center',
    marginBottom: 24,
  },
  infoTitle: { fontSize: 17, fontWeight: '700', color: Colors.black, marginBottom: 8 },
  infoDesc: { fontSize: 13, color: Colors.gray600, textAlign: 'center', lineHeight: 20 },

  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: Colors.black,
    marginBottom: 10,
  },
  sectionTotal: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.primary,
  },
  card: {
    backgroundColor: Colors.white, borderRadius: 20,
    padding: 16, borderWidth: 1, borderColor: Colors.homeBorder, marginBottom: 16,
  },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: Colors.gray600, marginBottom: 6, marginTop: 12 },
  input: {
    borderWidth: 1, borderColor: Colors.gray200, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10, fontSize: 14,
    color: Colors.black, backgroundColor: Colors.gray50,
  },
  applyBtn: {
    backgroundColor: Colors.contextBg, borderRadius: 12, alignSelf: 'center',
    minHeight: 44, paddingHorizontal: 16, paddingVertical: 10, justifyContent: 'center', alignItems: 'center', marginTop: 12,
  },
  applyBtnDisabled: { opacity: 0.5 },
  applyBtnText: { color: Colors.action, fontSize: 13, fontWeight: '600' },
  notice: {
    flexDirection: 'row', gap: 8, padding: 14,
    backgroundColor: Colors.gray100, borderRadius: 12, marginBottom: 16,
  },
  noticeText: { flex: 1, fontSize: 13, color: Colors.gray500, lineHeight: 20 },

  manualList: {
    backgroundColor: Colors.white, borderRadius: 20, borderWidth: 1, borderColor: Colors.homeBorder,
    overflow: 'hidden', marginTop: 8,
  },
  manualRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12 },
  manualRowBorder: { borderTopWidth: 0.5, borderTopColor: Colors.gray100 },
  manualRowInfo: { flexGrow: 1, flexShrink: 1, minWidth: 100, gap: 2 },
  manualRowDate: { fontVariant: ['tabular-nums'], fontSize: 13, fontWeight: '700', color: Colors.black },
  manualRowMethod: { fontSize: 11, fontWeight: '400', color: Colors.gray400 },
  deleteManualBtn: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  manualRowAmount: { maxWidth: '100%', fontSize: 14, fontWeight: '700', color: Colors.primary },
  addManualBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    marginTop: 10, minHeight: 44, paddingVertical: 12, borderRadius: 12, borderWidth: 1, borderColor: Colors.primary,
  },
  addManualBtnText: { fontSize: 13, fontWeight: '700', color: Colors.primary },

  pendingCard: {
    backgroundColor: Colors.white, borderRadius: 20,
    padding: 32, borderWidth: 1, borderColor: Colors.homeBorder,
    marginTop: 8,
  },
  pendingTitle: { fontSize: 16, fontWeight: '700', color: Colors.black, marginBottom: 8, textAlign: 'center' },
  pendingDesc: { fontSize: 14, color: Colors.gray500, textAlign: 'center', lineHeight: 22 },
  merchantInput: {
    marginTop: 16,
    borderWidth: 1, borderColor: Colors.gray200, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10, fontSize: 14,
    color: Colors.black, backgroundColor: Colors.gray50,
  },
  checkBtn: {
    marginTop: 12, alignItems: 'center',
    paddingHorizontal: 24, paddingVertical: 12,
    borderRadius: 12, borderWidth: 1, borderColor: Colors.primary,
  },
  checkBtnText: { fontSize: 14, fontWeight: '600', color: Colors.primary },

  todayCard: {
    backgroundColor: Colors.white,
    borderRadius: 24,
    padding: 20,
    marginBottom: 18,
    borderWidth: 1,
    borderColor: Colors.homeBorder,
    gap: 10,
  },
  todayValue: { fontSize: 34, fontFamily: Fonts.spaceGroteskBold, fontWeight: '700', color: Colors.black, letterSpacing: -1, fontVariant: ['tabular-nums'] },
  todayLabel: { fontSize: 13, color: Colors.gray600, fontWeight: '500' },
  todayOrderCount: { fontVariant: ['tabular-nums'], fontSize: 14, color: Colors.gray600 },

  querySection: { marginBottom: 20 },
  queryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  monthPickerRow: {
    flex: 1,
    minWidth: 220,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.homeBorder,
    borderRadius: 12,
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
  monthNavBtn: {
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  monthPickerText: {
    flex: 1,
    textAlign: 'center',
    fontSize: 15,
    fontWeight: '600',
    color: Colors.black,
  },
  syncBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: Colors.primary, borderRadius: 12,
    paddingHorizontal: 16, minHeight: 52, justifyContent: 'center',
  },
  syncBtnDisabled: { opacity: 0.6 },
  syncBtnText: { color: Colors.white, fontWeight: '700', fontSize: 14 },

  dayCard: {
    backgroundColor: Colors.white, borderRadius: 20,
    paddingVertical: 14, paddingHorizontal: 16, marginBottom: 8,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    borderWidth: 1, borderColor: Colors.homeBorder,
  },
  dayCardLeft: { gap: 3 },
  dayCardDate: { fontSize: 15, fontWeight: '700', color: Colors.black },
  dayCardCount: { fontSize: 12, color: Colors.gray500 },
  dayCardRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dayCardAmount: { fontSize: 16, fontWeight: '800', color: Colors.primary, letterSpacing: -0.3 },
  dayCardChevron: {
    width: 24, height: 24, borderRadius: 8,
    backgroundColor: Colors.gray100, justifyContent: 'center', alignItems: 'center',
  },

  // 캘린더
  calendarCard: {
    backgroundColor: Colors.white, borderRadius: 24,
    borderWidth: 0.5, borderColor: Colors.homeBorder,
    paddingHorizontal: 8, paddingVertical: 12, marginBottom: 12,
  },
  weekRow: { flexDirection: 'row', marginBottom: 4 },
  weekDay: { flex: 1, textAlign: 'center', fontSize: 12, fontWeight: '500', color: Colors.gray400, paddingVertical: 4 },
  sundayText: { color: Colors.negative },
  saturdayText: { color: Colors.primary },
  calendarRow: { flexDirection: 'row' },
  dayCell: { flex: 1, minHeight: 44, alignItems: 'center', paddingVertical: 4, gap: 3 },
  dayInner: { width: 34, height: 34, borderRadius: 17, justifyContent: 'center', alignItems: 'center' },
  daySelected: { backgroundColor: Colors.primary },
  dayToday: { borderWidth: 1.5, borderColor: Colors.primary },
  dayText: { fontVariant: ['tabular-nums'], fontSize: 14, color: Colors.black },
  dayTextSelected: { color: Colors.white, fontWeight: '600' },
  dayTextToday: { color: Colors.primary, fontWeight: '600' },
  dot: { width: 4, height: 4, borderRadius: 2, backgroundColor: Colors.primary },
  dotSelected: { backgroundColor: Colors.white },

  // 선택된 날짜 요약
  selectedDayCard: {
    flexWrap: 'wrap', gap: 8, minHeight: 44,
    backgroundColor: Colors.white, borderRadius: 20,
    paddingVertical: 14, paddingHorizontal: 16,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    borderWidth: 0.5, borderColor: Colors.homeBorder,
  },
  selectedDayInfo: { gap: 3, flexShrink: 1 },
  selectedDayDate: { fontVariant: ['tabular-nums'], fontSize: 15, fontWeight: '700', color: Colors.black },
  selectedDayCount: { fontVariant: ['tabular-nums'], fontSize: 12, color: Colors.gray500 },
  selectedDayRight: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  selectedDayAmount: { fontSize: 16, fontWeight: '700', color: Colors.primary, letterSpacing: -0.3, flexShrink: 1 },
  selectedDayEmpty: {
    backgroundColor: Colors.white, borderRadius: 20,
    paddingVertical: 18, alignItems: 'center',
    borderWidth: 0.5, borderColor: Colors.homeBorder,
  },
  selectedDayEmptyText: { fontSize: 14, color: Colors.gray400 },
});

/** 더보기 바로가기 화면(상단 바 '매장 › 매출'). */
export default function PosScreenRoute() {
  return <SectionShell title="매출"><PosScreen /></SectionShell>;
}
