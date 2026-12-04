/* design-system: DESIGN.md — S24 품목별 매출 B안(2026-12-03 질문함 RQ-36·42).
 * 상단 바('12월 2일(화) 품목별 매출') → 그날 합계 카드 → '전체 n개' + 글자 탭(S31과 같은 모양) → 금액 큰 순 흰 목록.
 * 줄 아래 비율 막대는 앱 파랑(B-1, 옅은 하늘색은 쓰지 않음), 옆 %는 그날 매출 중 몫. */
import { useCallback, useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Redirect, useLocalSearchParams, router, useFocusEffect } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { NumericText } from '../../lib/components/ui/NumericText';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { SkeletonRows } from '../../lib/components/skeleton';
import { PurchaseAppBar } from '../../lib/components/purchase/PurchaseUi';
import { formatDayLabel } from '../../lib/calendar/monthGrid';
import { usePosAnalytics } from '../../lib/hooks/usePosAnalytics';
import { posDayRows, type PosDayRow } from '../../lib/utils/posDayItems';
import { parsePosRangeParam } from '../../lib/utils/posItemsRange';

const DATE_PARAM = /^\d{4}-\d{2}-\d{2}$/;
const won = (amount: number) => Math.round(amount).toLocaleString('ko-KR');

export default function PosDateScreen() {
  const { date, from, to } = useLocalSearchParams<{ date: string; from: string; to: string }>();
  // 범위의 '+' 시간대는 주소 해석에서 공백으로 바뀌어 올 수 있어 되돌려 읽는다(posItemsRange).
  const range = { from: parsePosRangeParam(from), to: parsePosRangeParam(to) };
  // 예전 '/pos/new' 같은 날짜가 아닌 주소나 조회 범위가 없거나 읽을 수 없는 주소는 매출 화면으로 돌려보낸다.
  if (!DATE_PARAM.test(String(date ?? '')) || !range.from || !range.to || range.from >= range.to) return <Redirect href="/pos" />;
  return <PosDateContent date={String(date)} from={range.from} to={range.to} />;
}

function ItemRow({ row, first }: { row: PosDayRow; first: boolean }) {
  return <View style={[s.row, !first && s.rowDivider]} accessible
    accessibilityLabel={`${row.name}, ${row.sub}, ${won(row.amount)}원${row.share ? `, 이날 매출의 ${row.share}` : ''}`}>
    <View style={s.rowTop}>
      <View style={s.rowName}>
        <Text style={[s.name, first && s.nameTop]} numberOfLines={1}>{row.name}</Text>
        <Text style={s.sub}>{row.sub}</Text>
      </View>
      <NumericText style={s.amount}>{won(row.amount)}원</NumericText>
    </View>
    {row.share && <View style={s.barLine}>
      <View style={s.barTrack}><View style={[s.barFill, { width: `${Math.round(row.barRatio * 100)}%` }]} /></View>
      <NumericText style={s.share}>{row.share}</NumericText>
    </View>}
  </View>;
}

