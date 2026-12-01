/** POS 자동 매장의 하루 시트(S25 B안): 하루 합계·주문 수 + '품목별로 보기'(기존 품목별 매출 화면). */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { formatDayLabel } from '../../calendar/monthGrid';
import { AppIcon } from '../../icons/AppIcon';
import type { DailySummary } from '../../../types';
import { TitledSheet } from '../ui/TitledSheet';
import { NumericText } from '../ui/NumericText';

export interface PosDaySheetProps {
  date: string | null;
  today: string;
  summary: DailySummary | null;
  onShowItems: (summary: DailySummary) => void;
  onClose: () => void;
}

export function PosDaySheet({ date, today, summary, onShowItems, onClose }: PosDaySheetProps) {
  const title = date ? `${formatDayLabel(date)}${date === today ? ' · 오늘' : ''}` : '';
  return <TitledSheet visible={!!date} title={title} onClose={onClose}>
    {date && (summary ? <View>
      <View style={s.box}>
        <Text style={s.label}>매출</Text>
        <Text style={s.amountLine}>
          <NumericText style={s.amount}>{Math.round(summary.totalAmount).toLocaleString('ko-KR')}</NumericText>
          <Text style={s.won}>원</Text>
        </Text>
        <NumericText style={s.orders}>주문 {summary.orderCount.toLocaleString('ko-KR')}건</NumericText>
      </View>
      <Pressable onPress={() => onShowItems(summary)} accessibilityRole="button" style={s.link}>
        <Text style={s.linkText}>품목별로 보기</Text>
        <AppIcon name="chevron-forward" size={18} color={Colors.gray400} />
      </Pressable>
    </View> : <View style={s.empty}>
      <Text style={s.emptyTitle}>받은 매출이 없어요</Text>
      <Text style={s.emptyBody}>POS에 매출이 있다면 새로 받아 보세요.</Text>
    </View>)}
  </TitledSheet>;
}

const s = StyleSheet.create({
  box: { backgroundColor: Colors.gray50, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 14, marginTop: 6 },
  label: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray500 },
  amountLine: { marginTop: 2 },
  amount: { fontSize: 22, fontWeight: '600', color: Colors.black, letterSpacing: -0.3 },
  won: { fontFamily: Fonts.wantedSemiBold, fontSize: 18, color: Colors.black },
  orders: { fontSize: 13, color: Colors.gray500, marginTop: 4 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, borderTopWidth: 1, borderTopColor: Colors.hairline, marginTop: 12 },
  linkText: { flex: 1, fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  empty: { paddingBottom: 12 },
  emptyTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 17, color: Colors.gray700, marginTop: 6 },
  emptyBody: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 20, color: Colors.gray500, marginTop: 4 },
});
