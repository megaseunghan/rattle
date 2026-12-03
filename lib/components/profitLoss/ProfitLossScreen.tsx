/**
 * S27 상세 손익(2026-12-02 확정 B안 v4). 홈 손익 칸을 키운 화면: 항목 탭(좌우 밀기) → 탭 아래 ‹ 11월 › → 막대 칸 →
 * 이익 계산·나눠 보기 → (비용) 고정 지출 → 월별 → n월 손익계산서. 매장 관리 권한만(경로 차단·서버 확인은 그대로).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { useLocalSearchParams } from 'expo-router';
import { openSection } from '../../navigation/sections';
import { Colors } from '../../../constants/colors';
import { CardStyle, Type } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import { useAuth } from '../../contexts/AuthContext';
import { useQueryScope } from '../../query';
import { AppIcon } from '../../icons/AppIcon';
import { useFixedExpenseMonth } from '../../hooks/useFixedExpenseMonth';
import { useProfitLossDaily } from '../../hooks/useProfitLossDaily';
import { useProfitLossYear } from '../../hooks/useProfitLossYear';
import { getErrorMessage } from '../../utils/error';
import { financialPeriod } from '../../utils/homeFinancialCard';
import { ErrorMessage } from '../ErrorMessage';
import { NumericText } from '../ui/NumericText';
import { PlBreakdownCard, PlCardSkeleton, PlProfitCalcCard } from './PlBreakdownCard';
import { PlFixedCard } from './PlFixedCard';
import { PlHeroCard } from './PlHeroCard';
import { PlItemSheet, type PlItemSheetContent } from './PlItemSheet';
import { PlMonthListCard } from './PlMonthListCard';
import { PlMonthSheet } from './PlMonthSheet';
import { PlNotice } from './PlNotice';
import { PlStatementSheet } from './PlStatementSheet';
import {
  breakdownLines, comparisonFor, dayBars, expenseItems, isMonthOnly, monthBars, periodTitle, PL_LABELS, PL_METRICS,
  previousWeekSameDays, profitCalc, purchaseSuppliers, shiftMonth, splitFixed, weekBars,
  type PlLine, type PlMetric, type PlPeriod,
} from './plModel';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const SWIPE_DISTANCE = 60;

const SECTION_OF = { '/pos': 'sales', '/purchases': 'purchases', '/payroll': 'payroll', '/expenses': 'expenses' } as const;
function openWithMonth(pathname: keyof typeof SECTION_OF, month: string) {
  openSection(SECTION_OF[pathname], month);
}

export function ProfitLossScreen() {
  const { store } = useAuth();
  const scope = useQueryScope();
  const params = useLocalSearchParams<{ yearMonth?: string }>();
  const requested = typeof params.yearMonth === 'string' && MONTH.test(params.yearMonth) ? params.yearMonth : null;
  const { month: currentMonth } = financialPeriod();
  const currentYear = Number(currentMonth.slice(0, 4));
  const [month, setMonth] = useState(requested && requested <= currentMonth ? requested : currentMonth);
  const [metricIndex, setMetricIndex] = useState(0);
  const [period, setPeriod] = useState<PlPeriod>('month');
  const [selectedBar, setSelectedBar] = useState<number | null>(null);
  const [monthSheet, setMonthSheet] = useState(false);
  const [statement, setStatement] = useState(false);
  const [item, setItem] = useState<PlItemSheetContent | null>(null);
  const metric = PL_METRICS[metricIndex];
  const monthOnly = isMonthOnly(metric);
  const view: PlPeriod = monthOnly ? 'month' : period;
  const year = Number(month.slice(0, 4));
  const monthNo = Number(month.slice(5, 7));

  // 매장·계정이 바뀌면 열린 시트를 닫는다(이전 매장 자료가 남지 않게).
  useEffect(() => { setMonthSheet(false); setStatement(false); setItem(null); setSelectedBar(null); }, [store?.id, scope]);

  const yearData = useProfitLossYear(year, true, currentYear);
  const rows = useMemo(() => yearData.rows ?? [], [yearData.rows]);
  const data = rows.find(row => row.month === monthNo)?.data;
  const daily = useProfitLossDaily(month, view === 'month' && month === currentMonth && !monthOnly, view !== 'month');
  const fixed = useFixedExpenseMonth(month, metric === 'expense');

  // ?yearMonth로 들어오면 그 달 손익계산서를 화면당 한 번만 연다. 자료가 오기 전에 다른 달로 옮기면 열지 않는다
  // (나중에 돌아왔을 때 저절로 열리거나 달 바꾸기 시트가 닫히는 순간 겹쳐 뜨지 않게, 교차검증 L3).
  const opened = useRef(false);
  useEffect(() => {
    if (!requested || opened.current) return;
    if (month !== requested) { opened.current = true; return; }
    if (!data) return;
    opened.current = true;
    setStatement(true);
  }, [requested, data, month]);

  const changeMonth = useCallback((next: string) => {
    if (next > currentMonth) return;
    setMonth(next); setPeriod('month'); setSelectedBar(null);
  }, [currentMonth]);
  const changeMetric = useCallback((next: number) => {
    if (next < 0 || next >= PL_METRICS.length) return;
    setMetricIndex(next); setSelectedBar(null);
  }, []);

  const swipe = useMemo(() => Gesture.Pan().activeOffsetX([-24, 24]).failOffsetY([-14, 14]).maxPointers(1)
    .onEnd(event => {
      if (Math.abs(event.translationX) < SWIPE_DISTANCE) return;
      scheduleOnRN(changeMetric, metricIndex + (event.translationX < 0 ? 1 : -1));
    }), [changeMetric, metricIndex]);

  const bars = useMemo(() => view === 'month' ? monthBars(rows, month, currentMonth, metric)
    : view === 'day' ? dayBars(daily.daily, daily.endDate, daily.today, metric)
    : weekBars(daily.daily, daily.endDate, daily.today, metric), [view, rows, month, currentMonth, metric, daily.daily, daily.endDate, daily.today]);
  const revenueBars = useMemo(() => view === 'month' ? monthBars(rows, month, currentMonth, 'revenue')
    : view === 'day' ? dayBars(daily.daily, daily.endDate, daily.today, 'revenue')
    : weekBars(daily.daily, daily.endDate, daily.today, 'revenue'), [view, rows, month, currentMonth, daily.daily, daily.endDate, daily.today]);
  const index = view === 'month' ? bars.findIndex(bar => bar.month === month)
    : selectedBar == null || selectedBar >= bars.length ? bars.length - 1 : selectedBar;
  const bar = bars[index];
  const revenue = revenueBars.find(item => item.key === bar?.key)?.value.amount ?? null;
  const share = metric !== 'profit' && metric !== 'revenue' && bar?.value.amount != null && revenue ? Math.round(bar.value.amount / revenue * 100) : null;
  const sameDay = daily.sameDay ? { now: daily.sameDay.now?.[metric] ?? null, base: daily.sameDay.base?.[metric] ?? null } : null;
  const weekBase = view === 'week' && bar?.current ? previousWeekSameDays(daily.daily, daily.today, metric) : null;
  const { comparison, label, hidden: comparisonHidden } = comparisonFor({ period: view, bars, index, metric, sameDay, weekBase });
  const heroLoading = view === 'month' ? yearData.loading && !rows.length : daily.loading && !bars.length;
  const periodName = data ? periodTitle(monthBars(rows, month, currentMonth, 'revenue').find(item => item.month === month), 'month', daily.today) : `${monthNo}월`;

  const openLine = (line: PlLine) => {
    if (!data || metric === 'profit') return;
    const base = `${periodName} · ${PL_LABELS[metric]}의 ${line.percent ?? '-'}%`;
    const common = { title: line.label, subtitle: base, amount: line.amount };
    if (metric === 'revenue') setItem({ ...common, items: null, hint: '날짜별 매출은 매출 화면에서 볼 수 있어요.', linkLabel: '매출에서 보기', onLink: () => openWithMonth('/pos', month) });
    else if (metric === 'purchase') setItem({ ...common, items: purchaseSuppliers(data, line.label), hint: '이 분류의 거래처가 없어요.', linkLabel: '매입 목록에서 보기', onLink: () => openWithMonth('/purchases', month) });
    else if (metric === 'labor') setItem({ ...common, items: null, hint: line.estimate ? '작성한 급여 명세와 일용 기록으로 낸 예상 금액이에요.' : '사람별 금액은 인건비 화면에서 볼 수 있어요.', linkLabel: '인건비에서 보기', onLink: () => openWithMonth('/payroll', month) });
    else setItem({ ...common, items: line.key.startsWith('expense:') && fixed.rows ? expenseItems(fixed.rows, line.key.slice(8)) : null,
      hint: line.key === 'cardFee' ? '카드 매출로 낸 예상 금액이에요.' : '항목별 금액은 비용 화면에서 볼 수 있어요.', linkLabel: '비용 목록에서 보기', onLink: () => openWithMonth('/expenses', month) });
  };

  const refresh = async () => { await Promise.all([yearData.refetch(), daily.refetch(), metric === 'expense' ? fixed.refetch() : Promise.resolve()]); };
  const minYear = Math.min(currentYear, Number((store?.created_at ?? '').slice(0, 4)) || currentYear - 5);
  const firstMonth = year <= minYear && monthNo === 1;
  const fixedSplit = fixed.rows && fixed.rules ? splitFixed(fixed.rows, fixed.rules, month) : null;
  const laborMissing = data && data.laborCost == null && (metric === 'labor' || metric === 'profit');
  const employerMissing = data && data.laborCost != null && data.employerInsurance === null && (metric === 'labor' || metric === 'profit');
  const noRevenue = data && !data.hasRevenueRecords && view === 'month' && (metric === 'profit' || metric === 'revenue');

  return <View style={styles.root}>
    <ScrollView keyboardShouldPersistTaps="handled" stickyHeaderIndices={[0]} contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={false} onRefresh={() => { void refresh(); }} />}>
      <View style={styles.tabsWrap}>
        <View style={styles.tabs} accessibilityRole="tablist" accessibilityLabel="항목">
          {PL_METRICS.map((id, i) => <Pressable key={id} onPress={() => changeMetric(i)} accessibilityRole="tab" accessibilityState={{ selected: i === metricIndex }}
            style={({ pressed }) => [styles.tab, pressed && styles.pressed]}>
            <Text style={[styles.tabText, i === metricIndex && styles.tabOn]}>{PL_LABELS[id]}</Text>
          </Pressable>)}
        </View>
      </View>
      <View style={styles.monthNav}>
        <Pressable onPress={() => changeMonth(shiftMonth(month, -1))} disabled={firstMonth} accessibilityRole="button" accessibilityLabel="이전 달"
          accessibilityState={{ disabled: firstMonth }} style={styles.arrow}>
          <AppIcon name="chevron-back" size={20} color={firstMonth ? Colors.gray300 : Colors.gray700} />
        </Pressable>
        <Pressable onPress={() => setMonthSheet(true)} accessibilityRole="button" accessibilityLabel={`${year === currentYear ? '' : `${year}년 `}${monthNo}월, 달 바꾸기`} style={styles.monthButton}>
          <NumericText style={styles.monthText}>{year === currentYear ? '' : `${year}년 `}{monthNo}월</NumericText>
          <AppIcon name="chevron-down" size={16} color={Colors.gray600} accessible={false} />
        </Pressable>
        <Pressable onPress={() => changeMonth(shiftMonth(month, 1))} disabled={month >= currentMonth} accessibilityRole="button" accessibilityLabel="다음 달"
          accessibilityState={{ disabled: month >= currentMonth }} style={styles.arrow}>
          <AppIcon name="chevron-forward" size={20} color={month >= currentMonth ? Colors.gray300 : Colors.gray700} />
        </Pressable>
      </View>
      {yearData.denied ? <ErrorMessage message="이 매장 손익을 볼 권한이 없어요." />
        : yearData.error && !rows.length ? <ErrorMessage message={getErrorMessage(yearData.error, '손익을 불러오지 못했어요.')} onRetry={() => { void yearData.refetch(); }} />
        : <GestureDetector gesture={swipe}>
          <View style={styles.cards} accessibilityHint="좌우로 밀면 항목을 바꿔요">
            <PlHeroCard metric={metric} period={view} monthOnly={monthOnly} onPeriod={next => { setPeriod(next); setSelectedBar(null); }}
              title={periodTitle(bar, view, daily.today)} value={bar?.value ?? null} share={share}
              comparison={comparison} comparisonLabel={label} comparisonLoading={view === 'month' && !!bar?.current && daily.loading} comparisonHidden={!!comparisonHidden}
              emptyText={daily.denied ? '이 매장 손익을 볼 권한이 없어요' : daily.error ? '막대를 그릴 자료가 없어요' : '이 기간 기록이 없어요'}
              bars={bars} selected={index} loading={heroLoading}
              onSelectBar={i => { const picked = bars[i]; if (view === 'month' && picked?.month) changeMonth(picked.month); else setSelectedBar(i); }} />
            {view !== 'month' && daily.error && !daily.denied && <PlNotice text="일별 자료를 불러오지 못했어요" action="다시 불러오기" onAction={() => { void daily.refetch(); }} />}
            {laborMissing && <PlNotice text={`급여 명세나 조건이 없는 직원이 ${data.missingWageEmployeeIds?.length ?? 0}명 있어 인건비와 이익을 아직 몰라요`}
              action="확인하기" onAction={() => openWithMonth('/payroll', month)} />}
            {employerMissing && <PlNotice text={`${monthNo}월 사업주 부담 4대보험 요율을 확인하지 못해 인건비와 이익을 아직 몰라요`} />}
            {noRevenue && <PlNotice text={`${monthNo}월은 매출 기록이 없어 ${metric === 'profit' ? '이익을 볼 수 없어요' : '매출을 보여 줄 수 없어요'}`}
              action="매출 적기" onAction={() => openWithMonth('/pos', month)} />}
            {!data ? <PlCardSkeleton rows={4} />
              : metric === 'profit' ? <PlProfitCalcCard lines={profitCalc(data)} />
              : <PlBreakdownCard metric={metric} periodNote={view === 'month' ? undefined : `${monthNo}월 전체`} lines={metric === 'labor' && data.laborCost == null ? [] : breakdownLines(data, metric)}
                emptyText={metric === 'labor' && data.laborCost == null ? '급여 명세를 다 쓰면 나눠 볼 수 있어요' : '이 달에는 기록이 없어요'} onPressLine={openLine} />}
            {metric === 'expense' && (fixed.loading ? <PlCardSkeleton rows={2} />
              : fixed.error ? <PlNotice text="고정 지출을 불러오지 못했어요" action="다시 불러오기" onAction={() => { void fixed.refetch(); }} />
              : fixedSplit && (fixedSplit.paid.length + fixedSplit.pending.length > 0)
                ? <PlFixedCard key={month} split={fixedSplit} onWrite={() => openWithMonth('/expenses', month)} onManage={() => openWithMonth('/expenses', month)} /> : null)}
          </View>
        </GestureDetector>}
      {rows.length > 0 && <PlMonthListCard key={`${year}:${metric}`} year={year} rows={rows} metric={metric} selectedMonth={monthNo}
        onPick={m => changeMonth(`${year}-${String(m).padStart(2, '0')}`)} />}
      {!!data && <Pressable onPress={() => setStatement(true)} accessibilityRole="button" accessibilityLabel={`${monthNo}월 손익계산서 보기`}
        style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}>
        <View style={styles.linkText}>
          <Text style={styles.linkTitle}>{monthNo}월 손익계산서</Text>
          <Text style={styles.linkSub}>매출·매입·인건비·비용을 순서대로 봐요</Text>
        </View>
        <AppIcon name="chevron-forward" size={18} color={Colors.gray400} accessible={false} />
      </Pressable>}
    </ScrollView>
    <PlMonthSheet visible={monthSheet} onClose={() => setMonthSheet(false)} selected={month} currentMonth={currentMonth} minYear={minYear} onPick={changeMonth} />
    <PlStatementSheet visible={statement} onClose={() => setStatement(false)} month={month} periodName={periodName} data={data} />
    <PlItemSheet content={item} onClose={() => setItem(null)} />
  </View>;
}


const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { paddingHorizontal: 20, paddingBottom: 48, gap: 12 },
  tabsWrap: { backgroundColor: Colors.homeCanvas, marginHorizontal: -20, paddingHorizontal: 20 },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16 },
  tab: { minHeight: 48, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  tabText: { fontFamily: Fonts.wantedMedium, fontSize: Type.lg, color: Colors.gray400 },
  tabOn: { fontFamily: Fonts.wantedBold, color: Colors.black },
  monthNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  arrow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  monthButton: { minHeight: 44, minWidth: 80, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 8 },
  monthText: { fontSize: Type.lg, fontWeight: '700', color: Colors.black },
  cards: { gap: 12 },
  linkRow: { ...CardStyle, minHeight: 64, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 14, gap: 8 },
  linkText: { flex: 1, gap: 2 },
  linkTitle: { fontFamily: Fonts.wantedBold, fontSize: Type.md, color: Colors.black },
  linkSub: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  pressed: { opacity: 0.65 },
});
