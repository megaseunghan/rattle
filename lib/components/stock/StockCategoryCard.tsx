/* design-system: S07 v2 확정(2026-11-30) + 묶음 단위(2026-12-03 RQ-25·26: '18팩 · 18,500ml') — 재고 분류 카드: 머리(분류·품목 수·마지막 확인), 품목 줄(적어요·다 떨어졌어요·수량), 4줄 + 더 보기, 맨 아래 '○○ 다 확인했어요'. 막대·정상 재고율 없음. */
import { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import {
  CARD_PREVIEW_ROWS, checkLabel, isStaleCheck, stockAccessibilityLabel, stockAmountParts, stockStatus,
  type CategoryCheck, type StockGroup, type StockItem,
} from '../../utils/stockCheck';

export interface StockCategoryCardProps {
  group: StockGroup;
  check: CategoryCheck | undefined;
  checksFailed: boolean;
  now: Date;
  onOpenItem: (item: StockItem) => void;
  onCheck: (category: string) => void;
  /** 미리보기 등 쓰기가 막혔으면 확인 버튼을 숨긴다. */
  canCheck: boolean;
}

export function StatusTag({ status }: { status: ReturnType<typeof stockStatus> }) {
  if (status === 'ok') return null;
  return <View style={[s.tag, status === 'out' && s.tagOut]}>
    <Text style={[s.tagText, status === 'out' && s.tagOutText]}>{status === 'out' ? '다 떨어졌어요' : '적어요'}</Text>
  </View>;
}

const StockRow = memo(function StockRow({ item, last, hint, onPress }: { item: StockItem; last: boolean; hint: string; onPress: (item: StockItem) => void }) {
  // 묶음이 있으면 '18팩 · 18,500ml'(뒤는 옅게). 2026-12-03 RQ-25·26.
  const amount = stockAmountParts(item);
  return <Pressable onPress={() => onPress(item)} accessibilityRole="button" accessibilityLabel={stockAccessibilityLabel(item)}
    accessibilityHint={hint} style={({ pressed }) => [s.row, !last && s.rowLine, pressed && s.pressed]}>
    <Text style={s.rowName} numberOfLines={1}>{item.name}</Text>
    <StatusTag status={stockStatus(item)} />
    <Text style={s.rowQty} numberOfLines={1}>{amount.main}{amount.sub && <Text style={s.rowQtySub}>{` · ${amount.sub}`}</Text>}</Text>
  </Pressable>;
});

export function StockCategoryCard({ group, check, checksFailed, now, onOpenItem, onCheck, canCheck }: StockCategoryCardProps) {
  const [expanded, setExpanded] = useState(false);
  const hidden = Math.max(0, group.items.length - CARD_PREVIEW_ROWS);
  const visible = expanded ? group.items : group.items.slice(0, CARD_PREVIEW_ROWS);
  const stale = isStaleCheck(check, now);
  const label = checksFailed && !check ? '확인 기록을 못 불러왔어요' : checkLabel(check, now);
  return <View style={s.card} testID={`stock-card-${group.category}`}>
    <View style={s.head} accessible accessibilityRole="header" accessibilityLabel={`${group.category} ${group.items.length}개, ${label}`}>
      <View style={s.headTitle}>
        <Text style={s.title} numberOfLines={1}>{group.category}</Text>
        <Text style={s.count}>{group.items.length}개</Text>
      </View>
      <Text style={[s.checked, stale && s.checkedStale]} numberOfLines={1}>{label}</Text>
    </View>
    {/* 시안 v2: 품목 줄을 누르면 그 분류의 남은 양을 고치는 시트. 확인할 수 없으면 품목 정보. */}
    {visible.map((item, index) => <StockRow key={item.id} item={item}
      hint={canCheck ? '이 분류의 남은 양을 고쳐요' : '품목 정보를 열어요'}
      onPress={canCheck ? () => onCheck(group.category) : onOpenItem}
      last={index === visible.length - 1 && (expanded || hidden === 0)} />)}
    {hidden > 0 && <Pressable onPress={() => setExpanded(value => !value)} accessibilityRole="button"
      accessibilityState={{ expanded }} style={({ pressed }) => [s.more, pressed && s.pressed]}>
      <Text style={s.moreText}>{expanded ? '접기' : `${hidden}개 더 보기`}</Text>
      <AppIcon name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={Colors.gray500} accessible={false} />
    </Pressable>}
    {canCheck && <Pressable onPress={() => onCheck(group.category)} accessibilityRole="button"
      accessibilityLabel={`${group.category} 확인하기`} accessibilityHint="남은 양을 고치고 확인을 남겨요"
      style={({ pressed }) => [s.checkButton, pressed && s.pressed]}>
      <Text style={s.checkText}>{group.category} 다 확인했어요</Text>
    </Pressable>}
  </View>;
}

const s = StyleSheet.create({
  card: { backgroundColor: Colors.white, borderRadius: 24, paddingTop: 22, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, marginBottom: 8 },
  headTitle: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  title: { flexShrink: 1, fontFamily: Fonts.wantedBold, fontSize: 20, lineHeight: 28, color: Colors.black },
  count: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray500 },
  checked: { flexShrink: 0, maxWidth: '55%', fontFamily: Fonts.wantedMedium, fontSize: 13, color: Colors.gray500, textAlign: 'right' },
  checkedStale: { fontFamily: Fonts.wantedSemiBold, color: Colors.gray800 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, marginHorizontal: 20 },
  rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.gray200 },
  rowName: { flex: 1, minWidth: 0, fontFamily: Fonts.wantedMedium, fontSize: 16, color: Colors.black },
  rowQty: { flexShrink: 0, fontFamily: Fonts.geistSemiBold, fontSize: 16, color: Colors.black, fontVariant: ['tabular-nums'] },
  rowQtySub: { fontFamily: Fonts.geistMedium, fontSize: 14, color: Colors.gray500 },
  tag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, backgroundColor: Colors.gray100 },
  tagText: { fontFamily: Fonts.wantedMedium, fontSize: 12, color: Colors.gray700 },
  tagOut: { backgroundColor: Colors.sentiment.negativeBg },
  tagOutText: { color: Colors.gray800 },
  more: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 48 },
  moreText: { fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.gray600 },
  checkButton: { minHeight: 56, alignItems: 'center', justifyContent: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.gray200, marginTop: 4 },
  checkText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.action },
  pressed: { backgroundColor: Colors.gray50 },
});
