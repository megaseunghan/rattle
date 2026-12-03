/* design-system: DESIGN.md 인건비(S05) — 맨 위 '○월 인건비 · 오늘까지' 한 장. 금액은 세전, 비율은 손익 권한이 있을 때만. */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { revenueRatio, type LaborTotals } from '../../payroll/adminLabor';
import { ErrorMessage } from '../ErrorMessage';
import { Skeleton, SkeletonGroup } from '../skeleton';
import { InfoNote, payrollText } from './payrollUi';

export interface RevenueState {
  /** 손익을 볼 수 있는지. false면 비율을 숨긴다 */
  allowed: boolean;
  value: number | null;
  loading: boolean;
  error: boolean;
}

interface Props {
  month: number;
  /** 이번 달이면 '오늘까지', 지난 달이면 '한 달' */
  isCurrentMonth: boolean;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  totals: LaborTotals;
  projected: number | null;
  revenue: RevenueState;
  /** 명세가 아직 없는 파트타이머 수 — 합계에서 빠져 있음을 알린다(0원으로 오해하지 않게) */
  partPending: number;
  /** 급여 조건 이력만 못 불러왔을 때. 목록은 그대로 두고 여기서만 다시 불러온다 */
  historyError: boolean;
  historyRetrying: boolean;
  onRetryHistory: () => void;
}

const won = (value: number) => `${Math.round(value).toLocaleString('ko-KR')}원`;

function RatioText({ amount, revenue }: { amount: number | null; revenue: RevenueState }) {
  if (!revenue.allowed || revenue.loading || revenue.error) return null;
  const ratio = revenueRatio(amount, revenue.value);
  if (ratio == null) return null;
  return <Text style={s.ratio}>매출의 {ratio.toFixed(1)}%</Text>;
}

export function LaborSummaryCard({ month, isCurrentMonth, loading, error, onRetry, totals, projected, revenue, partPending, historyError, historyRetrying, onRetryHistory }: Props) {
  const label = `${month}월 인건비 · ${isCurrentMonth ? '오늘까지' : '한 달'}`;
  if (loading) return <View style={s.card}>
    <Text style={s.label}>{label}</Text>
    <SkeletonGroup label="인건비 불러오는 중" style={s.skeleton}>
      <Skeleton width="62%" height={28} /><Skeleton width="48%" height={14} radius={6} /><Skeleton width="100%" height={10} radius={5} />
      <Skeleton width="100%" height={14} radius={6} /><Skeleton width="100%" height={14} radius={6} />
    </SkeletonGroup>
  </View>;
  if (error) return <View style={s.card}>
    <Text style={s.label}>{label}</Text>
    <ErrorMessage message="인건비를 불러오지 못했어요." onRetry={onRetry} />
  </View>;
  const total = totals.total;
  const regularShare = total && total > 0 && totals.regular != null ? totals.regular / total : 0;
  return <View style={s.card}>
    <Text style={s.label}>{label}</Text>
    {total == null
      ? <Text style={s.unknown}>확인 필요</Text>
      : <Text style={s.big} accessibilityLabel={`${label} ${won(total)}`}>{Math.round(total).toLocaleString('ko-KR')}<Text style={s.won}>원</Text></Text>}
    {total == null && !historyError && <Text style={s.sub}>급여 조건 이력을 확인할 수 없는 직원이 있어요. 직원 정보를 확인해 주세요.</Text>}
    {historyError && <Pressable accessibilityRole="button" onPress={onRetryHistory} disabled={historyRetrying} accessibilityState={{ disabled: historyRetrying, busy: historyRetrying }}
      style={({ pressed }) => [s.retry, pressed && s.pressed]}>
      <Text style={s.sub}>{historyRetrying ? '급여 조건 이력을 다시 불러오는 중이에요.' : <>급여 조건 이력을 불러오지 못했어요. <Text style={s.retryText}>다시 불러오기</Text></>}</Text>
    </Pressable>}
    {partPending > 0 && <Text style={s.sub}>파트타이머 {partPending}명은 명세 작성 전이라 빠져 있어요.</Text>}
    {isCurrentMonth && projected != null && <Text style={s.sub}>이번 달을 다 채우면 약 <Text style={[s.subStrong, payrollText.num]}>{won(projected)}</Text>이 될 거예요</Text>}
    {total != null && total > 0 && <View style={s.stack} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {regularShare > 0 && <View style={[s.bar, { flex: regularShare, backgroundColor: Colors.action }]} />}
      {regularShare < 1 && <View style={[s.bar, { flex: 1 - regularShare, backgroundColor: Colors.light }]} />}
    </View>}
    <View style={s.rows}>
      <View style={s.row}>
        <View style={[s.swatch, { backgroundColor: Colors.action }]} />
        <Text style={s.rowKey}>정규직 {totals.regularCount}명</Text>
        <View style={s.rowValue}>
          <Text style={[s.amount, payrollText.num]}>{totals.regular == null ? '확인 필요' : won(totals.regular)}</Text>
          <RatioText amount={totals.regular} revenue={revenue} />
        </View>
      </View>
      <View style={s.row}>
        <View style={[s.swatch, { backgroundColor: Colors.light }]} />
        <Text style={s.rowKey}>파트타이머 {totals.partCount}명</Text>
        <View style={s.rowValue}>
          <Text style={[s.amount, payrollText.num]}>{partPending > 0 && partPending >= totals.partCount ? '작성 전' : won(totals.part)}</Text>
          {partPending >= totals.partCount && partPending > 0 ? null
            : partPending > 0 ? <Text style={s.ratio}>작성 전 {partPending}명 빼고</Text> : <RatioText amount={totals.part} revenue={revenue} />}
        </View>
      </View>
    </View>
    <RevenueFootnote month={month} isCurrentMonth={isCurrentMonth} revenue={revenue} />
  </View>;
}