function PosDateContent({ date, from, to }: { date: string; from: string; to: string }) {
  const { items, allItems, categories, activeCategory, setActiveCategory, loadingItems, error, fetchItems } = usePosAnalytics();

  useFocusEffect(useCallback(() => { fetchItems(from, to); }, [from, to, fetchItems]));

  const totalAmount = useMemo(() => allItems.reduce((sum, i) => sum + i.totalAmount, 0), [allItems]);
  const totalQty = useMemo(() => allItems.reduce((sum, i) => sum + i.quantity, 0), [allItems]);
  const rows = useMemo(() => posDayRows(items, totalAmount), [items, totalAmount]);
  const current = activeCategory || '전체';

  if (error) return <ErrorMessage message={error} onRetry={() => fetchItems(from, to)} />;

  return <SafeAreaView style={s.container} edges={['top', 'left', 'right']}>
    <PurchaseAppBar title={`${formatDayLabel(date)} 품목별 매출`} onBack={() => router.back()} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
      {loadingItems
        ? <View style={s.list}><SkeletonRows count={7} avatar={false} label="판매 품목 불러오는 중" /></View>
        : <>
          <View style={s.sum} accessible accessibilityLabel={`이날 매출 ${won(totalAmount)}원, 팔린 개수 ${totalQty}개`}>
            <Text style={s.sumLabel}>이날 매출</Text>
            <Text style={s.sumAmount}><NumericText style={s.sumAmountNum}>{won(totalAmount)}</NumericText>원</Text>
            <Text style={s.sumSub}>팔린 개수 <NumericText style={s.sumSubNum}>{totalQty.toLocaleString('ko-KR')}</NumericText>개</Text>
          </View>
          <View style={s.tabsRow}>
            <Text style={s.meta} accessibilityLabel={`${current} ${rows.length}개`}>
              {current} <NumericText style={s.metaStrong}>{rows.length}</NumericText>개
            </Text>
            {categories.length > 1 && <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false}
              style={s.tabsScroll} contentContainerStyle={s.tabs} accessibilityRole="tablist" accessibilityLabel="품목 분류">
              {categories.map(cat => <Pressable key={cat} onPress={() => setActiveCategory(cat)} accessibilityRole="tab"
                accessibilityState={{ selected: cat === current }} style={s.tab}>
                <Text style={[s.tabText, cat === current && s.tabTextOn]}>{cat}</Text>
              </Pressable>)}
            </ScrollView>}
          </View>
          <View style={s.list}>
            {rows.length === 0
              ? <Text style={s.empty}>이날 받은 품목이 없어요</Text>
              : rows.map((row, index) => <ItemRow key={row.key} row={row} first={index === 0} />)}
          </View>
        </>}
    </ScrollView>
  </SafeAreaView>;
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  content: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 32 },
  sum: { backgroundColor: Colors.white, borderRadius: 20, paddingVertical: 18, paddingHorizontal: 20, marginBottom: 12 },
  sumLabel: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray500 },
  sumAmount: { marginTop: 2, fontFamily: Fonts.wantedSemiBold, fontSize: 19, color: Colors.black },
  sumAmountNum: { fontWeight: '600', fontSize: 28, letterSpacing: -0.4, color: Colors.black },
  sumSub: { marginTop: 4, fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  sumSubNum: { fontWeight: '600', fontSize: 13, color: Colors.gray700 },
  tabsRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, marginBottom: 4 },
  meta: { flexShrink: 0, paddingLeft: 4, fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.gray500 },
  metaStrong: { fontWeight: '600', fontSize: 15, color: Colors.gray800 },
  tabsScroll: { flex: 1 },
  tabs: { flexGrow: 1, justifyContent: 'flex-end', gap: 2 },
  tab: { minHeight: 44, minWidth: 44, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  tabText: { fontFamily: Fonts.wantedMedium, fontSize: 16, color: Colors.gray500 },
  tabTextOn: { fontFamily: Fonts.wantedBold, color: Colors.black },
  list: { backgroundColor: Colors.white, borderRadius: 24, paddingVertical: 4, paddingHorizontal: 20 },
  row: { minHeight: 60, paddingVertical: 10, justifyContent: 'center' },
  rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.gray200 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowName: { flex: 1, minWidth: 0 },
  name: { fontFamily: Fonts.wantedMedium, fontSize: 16, color: Colors.black },
  nameTop: { fontFamily: Fonts.wantedBold },
  sub: { marginTop: 2, fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  amount: { flexShrink: 0, fontWeight: '600', fontSize: 16, color: Colors.black },
  barLine: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  barTrack: { flex: 1, height: 6, borderRadius: 3, backgroundColor: Colors.gray100, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 3, backgroundColor: Colors.primary },
  share: { minWidth: 30, textAlign: 'right', fontWeight: '500', fontSize: 12, color: Colors.gray500 },
  empty: { textAlign: 'center', paddingVertical: 40, fontFamily: Fonts.wantedRegular, fontSize: 15, color: Colors.gray500 },
});
