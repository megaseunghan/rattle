/**
 * 달력 위 이번 달 합계 카드(S25 B안). 금액 + 지난달 비교 + 세부 최대 3행(이름 뒤 비율 칩, 홈 손익 세부와 같은 형식).
 * 불러오는 중은 값 자리만 스켈레톤, 실패는 0원 대신 안내 + 다시 불러오기, 빈 달은 안내 문구.
 * 매입·비용(S06 v2)은 비교 뒤 덧붙임 글(suffix)과 아래 세 달 막대(bars)를 더 쓴다. 매출은 둘 다 넘기지 않는다.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { CardStyle } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import type { MonthComparison, ShareChip } from '../../sales/salesMonth';
import type { MonthBar } from '../../ledger/spendMonth';
import { MonthCompareBars, MonthCompareBarsSkeleton } from './MonthCompareBars';
import { NumericText } from '../ui/NumericText';
import { Skeleton, SkeletonGroup } from '../skeleton';

export interface BreakdownRow {
  label: string;
  chip?: ShareChip | null;
  value: string;
}

export type LedgerSummaryState =
  | { kind: 'loading'; rows: readonly string[] }
  | { kind: 'error'; title: string; body: string; onRetry: () => void }
  | { kind: 'empty'; title: string; body: string; actionLabel?: string; onAction?: () => void }
  | { kind: 'ready'; amount: number; prefix?: string; suffix?: string; comparison: MonthComparison | null; rows: readonly BreakdownRow[] };

export interface LedgerSummaryBars {
  items: readonly MonthBar[];
  onSelect: (month: string) => void;
}

export function LedgerSummaryCard({ title, state, bars }: { title: string; state: LedgerSummaryState; bars?: LedgerSummaryBars }) {
  return <View style={s.card} testID="ledger-summary">
    <Text style={s.label}>{title}</Text>
    <SummaryBody state={state} />
    {bars && state.kind === 'loading' && <MonthCompareBarsSkeleton />}
    {bars && (state.kind === 'ready' || state.kind === 'empty') && <MonthCompareBars bars={bars.items} onSelect={bars.onSelect} />}
  </View>;
}

function SummaryBody({ state }: { state: LedgerSummaryState }) {
  if (state.kind === 'loading') {
    return <SkeletonGroup label={`불러오는 중`}>
      <Skeleton width="58%" height={26} style={s.skAmount} />
      <Skeleton width="46%" height={14} style={s.skCompare} />
      {state.rows.length > 0 && <View style={s.rows}>
        {state.rows.map(label => <View key={label} style={s.row}>
          <Text style={s.rowLabel}>{label}</Text>
          <View style={s.grow} />
          <Skeleton width={96} height={14} />
        </View>)}
      </View>}
    </SkeletonGroup>;
  }
  if (state.kind === 'error') {
    return <View style={s.message} accessibilityLiveRegion="polite">
      <Text style={s.messageTitle}>{state.title}</Text>
      <Text style={s.messageBody}>{state.body}</Text>
      <Pressable onPress={state.onRetry} accessibilityRole="button" style={s.action}><Text style={s.actionText}>다시 불러오기</Text></Pressable>
    </View>;
  }
  if (state.kind === 'empty') {
    return <View style={s.message}>
      <Text style={s.messageTitle}>{state.title}</Text>
      <Text style={s.messageBody}>{state.body}</Text>
      {state.actionLabel && state.onAction && <Pressable onPress={state.onAction} accessibilityRole="button" style={s.action}>
        <Text style={s.actionText}>{state.actionLabel}</Text>
      </Pressable>}
    </View>;
  }
  const comparison = state.comparison;
  return <>
    <Text style={s.amountLine} accessibilityLabel={`${Math.round(state.amount).toLocaleString('ko-KR')}원`}>
      <NumericText style={s.amount}>{Math.round(state.amount).toLocaleString('ko-KR')}</NumericText>
      <Text style={s.won}>원</Text>
    </Text>
    {(state.prefix || comparison || state.suffix) && <Text style={s.compare}>
      {state.prefix}
      {comparison && <>{comparison.lead} <Text style={comparison.direction === 'up' ? s.up : s.down}>{comparison.emphasis}</Text></>}
      {state.suffix ? `${comparison || state.prefix ? ' · ' : ''}${state.suffix}` : null}
    </Text>}
    {state.rows.length > 0 && <View style={s.rows}>
      {state.rows.map(row => <View key={row.label} style={s.row}>
        <Text style={s.rowLabel}>{row.label}</Text>
        {row.chip && <View style={[s.chip, row.chip.highlight && s.chipBlue]}>
          <NumericText style={[s.chipText, row.chip.highlight && s.chipTextBlue]}>{row.chip.text}</NumericText>
        </View>}
        <View style={s.grow} />
        <NumericText style={s.rowValue}>{row.value}</NumericText>
      </View>)}
    </View>}
  </>;
}

const s = StyleSheet.create({
  card: { ...CardStyle, paddingHorizontal: 20, paddingVertical: 18 },
  label: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray500 },
  amountLine: { marginTop: 4 },
  amount: { fontSize: 22, fontWeight: '600', color: Colors.black, letterSpacing: -0.3 },
  won: { fontFamily: Fonts.wantedSemiBold, fontSize: 18, color: Colors.black },
  compare: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 20, color: Colors.gray500, marginTop: 4 },
  up: { fontFamily: Fonts.wantedSemiBold, color: Colors.positive },
  down: { fontFamily: Fonts.wantedSemiBold, color: Colors.gray700 },
  rows: { marginTop: 14, paddingTop: 6, borderTopWidth: 1, borderTopColor: Colors.hairline },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36 },
  rowLabel: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray600 },
  chip: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: Colors.gray100 },
  chipBlue: { backgroundColor: Colors.bg },
  chipText: { fontSize: 12, fontWeight: '600', color: Colors.gray600 },
  chipTextBlue: { color: Colors.action },
  grow: { flex: 1 },
  rowValue: { fontSize: 14, fontWeight: '600', color: Colors.black },
  skAmount: { marginTop: 8 },
  skCompare: { marginTop: 8 },
  message: { marginTop: 6, gap: 2, alignItems: 'flex-start' },
  messageTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 17, color: Colors.gray700 },
  messageBody: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 20, color: Colors.gray500 },
  action: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 2 },
  actionText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.action },
});
