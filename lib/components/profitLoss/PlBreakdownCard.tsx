/* S27 '이익 계산'(영업이익 탭)과 '○○ 나눠 보기'(가로 비율 막대, 가장 큰 항목만 파랑 칩, 줄을 누르면 세부 시트). */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { CardStyle, Type } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { NumericText } from '../ui/NumericText';
import { Skeleton, SkeletonGroup } from '../skeleton';
import { PL_LABELS, wonText, type PlLine, type PlMetric, type ProfitCalcLine } from './plModel';

export function PlCardHeader({ title, side }: { title: string; side?: string }) {
  return <View style={styles.header}>
    <Text style={styles.heading} accessibilityRole="header">{title}</Text>
    {!!side && <Text style={styles.side}>{side}</Text>}
  </View>;
}

export function PlCardSkeleton({ rows = 3 }: { rows?: number }) {
  return <SkeletonGroup label="불러오는 중이에요" style={[styles.card, styles.skeleton]}>
    <Skeleton width="36%" height={18} />
    {Array.from({ length: rows }, (_, index) => <View key={index} style={styles.skeletonRow}><Skeleton width="34%" height={14} /><Skeleton width="28%" height={14} /></View>)}
  </SkeletonGroup>;
}

export function PlProfitCalcCard({ lines }: { lines: ProfitCalcLine[] }) {
  const ready = lines.every(line => line.value.amount != null);
  return <View style={styles.card} testID="pl-profit-calc">
    <PlCardHeader title="이익 계산" side={ready ? '비율은 매출 대비예요' : undefined} />
    {lines.map(line => {
      const result = line.key === 'profit';
      return <View key={line.key} style={[styles.row, result && styles.resultRow]} accessible
        accessibilityLabel={`${line.label.startsWith('− ') ? `빼기 ${line.label.slice(2)}` : line.label.replace(/^= /, '')} ${wonText(line.value)}${line.percent != null ? `, 매출의 ${line.percent}%` : ''}`}>
        <View style={styles.rowTop}>
          <View style={styles.name}>
            <Text style={[styles.label, result && styles.labelStrong]} numberOfLines={1}>{line.label}</Text>
            {line.percent != null && <NumericText style={[styles.chip, result && line.percent >= 0 && styles.chipTop]}>{line.percent}%</NumericText>}
          </View>
          <NumericText style={[styles.amount, line.value.amount == null && styles.amountMissing,
            result && line.value.amount != null && line.value.amount < 0 && styles.negative]}>{wonText(line.value)}</NumericText>
        </View>
        {line.ratio != null && <View style={styles.track}>
          <View style={[styles.fill, { width: `${line.ratio * 100}%` }, line.key === 'revenue' && styles.fillBase, result && styles.fillProfit]} />
        </View>}
      </View>;
    })}
  </View>;
}

interface BreakdownProps {
  metric: Exclude<PlMetric, 'profit'>;
  lines: PlLine[];
  /** 줄이 없을 때 안내 */
  emptyText: string;
  onPressLine: (line: PlLine) => void;
  /** 막대가 일·주일 때 '11월 전체'처럼 이 카드가 보는 기간 */
  periodNote?: string;
}

export function PlBreakdownCard({ metric, lines, emptyText, onPressLine, periodNote }: BreakdownProps) {
  return <View style={styles.card} testID="pl-breakdown">
    <PlCardHeader title={`${PL_LABELS[metric]} 나눠 보기`} side={[periodNote, lines.length ? `비율은 ${PL_LABELS[metric]} 대비예요` : ''].filter(Boolean).join(' · ') || undefined} />
    {!lines.length && <Text style={styles.empty}>{emptyText}</Text>}
    {lines.map(line => <Pressable key={line.key} onPress={() => onPressLine(line)} accessibilityRole="button"
      accessibilityLabel={`${line.label} ${wonText(line.amount)}${line.percent != null ? `, ${line.percent}%` : ''}${line.estimate ? ', 예상' : ''}, 자세히 보기`}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      <View style={styles.rowTop}>
        <View style={styles.name}>
          <Text style={styles.label} numberOfLines={1}>{line.label}</Text>
          {line.percent != null && <NumericText style={[styles.chip, line.top && styles.chipTop]}>{line.percent}%</NumericText>}
          {line.estimate && <Text style={styles.chipText}>예상</Text>}
        </View>
        <NumericText style={styles.amount}>{wonText(line.amount)}</NumericText>
        <AppIcon name="chevron-forward" size={16} color={Colors.gray400} accessible={false} />
      </View>
      {line.percent != null && <View style={styles.track}>
        <View style={[styles.fill, { width: `${Math.min(100, Math.max(0, line.percent))}%` }, line.top && styles.fillTop]} />
      </View>}
    </Pressable>)}
  </View>;
}

const styles = StyleSheet.create({
  card: { ...CardStyle, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 10 },
  skeleton: { gap: 14, paddingBottom: 18 },
  skeletonRow: { flexDirection: 'row', justifyContent: 'space-between' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 32, marginBottom: 6 },
  heading: { fontFamily: Fonts.wantedBold, fontSize: Type.lg, color: Colors.black },
  side: { flexShrink: 1, fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, textAlign: 'right' },
  empty: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, paddingVertical: 10 },
  row: { minHeight: 52, justifyContent: 'center', paddingVertical: 8, gap: 8 },
  resultRow: { borderTopWidth: 1, borderTopColor: Colors.hairline, marginTop: 2, paddingTop: 12 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 },
  label: { flexShrink: 1, fontFamily: Fonts.wantedMedium, fontSize: Type.md, color: Colors.gray800 },
  labelStrong: { fontFamily: Fonts.wantedBold, color: Colors.black },
  chip: { fontSize: 12, fontWeight: '600', color: Colors.gray600, backgroundColor: Colors.gray100, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' },
  chipTop: { color: Colors.action, backgroundColor: Colors.bg },
  chipText: { fontFamily: Fonts.wantedSemiBold, fontSize: 12, color: Colors.gray600, backgroundColor: Colors.gray100, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' },
  amount: { fontSize: Type.md, fontWeight: '600', color: Colors.black, textAlign: 'right' },
  amountMissing: { color: Colors.gray600 },
  negative: { color: Colors.negative },
  track: { height: 6, borderRadius: 3, backgroundColor: Colors.gray100, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3, backgroundColor: Colors.gray300 },
  fillBase: { backgroundColor: Colors.gray300 },
  fillTop: { backgroundColor: Colors.action },
  fillProfit: { backgroundColor: Colors.positive },
  pressed: { opacity: 0.65 },
});
