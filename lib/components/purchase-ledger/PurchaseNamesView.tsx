/* design-system: DESIGN.md 「회색 바탕·흰 카드」, 매입 S06 v2 목록과 같은 결 — 파트타이머 매입(PN2, 2026-12-05).
 * 맨 위 작은 ‹ 12월 ›(달력|목록 탭 없음) → 안내 한 줄 → 날짜별 흰 카드(합계 없음) → 줄마다 거래처 + 품목 이름 전부.
 * 금액·수량·화살표가 없고 누를 수 없다. 불러오는 중·빈 달·오류(이전 목록 유지)·당겨서 새로고침을 나눠 보인다. */
import { useCallback, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { CardStyle } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import { canGoNextMonth, formatMonthLabel, shiftMonth } from '../../calendar/monthGrid';
import { WEEKDAY_LETTERS, weekdayOf } from '../../work/dates';
import { usePurchaseNames } from '../../hooks/usePurchaseNames';
import type { PurchaseNameRow } from '../../types/purchaseNameRow';
import { AppIcon } from '../../icons/AppIcon';
import { ErrorMessage } from '../ErrorMessage';
import { LedgerNote } from '../ledger/LedgerNote';
import { Skeleton, SkeletonGroup } from '../skeleton';
import { NumericText } from '../ui/NumericText';

export const PURCHASE_NAMES_NOTE = '매입은 사장·점장·직원이 적어요. 여기서는 품목 이름만 보여요.';
const SKELETON_ROWS = 4;

export interface PurchaseNamesViewProps {
  month: string;
  today: string;
  active: boolean;
  onMonthChange: (next: string) => void;
}

interface DayGroup {
  date: string;
  rows: readonly PurchaseNameRow[];
}

function dayHeader(date: string): string {
  return `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일 ${WEEKDAY_LETTERS[weekdayOf(date)]}요일`;
}

function groupByDate(rows: readonly PurchaseNameRow[]): DayGroup[] {
  const byDate = new Map<string, PurchaseNameRow[]>();
  for (const row of rows) byDate.set(row.purchase_date, [...(byDate.get(row.purchase_date) ?? []), row]);
  return [...byDate.entries()].sort(([a], [b]) => (a < b ? 1 : -1)).map(([date, list]) => ({ date, rows: list }));
}

/** 품목이 있으면 품목 이름, 없으면('금액별' 매입) 카테고리 이름. */
function namesText(row: PurchaseNameRow): string {
  return (row.item_names.length > 0 ? row.item_names : row.category_names).join(', ');
}

export function PurchaseNamesView({ month, today, active, onMonthChange }: PurchaseNamesViewProps) {
  const names = usePurchaseNames(month, active);
  const [refreshing, setRefreshing] = useState(false);
  const groups = useMemo(() => groupByDate(names.rows), [names.rows]);
  const retry = useCallback(() => { void names.refetch(); }, [names.refetch]);
  async function onRefresh() {
    setRefreshing(true);
    try { await names.refetch(); } finally { setRefreshing(false); }
  }

  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false} testID="purchase-names"
    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void onRefresh(); }} tintColor={Colors.primary} />}>
    <MonthRow label={formatMonthLabel(month, today)} canNext={canGoNextMonth(month, today)}
      onPrev={() => onMonthChange(shiftMonth(month, -1))} onNext={() => onMonthChange(shiftMonth(month, 1))} />
    <LedgerNote text={PURCHASE_NAMES_NOTE} />
    {names.loaded && names.error && <LedgerNote text="마지막으로 받은 매입이에요. 다시 불러와 확인해 주세요." actionLabel="다시 불러오기" onAction={retry} />}
    {!names.loaded && names.error
      ? <ErrorMessage message="매입을 불러오지 못했어요." onRetry={retry} />
      : !names.loaded ? <NamesSkeleton />
      : groups.length === 0
        ? <View style={s.empty}><Text style={s.emptyTitle}>{`${Number(month.slice(5, 7))}월에 적은 매입이 아직 없어요`}</Text></View>
        : <NameGroups groups={groups} today={today} />}
  </ScrollView>;
}

