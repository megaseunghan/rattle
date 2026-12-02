/**
 * 금액 달력(S25 B안, 월요일 시작). 칸마다 짧은 금액(만 단위), 비어 있는 지난 날은 점선 칸, 오늘은 파랑, 미래 날은 누를 수 없다.
 * 이 달 최고 금액인 날은 짙은 파랑 칸에 흰 글자로 채운다(2026-12-01 사용자 요청).
 * 날짜를 누르면 부모가 하루 시트를 연다. 매입·비용(S06)도 같은 칸을 쓴다.
 */
import { memo, useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { CardStyle } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import { buildMondayGrid, CalendarDay, MONDAY_FIRST_LETTERS } from '../../calendar/monthGrid';
import { NumericText } from '../ui/NumericText';
import { Skeleton, SkeletonGroup } from '../skeleton';

export interface AmountCalendarProps {
  month: string;
  today: string;
  /** 날짜 → 칸에 적을 짧은 금액('12만'). 없는 날은 비어 있다. */
  amounts: ReadonlyMap<string, string>;
  /** 점선으로 보일 비어 있는 날 */
  dashed: ReadonlySet<string>;
  /** 짙은 파랑으로 채울 이 달 최고 금액인 날 */
  best?: ReadonlySet<string>;
  /** 미래 날이지만 누를 수 있는 날(예: 매달 나갈 고정비가 잡힌 날, S06 비용). 기본은 미래 날 모두 막힘. */
  openFuture?: ReadonlySet<string>;
  loading: boolean;
  legend?: string;
  /** 최고 금액 칸 설명(최고 날이 있을 때만 보인다) */
  bestLegend?: string;
  /** 화면 읽기 문구 */
  describe: (day: CalendarDay) => string;
  onSelect: (date: string) => void;
  testID?: string;
}

interface CellProps {
  day: CalendarDay;
  amount: string | undefined;
  dashed: boolean;
  best: boolean;
  /** 미래 날이어도 누를 수 있음 */
  open: boolean;
  loading: boolean;
  label: string;
  onSelect: (date: string) => void;
}

const Cell = memo(function Cell({ day, amount, dashed, best, open, loading, label, onSelect }: CellProps) {
  const hint = amount ?? (day.isToday ? '오늘' : '');
  const blocked = day.isFuture && !open;
  return <Pressable onPress={() => onSelect(day.date)} disabled={blocked || loading} accessibilityRole="button"
    accessibilityLabel={label} accessibilityState={{ disabled: blocked }}
    style={({ pressed }) => [s.cell, dashed && s.dashed, best && s.best, pressed && (best ? s.bestPressed : s.pressed)]}>
    <NumericText style={[s.day, day.isToday && s.todayText, day.isFuture && s.futureText, best && s.bestText]}>{day.day}</NumericText>
    {loading ? <Skeleton width="70%" height={10} radius={2} />
      : hint ? (amount
        ? <NumericText style={[s.amount, day.isToday && s.todayText, best && s.bestText]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{amount}</NumericText>
        : <Text style={[s.hint, day.isToday && s.todayText]}>{hint}</Text>) : null}
    {best && day.isToday && !loading ? <View style={s.todayDot} testID="today-dot" /> : null}
  </Pressable>;
});

export function AmountCalendar({ month, today, amounts, dashed, best = NO_BEST, openFuture = NO_BEST, loading, legend, bestLegend, describe, onSelect, testID }: AmountCalendarProps) {
  const grid = useMemo(() => buildMondayGrid(month, today), [month, today]);
  const body = grid.map((week, row) => <View key={row} style={s.week}>
    {week.map((day, column) => day
      ? <Cell key={day.date} day={day} amount={amounts.get(day.date)} dashed={!loading && dashed.has(day.date)}
        best={!loading && best.has(day.date)} open={openFuture.has(day.date)} loading={loading}
        label={describe(day)} onSelect={onSelect} />
      : <View key={`blank-${column}`} style={s.blank} />)}
  </View>);
  return <View style={s.card} testID={testID}>
    <View style={s.week}>{MONDAY_FIRST_LETTERS.map(letter => <Text key={letter} style={s.letter}>{letter}</Text>)}</View>
    {loading ? <SkeletonGroup label="달력 불러오는 중">{body}</SkeletonGroup> : body}
    {!loading && (legend || (bestLegend && best.size > 0)) && <View style={s.legends}>
      {bestLegend && best.size > 0 && <View style={s.legend}>
        <View style={s.bestMark} />
        <Text style={s.legendText}>{bestLegend}</Text>
      </View>}
      {legend && <View style={s.legend}>
        <View style={s.legendMark} />
        <Text style={s.legendText}>{legend}</Text>
      </View>}
    </View>}
  </View>;
}

const NO_BEST: ReadonlySet<string> = new Set();

const s = StyleSheet.create({
  card: { ...CardStyle, paddingHorizontal: 12, paddingVertical: 16 },
  week: { flexDirection: 'row' },
  letter: { flex: 1, textAlign: 'center', fontFamily: Fonts.wantedRegular, fontSize: 12, color: Colors.gray500, paddingBottom: 6 },
  blank: { flex: 1, height: 54, margin: 1 },
  cell: { flex: 1, height: 54, margin: 1, borderRadius: 12, borderWidth: 1.5, borderColor: 'transparent', alignItems: 'center', paddingTop: 7, gap: 3, minWidth: 0 },
  dashed: { borderColor: Colors.gray300, borderStyle: 'dashed' },
  pressed: { backgroundColor: Colors.gray100 },
  day: { fontSize: 14, fontWeight: '500', color: Colors.black },
  todayText: { color: Colors.action, fontWeight: '700' },
  futureText: { color: Colors.gray300 },
  best: { backgroundColor: Colors.totalBg },
  bestPressed: { backgroundColor: Colors.black },
  bestText: { color: Colors.white, fontWeight: '700' },
  // 오늘이 최고 날이면 파란 글자 대신 흰 점으로 오늘을 알린다.
  todayDot: { position: 'absolute', bottom: 4, width: 4, height: 4, borderRadius: 2, backgroundColor: Colors.white },
  amount: { fontSize: 11, fontWeight: '600', color: Colors.gray600, maxWidth: '100%', letterSpacing: -0.2 },
  hint: { fontFamily: Fonts.wantedMedium, fontSize: 11, color: Colors.gray400 },
  legends: { marginTop: 10, gap: 6, paddingHorizontal: 4 },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  bestMark: { width: 12, height: 12, borderRadius: 4, backgroundColor: Colors.totalBg },
  legendMark: { width: 12, height: 12, borderRadius: 4, borderWidth: 1.5, borderColor: Colors.gray300, borderStyle: 'dashed' },
  legendText: { fontFamily: Fonts.wantedRegular, fontSize: 12, color: Colors.gray500 },
});
