/**
 * '카테고리별' 카드(S06 v2): 금액 큰 3개 + 그 외, 이름 뒤 비율 칩(가장 큰 것만 파랑), 아래 '지난달 이때보다 n만원 더/덜'.
 * 줄을 누르면 그 카테고리만 목록으로 본다. 카드 아래 회색 '카테고리 관리'는 관리 권한이 있는 사람만 보인다.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { CardStyle } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import { formatWon } from '../../calendar/monthGrid';
import { AppIcon } from '../../icons/AppIcon';
import { OTHER_LABEL, purchaseIconOf, type CategoryRow } from '../../purchases/purchaseMonth';
import { LedgerIcon } from '../ledger/LedgerRow';
import { NumericText } from '../ui/NumericText';
import { Skeleton, SkeletonGroup } from '../skeleton';

export interface PurchaseCategoryCardProps {
  rows: readonly CategoryRow[] | null;
  loading: boolean;
  onSelect: (category: string | null) => void;
  onManage?: () => void;
  /** 금액이 없는 줄 아래 글('이번 달 아직 없어요' / '11월엔 없었어요'). 화면이 달에 맞춰 정한다. */
  emptyNote: string;
}

const SKELETON_ROWS = 3;

export function PurchaseCategoryCard({ rows, loading, onSelect, onManage, emptyNote }: PurchaseCategoryCardProps) {
  if (loading) {
    return <View style={s.card}>
      <SkeletonGroup label="카테고리별 불러오는 중">
        {Array.from({ length: SKELETON_ROWS }, (_, index) => <View key={index} style={s.row}>
          <Skeleton width={36} height={36} radius={18} />
          <View style={s.left}><Skeleton width="40%" height={15} /><Skeleton width="55%" height={12} style={s.skSub} /></View>
          <Skeleton width={80} height={16} />
        </View>)}
      </SkeletonGroup>
    </View>;
  }
  if (!rows) return null;
  return <View style={s.card} testID="purchase-category-card">
    <Text style={s.head} accessibilityRole="header">카테고리별</Text>
    {rows.map(row => {
      const icon = row.label === OTHER_LABEL ? { name: 'ellipsis-horizontal', tone: 'gray' as const } : purchaseIconOf(row.label);
      const sub = row.amount > 0 ? row.diff : emptyNote;
      return <Pressable key={row.label} onPress={() => onSelect(row.filter)} accessibilityRole="button"
        accessibilityLabel={`${row.label} ${row.amount > 0 ? formatWon(row.amount) : '없음'}${row.chip ? `, ${row.chip.text}` : ''}${sub ? `, ${sub}` : ''}, 목록에서 보기`}
        style={({ pressed }) => [s.row, pressed && s.pressed]}>
        <LedgerIcon name={icon.name} tone={icon.tone} />
        <View style={s.left}>
          <View style={s.nameLine}>
            <Text style={s.name} numberOfLines={1}>{row.label}</Text>
            {row.chip && <View style={[s.chip, row.chip.highlight && s.chipBlue]}>
              <NumericText style={[s.chipText, row.chip.highlight && s.chipTextBlue]}>{row.chip.text}</NumericText>
            </View>}
          </View>
          {sub ? <Text style={s.sub} numberOfLines={1}>{sub}</Text> : null}
        </View>
        <NumericText style={[s.amount, row.amount === 0 && s.none]}>{row.amount > 0 ? formatWon(row.amount) : '—'}</NumericText>
      </Pressable>;
    })}
    {onManage && <View style={s.foot}>
      <Pressable onPress={onManage} accessibilityRole="button" accessibilityLabel="매입 카테고리 관리" style={s.manage}>
        <Text style={s.manageText}>카테고리 관리</Text>
        <AppIcon name="chevron-forward" size={14} color={Colors.gray500} />
      </Pressable>
    </View>}
  </View>;
}

const s = StyleSheet.create({
  card: { ...CardStyle, paddingHorizontal: 20, paddingVertical: 12 },
  head: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.black, minHeight: 36, textAlignVertical: 'center', paddingTop: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 8 },
  pressed: { opacity: 0.6 },
  left: { flex: 1, minWidth: 0 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flexShrink: 1, fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  chip: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: Colors.gray100 },
  chipBlue: { backgroundColor: Colors.bg },
  chipText: { fontSize: 12, fontWeight: '600', color: Colors.gray600 },
  chipTextBlue: { color: Colors.action },
  sub: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.gray500, marginTop: 2 },
  amount: { fontSize: 15, fontWeight: '600', color: Colors.black },
  none: { color: Colors.gray400 },
  skSub: { marginTop: 6 },
  foot: { borderTopWidth: 1, borderTopColor: Colors.hairline, marginTop: 4, alignItems: 'center' },
  manage: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 44, paddingHorizontal: 12 },
  manageText: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray500 },
});