function RevenueFootnote({ month, isCurrentMonth, revenue }: { month: number; isCurrentMonth: boolean; revenue: RevenueState }) {
  if (!revenue.allowed) return <View style={s.noteWrap}><InfoNote>매출 대비 비율은 손익을 볼 수 있는 사람에게만 보여요.</InfoNote></View>;
  if (revenue.loading) return <Text style={s.fine}>매출을 불러오는 중이에요.</Text>;
  if (revenue.error || revenue.value == null) return <Text style={s.fine}>매출을 불러오지 못해 비율을 보여 드릴 수 없어요. 세전 금액이에요.</Text>;
  if (revenue.value <= 0) return <Text style={s.fine}>{month}월 매출이 아직 없어 비율을 낼 수 없어요. 세전 금액이에요.</Text>;
  return <Text style={s.fine}>매출 <Text style={payrollText.num}>{won(revenue.value)}</Text>({month}월{isCurrentMonth ? ' 오늘까지' : ''}) 대비예요. 세전 금액이에요.</Text>;
}

const s = StyleSheet.create({
  card: { backgroundColor: Colors.white, borderRadius: 20, paddingVertical: 18, paddingHorizontal: 20 },
  label: { fontFamily: Fonts.wantedMedium, fontSize: 14, lineHeight: 20, color: Colors.gray500 },
  skeleton: { gap: 10, marginTop: 8 },
  big: { fontFamily: Fonts.geistBold, fontVariant: ['tabular-nums'], fontSize: 28, lineHeight: 36, letterSpacing: -0.5, color: Colors.black, marginTop: 4 },
  won: { fontFamily: Fonts.wantedSemiBold, fontSize: 20 },
  unknown: { fontFamily: Fonts.wantedBold, fontSize: 24, lineHeight: 34, color: Colors.black, marginTop: 4 },
  sub: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 20, color: Colors.gray500, marginTop: 4 },
  subStrong: { color: Colors.gray700 },
  stack: { flexDirection: 'row', height: 10, borderRadius: 5, overflow: 'hidden', backgroundColor: Colors.gray100, marginTop: 16, gap: 2 },
  bar: { height: '100%' },
  rows: { marginTop: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  swatch: { width: 8, height: 8, borderRadius: 2 },
  rowKey: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray600 },
  rowValue: { marginLeft: 'auto', alignItems: 'flex-end' },
  amount: { fontSize: 14, lineHeight: 19, color: Colors.black },
  ratio: { fontFamily: Fonts.wantedMedium, fontSize: 12, lineHeight: 16, color: Colors.gray500 },
  fine: { fontFamily: Fonts.wantedRegular, fontSize: 12, lineHeight: 18, color: Colors.gray500, marginTop: 12 },
  noteWrap: { marginTop: 14 },
  retry: { minHeight: 44, justifyContent: 'center' },
  retryText: { fontFamily: Fonts.wantedSemiBold, color: Colors.action },
  pressed: { opacity: 0.6 },
});
