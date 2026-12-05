/* design-system: DESIGN.md 「탭 구조·주요 화면 시안 확정 · 2026-11-30」 매입 S06 v2 — 달력 먼저, 날짜를 눌러 하루 시트에서 추가.
 * 상단 바 '매장 › 매입'(SectionShell), 본문 큰 제목·상단 바 +·하단 고정 추가 버튼 없음. 맨 위 작은 ‹ 11월 › + 글자 탭 '달력 | 목록'.
 * 이번 달 요약(세 달 세로 막대) → 달력(날짜별 합계) 또는 날짜별 묶음 목록 → 카테고리별. 목록에 휴지통 없음(삭제는 매입 상세에서).
 * 등록·삭제는 사장·점장·정규직(손익 공유 허용 매장, 서버 RLS 기준). 카테고리 관리는 관리 권한만.
 * 손익을 공유받은 파트타이머(관리자의 파트타이머 미리보기 포함)는 금액 화면 대신 품목 이름 목록만 본다(PN2 2026-12-05, 서버 20261205212000).
 * 권한을 확인하기 전에는 어느 쪽 조회도 시작하지 않는다(파트타이머에게 금액 조회가 먼저 나가지 않게). */
import { useCallback, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useStorePermissions } from '../../lib/hooks/useStorePermissions';
import { useTabPager } from '../../lib/contexts/TabPagerContext';
import { canGoNextMonth, formatMonthLabel, kstDate, shiftMonth, type CalendarDay } from '../../lib/calendar/monthGrid';
import { SectionShell } from '../../lib/components/section/SectionShell';
import { AmountCalendar } from '../../lib/components/ledger/AmountCalendar';
import { LedgerDaySheet } from '../../lib/components/ledger/LedgerDaySheet';
import { LedgerGroupedList } from '../../lib/components/ledger/LedgerGroupedList';
import { LedgerMonthBar } from '../../lib/components/ledger/LedgerMonthBar';
import { LedgerNote } from '../../lib/components/ledger/LedgerNote';
import { LedgerSummaryCard, type LedgerSummaryState } from '../../lib/components/ledger/LedgerSummaryCard';
import { PurchaseCategoryCard } from '../../lib/components/purchase-ledger/PurchaseCategoryCard';
import { SupplierFilterSheet } from '../../lib/components/purchase-ledger/SupplierFilterSheet';
import { CategoryManageModal } from '../../lib/components/CategoryManageModal';
import { PurchaseNamesView } from '../../lib/components/purchase-ledger/PurchaseNamesView';
import { AppIcon } from '../../lib/icons/AppIcon';
import { usePurchaseCategories } from '../../lib/hooks/usePurchaseCategories';
import { usePurchaseLedger } from '../../lib/hooks/usePurchaseLedger';
import { usePurchaseTempDrafts } from '../../lib/hooks/usePurchaseTempDrafts';
import { useRefreshOnReturn } from '../../lib/query/useRefreshOnReturn';

type LedgerTab = 'calendar' | 'list';
const TABS = [{ key: 'calendar', label: '달력' }, { key: 'list', label: '목록' }] as const;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const NO_DATES: ReadonlySet<string> = new Set();
// 등록 화면에서 돌아올 때 오래된 것만 다시 받는다(매입·비용·카테고리). 저장은 서비스 무효화가 바로 반영한다.
const PURCHASE_SCREEN_DOMAINS = ['purchases', 'expenses', 'store-taxonomies'] as const;
const NAME_SCREEN_DOMAINS = ['purchases'] as const;
/** 쓸 수 없는 사람(직원 화면 미리보기 등): 보기만. */
const READ_ONLY_NOTE = '매입은 사장·점장·직원이 적어요. 여기서는 보기만 해요.';

function resolveMonth(selected: string, today: string): string {
  return MONTH.test(selected) ? selected : today.slice(0, 7);
}

