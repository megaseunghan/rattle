/**
 * S09 '매장별 추이': 매장마다 같은 높이 기준의 작은 막대 한 줄. 글자 탭 '이익 매출'(질문함 #13).
 * 줄을 누르면 위 카드가 그 매장으로 넘어간다.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { CardStyle, Type } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import { Skeleton } from '../skeleton';
import { NumericText } from '../ui/NumericText';
import { manWon, metricValue, type Cell, type SeriesItem, type TrendMetric } from './allStoresModel';

export interface TrendRow { id: string; name: string; cells: Cell[] }

interface Props {
  rows: TrendRow[];
  series: SeriesItem[];
  metric: TrendMetric;
  selectedId: string | null;
  loading: boolean;
  onMetric: (metric: TrendMetric) => void;
  onRow: (id: string) => void;
}

const MINI_HEIGHT = 44;
const NAME_WIDTH = 92;

export function StoreTrendCard({ rows, series, metric, selectedId, loading, onMetric, onRow }: Props) {
  const values = rows.map(row => row.cells.map(cell => metricValue(cell, metric)));
  const flat = values.flat().filter((value): value is number => value != null);
  const max = Math.max(1, ...flat.map(value => Math.max(0, value)));
  const min = Math.min(0, ...flat);
  const span = max - min;
  const zeroTop = max / span * MINI_HEIGHT;
  const last = series.length - 1;
  return <View style={styles.card}>
    <View style={styles.head}>
      <Text style={styles.title} accessibilityRole="header">매장별 추이</Text>
      <View style={styles.tabs} accessibilityRole="tablist">
        {(['profit', 'revenue'] as const).map(value => <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: metric === value }} onPress={() => onMetric(value)} style={styles.tab}>
          <Text style={[styles.tabText, metric === value && styles.tabTextOn]}>{value === 'profit' ? '이익' : '매출'}</Text>
        </Pressable>)}
      </View>
    </View>
    {rows.map((row, r) => {
      const cell = row.cells[last], value = values[r][last];
      const text = !cell?.hasRevenue ? '기록 없음' : value == null ? '확인 필요' : manWon(value);
      return <Pressable key={row.id} accessibilityRole="button" accessibilityLabel={`${row.name} ${text}, 카드로 넘기기`} accessibilityState={{ selected: selectedId === row.id }}
        onPress={() => onRow(row.id)} style={({ pressed }) => [styles.row, selectedId === row.id && styles.rowOn, pressed && styles.pressed]}>
        <View style={styles.name}>
          <Text style={styles.nameText} numberOfLines={1}>{row.name}</Text>
          {loading ? <Skeleton width={56} height={12} /> : <NumericText style={[styles.value, value == null && styles.valueUnknown, value != null && value < 0 && styles.valueNegative]} numberOfLines={1}>{text}</NumericText>}
        </View>
        <View style={styles.mini}>
          <View style={[styles.zero, { top: Math.min(zeroTop, MINI_HEIGHT - 1) }]} />
          {row.cells.map((item, i) => {
            const v = values[r][i];
            const on = i === last;
            if (loading) return <View key={i} style={styles.slot} />;
            if (v == null) return <View key={i} style={styles.slot}><View style={[styles.none, { top: Math.max(0, zeroTop - 8) }]} /></View>;
            const height = Math.max(2, Math.abs(v) / span * MINI_HEIGHT);
            return <View key={i} style={styles.slot}>
              <View style={[styles.fill, v >= 0 ? { top: zeroTop - height, height } : { top: zeroTop, height }, v < 0 ? styles.fillNegative : on && styles.fillOn]} />
            </View>;
          })}
        </View>
      </Pressable>;
    })}
    <View style={styles.axis}>{series.map((item, i) => <Text key={item.key} style={[styles.axisText, i === last && styles.axisTextOn]} numberOfLines={1}>{item.label}</Text>)}</View>
  </View>;
}

const styles = StyleSheet.create({
  card: { ...CardStyle, padding: 20, paddingTop: 12 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontFamily: Fonts.wantedBold, fontSize: Type.lg, color: Colors.black },
  tabs: { flexDirection: 'row' },
  tab: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  tabText: { fontFamily: Fonts.wantedMedium, fontSize: Type.md, color: Colors.gray400 },
  tabTextOn: { fontFamily: Fonts.wantedSemiBold, color: Colors.black },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 64, paddingVertical: 8, paddingHorizontal: 10, marginHorizontal: -10, borderRadius: 14 },
  rowOn: { backgroundColor: Colors.tinted },
  pressed: { backgroundColor: Colors.gray50 },
  name: { width: NAME_WIDTH, gap: 2 },
  nameText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.black },
  value: { fontSize: Type.sm, fontWeight: '600', color: Colors.black },
  valueUnknown: { color: Colors.gray500, fontWeight: '500' },
  valueNegative: { color: Colors.negative },
  mini: { flex: 1, minWidth: 0, height: MINI_HEIGHT, flexDirection: 'row', gap: 3 },
  zero: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: Colors.gray200 },
  slot: { flex: 1, height: '100%' },
  fill: { position: 'absolute', left: '15%', right: '15%', borderRadius: 3, backgroundColor: Colors.gray200 },
  fillOn: { backgroundColor: Colors.action },
  fillNegative: { backgroundColor: Colors.gray300 },
  none: { position: 'absolute', left: '15%', right: '15%', height: 8, borderRadius: 3, borderWidth: 1.2, borderStyle: 'dashed', borderColor: Colors.gray200 },
  axis: { flexDirection: 'row', gap: 3, marginLeft: NAME_WIDTH + 10, marginTop: 2 },
  axisText: { flex: 1, textAlign: 'center', fontFamily: Fonts.wantedRegular, fontSize: Type.xs, color: Colors.gray400 },
  axisTextOn: { fontFamily: Fonts.wantedSemiBold, color: Colors.black },
});