function MonthRow({ label, canNext, onPrev, onNext }: { label: string; canNext: boolean; onPrev: () => void; onNext: () => void }) {
  return <View style={s.monthRow}>
    <Pressable onPress={onPrev} accessibilityRole="button" accessibilityLabel="이전 달" style={s.arrow} hitSlop={4}>
      <AppIcon name="chevron-back" size={20} color={Colors.gray600} />
    </Pressable>
    <NumericText style={s.month} accessibilityRole="header">{label}</NumericText>
    <Pressable onPress={onNext} disabled={!canNext} accessibilityRole="button" accessibilityLabel="다음 달"
      accessibilityState={{ disabled: !canNext }} style={s.arrow} hitSlop={4}>
      <AppIcon name="chevron-forward" size={20} color={canNext ? Colors.gray600 : Colors.gray300} />
    </Pressable>
  </View>;
}

function NamesSkeleton() {
  return <View style={s.card}>
    <SkeletonGroup label="매입 불러오는 중">
      {Array.from({ length: SKELETON_ROWS }, (_, index) => <View key={index} style={s.skRow}>
        <Skeleton width="45%" height={15} /><Skeleton width="70%" height={12} style={s.skSub} />
      </View>)}
    </SkeletonGroup>
  </View>;
}

function NameGroups({ groups, today }: { groups: readonly DayGroup[]; today: string }) {
  return <View style={s.card} testID="purchase-name-groups">
    {groups.map((group, index) => <View key={group.date} style={index > 0 && s.groupGap}>
      <View style={s.head} accessible accessibilityRole="header" accessibilityLabel={`${dayHeader(group.date)}${group.date === today ? ' 오늘' : ''}`}>
        <Text style={s.day}>{dayHeader(group.date)}</Text>
        {group.date === today && <View style={s.todayChip}><Text style={s.todayText}>오늘</Text></View>}
      </View>
      {group.rows.map(row => <NameRow key={row.purchase_id} row={row} />)}
    </View>)}
  </View>;
}

function NameRow({ row }: { row: PurchaseNameRow }) {
  const title = row.supplier?.trim() || '거래처 없음';
  const text = namesText(row);
  return <View style={s.row} accessible accessibilityLabel={text ? `${title}, ${text}` : title}>
    <Text style={s.title}>{title}</Text>
    {!!text && <Text style={s.names}>{text}</Text>}
  </View>;
}

const s = StyleSheet.create({
  scroll: { paddingHorizontal: 16, paddingTop: 0, paddingBottom: 48, gap: 12 },
  monthRow: { flexDirection: 'row', alignItems: 'center', minHeight: 48 },
  arrow: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  month: { fontSize: 17, fontWeight: '700', color: Colors.black, minWidth: 48, textAlign: 'center' },
  card: { ...CardStyle, paddingHorizontal: 20, paddingVertical: 12 },
  groupGap: { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: Colors.hairline },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36 },
  day: { fontFamily: Fonts.wantedMedium, fontSize: 13, color: Colors.gray500 },
  todayChip: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, backgroundColor: Colors.bg },
  todayText: { fontFamily: Fonts.wantedSemiBold, fontSize: 11, color: Colors.action },
  row: { paddingVertical: 10, minHeight: 44 },
  title: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, lineHeight: 21, color: Colors.black },
  names: { fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 20, color: Colors.gray600, marginTop: 2 },
  empty: { backgroundColor: Colors.white, borderRadius: 20, paddingHorizontal: 20, paddingVertical: 20 },
  emptyTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.gray700 },
  skRow: { minHeight: 56, justifyContent: 'center' },
  skSub: { marginTop: 6 },
});