export function PurchasesScreen({ active = true }: { active?: boolean }) {
  const { permissionsReady, canSeeCost } = useStorePermissions();
  if (permissionsReady && !canSeeCost) return <PurchaseNamesScreen active={active} />;
  return <PurchaseLedgerScreen active={active && permissionsReady} />;
}

/** 파트타이머: 날짜·거래처·품목 이름만(금액·수량 없음). */
function PurchaseNamesScreen({ active }: { active: boolean }) {
  const { store } = useAuth();
  const { selectedMonth, setSelectedMonth } = useTabPager();
  const today = kstDate();
  const month = resolveMonth(selectedMonth, today);
  useRefreshOnReturn({ active, storeId: store?.id, domains: NAME_SCREEN_DOMAINS });
  const changeMonth = useCallback((next: string) => { if (next <= today.slice(0, 7)) setSelectedMonth(next); }, [today, setSelectedMonth]);
  return <SafeAreaView style={styles.container} edges={['left', 'right']}>
    <PurchaseNamesView month={month} today={today} active={active} onMonthChange={changeMonth} />
  </SafeAreaView>;
}

function PurchaseLedgerScreen({ active }: { active: boolean }) {
  const { store, canManageStore } = useAuth();
  const { canWriteLedger: canWrite, permissionsReady } = useStorePermissions();
  // 권한을 확인하는 동안에는 '보기만' 안내를 띄우지 않는다(쓸 수 있는 사람에게 잠깐 보였다 사라지지 않게).
  const showReadOnly = permissionsReady && !canWrite;
  const { selectedMonth, setSelectedMonth, viewState, setViewState } = useTabPager();
  const today = kstDate();
  const month = resolveMonth(selectedMonth, today);
  const [tab, setTabLocal] = useState<LedgerTab>(viewState?.['purchase.view'] === 'list' ? 'list' : 'calendar');
  const setTab = useCallback((next: LedgerTab) => { setTabLocal(next); setViewState?.('purchase.view', next); }, [setViewState]);
  const savedSupplier = viewState?.['purchase.supplier'];
  const supplier = savedSupplier && savedSupplier !== '전체' ? savedSupplier : null;
  const setSupplier = useCallback((next: string | null) => setViewState?.('purchase.supplier', next ?? '전체'), [setViewState]);
  const [openDate, setOpenDate] = useState<string | null>(null);
  const [supplierSheet, setSupplierSheet] = useState(false);
  const [categoryModal, setCategoryModal] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const scrollRef = useRef<ScrollView>(null);

  const category = usePurchaseCategories({ active });
  useRefreshOnReturn({ active, storeId: store?.id, domains: PURCHASE_SCREEN_DOMAINS });
  // 매입 등록에서 임시 저장하고 돌아오면 바로 보이게, 화면에 돌아올 때마다 기기 안 목록을 다시 읽는다.
  const tempDrafts = usePurchaseTempDrafts();
  const { reload: reloadTempDrafts } = tempDrafts;
  useFocusEffect(useCallback(() => { if (active) void reloadTempDrafts(); }, [active, reloadTempDrafts]));
  const openPurchase = useCallback((id: string) => { setOpenDate(null); router.push(`/purchases/${id}`); }, []);
  const resetSupplier = useCallback(() => setSupplier(null), [setSupplier]);
  const ledger = usePurchaseLedger({ month, today, active, categories: category.categories, categoriesLoading: category.loading, supplier,
    onSupplierReset: resetSupplier, onOpenPurchase: openPurchase });

  function changeMonth(next: string) {
    if (next > today.slice(0, 7)) return;
    setOpenDate(null);
    setSelectedMonth(next);
  }
  function addOn(date: string) {
    setOpenDate(null);
    router.push({ pathname: '/purchases/new', params: { date } });
  }
  async function onRefresh() {
    setRefreshing(true);
    try { await Promise.all([ledger.refetchAll(), category.refetch()]); } finally { setRefreshing(false); }
  }
  const retry = useCallback(() => { void ledger.refetch(); }, [ledger.refetch]);
  const describe = useCallback((day: CalendarDay) => {
    const amount = ledger.amounts.get(day.date);
    return `${Number(day.date.slice(5, 7))}월 ${day.day}일${day.isToday ? ' 오늘' : ''}${amount ? ` 매입 ${amount}` : ' 기록 없음'}`;
  }, [ledger.amounts]);

  const summary = summaryState(ledger.summary, retry);
  const filterText = [ledger.filter.category, ledger.filter.supplier].filter(Boolean).join(' · ');
  const sheet = openDate ? ledger.dayRows(openDate) : { rows: [], total: 0 };
  const showBody = ledger.summary.kind !== 'error' || ledger.summary.stale;

  return (
    <SafeAreaView style={styles.container} edges={['left', 'right']}>
      <ScrollView keyboardShouldPersistTaps="handled" ref={scrollRef} contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void onRefresh(); }} tintColor={Colors.primary} />}>
        <LedgerMonthBar monthLabel={formatMonthLabel(month, today)} canNext={canGoNextMonth(month, today)}
          onPrev={() => changeMonth(shiftMonth(month, -1))} onNext={() => changeMonth(shiftMonth(month, 1))} tabs={TABS} activeTab={tab} onTab={setTab} />
        <LedgerSummaryCard title={ledger.title} state={summary} bars={{ items: ledger.bars, onSelect: changeMonth }} />
        {showReadOnly && <LedgerNote text={READ_ONLY_NOTE} />}
        {canWrite && tempDrafts.drafts.length > 0 && <LedgerNote text={`임시 저장한 매입이 ${tempDrafts.drafts.length}건 있어요`} actionLabel="이어서 적기"
          onAction={() => { setOpenDate(null); router.push('/purchases/new'); }} />}
        {ledger.summary.kind === 'error' && ledger.summary.stale && <LedgerNote text="마지막으로 받은 매입이에요. 다시 불러와 확인해 주세요." actionLabel="다시 불러오기" onAction={retry} />}
        {ledger.supplierNotice && <LedgerNote text="고른 거래처의 매입이 이 달에 없어 거래처 거르기를 풀었어요." actionLabel="확인" onAction={ledger.dismissSupplierNotice} />}
        {showBody && ledger.hasFilter && <LedgerNote text={`${filterText}만 보고 있어요`} actionLabel="풀기"
          onAction={() => { ledger.setCategory(null); setSupplier(null); }} />}
        {showBody && (tab === 'calendar'
          ? <>
            <AmountCalendar month={month} today={today} amounts={ledger.amounts} dashed={NO_DATES} loading={ledger.loading}
              describe={describe} onSelect={setOpenDate} testID="purchase-calendar" />
            {ledger.empty && !ledger.hasFilter && canWrite && <LedgerNote text="날짜를 눌러 매입을 추가해요" />}
          </>
          : <ListTab ledger={ledger} today={today} month={month} canWrite={canWrite} onSupplier={() => setSupplierSheet(true)} onClear={() => { ledger.setCategory(null); setSupplier(null); }} />)}
        {showBody && <PurchaseCategoryCard rows={ledger.categoryList} loading={ledger.loading}
          emptyNote={month === today.slice(0, 7) ? '이번 달 아직 없어요' : `${Number(month.slice(5, 7))}월엔 없었어요`}
          onSelect={next => { ledger.setCategory(next); setTab('list'); scrollRef.current?.scrollTo({ y: 0, animated: true }); }}
          onManage={canManageStore ? () => setCategoryModal(true) : undefined} />}
        {category.error && <LedgerNote text="카테고리를 불러오지 못했어요." actionLabel="다시 불러오기" onAction={() => { void category.refetch(); }} />}
      </ScrollView>
      <LedgerDaySheet date={openDate} today={today} rows={sheet.rows} total={sheet.total} scheduledOnly={false} what="매입"
        blockedReason={!canWrite ? READ_ONLY_NOTE : ledger.loading ? '매입을 불러오는 중이에요.' : null} onAdd={addOn} onClose={() => setOpenDate(null)} />
      <SupplierFilterSheet visible={supplierSheet} suppliers={ledger.suppliers} selected={ledger.filter.supplier}
        onSelect={next => { setSupplier(next); setSupplierSheet(false); }} onClose={() => setSupplierSheet(false)} />
      <CategoryManageModal visible={categoryModal} onClose={() => setCategoryModal(false)} title="매입 카테고리" removeConfirmHint="이 카테고리의 기존 매입은 기타로 이동해요." categories={category.categories} loading={category.loading} add={category.add}
        rename={async (oldName, newName) => { await category.rename(oldName, newName); if (ledger.filter.category === oldName) ledger.setCategory(newName); await ledger.refetch(); }}
        remove={async name => { await category.remove(name); if (ledger.filter.category === name) ledger.setCategory(null); await ledger.refetch(); }} />
    </SafeAreaView>
  );
}

type Ledger = ReturnType<typeof usePurchaseLedger>;

function ListTab({ ledger, today, month, canWrite, onSupplier, onClear }: { ledger: Ledger; today: string; month: string; canWrite: boolean; onSupplier: () => void; onClear: () => void }) {
  const supplierLabel = ledger.filter.supplier ?? '전체';
  return <>
    {ledger.suppliers.length > 1 && <Pressable onPress={onSupplier} accessibilityRole="button" accessibilityLabel={`거래처 거르기, 지금 ${supplierLabel}`} style={styles.supplier}>
      <Text style={styles.supplierText}>거래처 · {supplierLabel}</Text>
      <AppIcon name="chevron-down" size={16} color={Colors.gray600} />
    </Pressable>}
    {!ledger.loading && ledger.groups.length === 0
      ? <View style={styles.empty}>
        <Text style={styles.emptyTitle}>{ledger.hasFilter ? '고른 조건에 맞는 매입이 없어요' : `${Number(month.slice(5, 7))}월에 적은 매입이 아직 없어요`}</Text>
        {ledger.hasFilter
          ? <Pressable onPress={onClear} accessibilityRole="button" style={styles.emptyAction}><Text style={styles.emptyActionText}>전체 보기</Text></Pressable>
          : canWrite && <Text style={styles.emptyBody}>달력에서 날짜를 눌러 추가해요.</Text>}
      </View>
      : <LedgerGroupedList key={`${month}:${ledger.filter.category ?? ''}:${ledger.filter.supplier ?? ''}`} groups={ledger.groups} today={today} loading={ledger.loading} />}
  </>;
}

function summaryState(summary: Ledger['summary'], retry: () => void): LedgerSummaryState {
  if (summary.kind === 'loading') return { kind: 'loading', rows: [] };
  if (summary.kind === 'error') return { kind: 'error', title: '매입을 불러오지 못했어요', body: '금액을 확인할 수 없어 합계를 비워 두었어요.', onRetry: retry };
  return { kind: 'ready', amount: summary.amount, comparison: summary.comparison, rows: [] };
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  scroll: { paddingHorizontal: 16, paddingTop: 0, paddingBottom: 48, gap: 12 },
  supplier: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', gap: 4, minHeight: 44, paddingHorizontal: 8 },
  supplierText: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray600 },
  empty: { backgroundColor: Colors.white, borderRadius: 20, paddingHorizontal: 20, paddingVertical: 20, gap: 4 },
  emptyTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.gray700 },
  emptyBody: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 20, color: Colors.gray500 },
  emptyAction: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  emptyActionText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.action },
});

/** 더보기 바로가기 화면(상단 바 '매장 › 매입'). */
export default function PurchasesScreenRoute() {
  return <SectionShell title="매입"><PurchasesScreen /></SectionShell>;
}

