/**
 * 목록 탭(S25 B안): 날짜 줄 목록 + 위 오른쪽 '최신순/오래된순' 정렬. 줄을 누르면 부모가 하루 시트를 연다.
 * 비어 있는 날 줄은 회색 글자와 오른쪽 '입력하기'(보기만 하는 사람은 비움).
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../../constants/colors';
import { CardStyle } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { NumericText } from '../ui/NumericText';
import { Skeleton, SkeletonGroup } from '../skeleton';

export type LedgerSort = 'new' | 'old';

export interface LedgerDayItem {
  key: string;
  title: string;
  sub?: string;
  memo?: string | null;
  amount?: string;
  /** 비어 있는 날처럼 흐리게 */
  muted?: boolean;
  /** 오른쪽 파란 행동 글자(예: '입력하기') */
  actionText?: string;
  chevron?: 'down' | 'right';
  accessibilityLabel: string;
  onPress: () => void;
}

export interface LedgerDayListProps {
  items: readonly LedgerDayItem[];
  sort: LedgerSort;
  onToggleSort: () => void;
  loading: boolean;
}

const SKELETON_ROWS = 5;

export function LedgerDayList({ items, sort, onToggleSort, loading }: LedgerDayListProps) {
  if (loading) {
    return <View style={s.card}>
      <SkeletonGroup label="목록 불러오는 중">
        {Array.from({ length: SKELETON_ROWS }, (_, index) => <View key={index} style={[s.row, index > 0 && s.divider]}>
          <View style={s.left}><Skeleton width="42%" height={16} /><Skeleton width="70%" height={12} style={s.skSub} /></View>
          <Skeleton width={84} height={16} />
        </View>)}
      </SkeletonGroup>
    </View>;
  }
  const sortLabel = sort === 'new' ? '최신순' : '오래된순';
  return <View style={s.card} testID="ledger-day-list">
    <View style={s.head}>
      <Pressable onPress={onToggleSort} accessibilityRole="button" accessibilityLabel={`정렬 바꾸기, 지금 ${sortLabel}`} style={s.sort}>
        <Ionicons name="swap-vertical" size={16} color={Colors.gray600} />
        <Text style={s.sortText}>{sortLabel}</Text>
      </Pressable>
    </View>
    {items.map((item, index) => <Pressable key={item.key} onPress={item.onPress} accessibilityRole="button" accessibilityLabel={item.accessibilityLabel}
      style={({ pressed }) => [s.row, index > 0 && s.divider, pressed && s.pressed]}>
      <View style={s.left}>
        <Text style={[s.title, item.muted && s.mutedTitle]}>{item.title}</Text>
        {item.sub && <NumericText style={s.sub}>{item.sub}</NumericText>}
        {item.memo ? <Text style={s.memo}>{item.memo}</Text> : null}
      </View>
      <View style={s.right}>
        {item.amount && <NumericText style={s.amount}>{item.amount}</NumericText>}
        {item.actionText && <Text style={s.action}>{item.actionText}</Text>}
        {item.chevron && <AppIcon name={item.chevron === 'down' ? 'chevron-down' : 'chevron-forward'} size={18} color={Colors.gray400} />}
      </View>
    </Pressable>)}
  </View>;
}

const s = StyleSheet.create({
  card: { ...CardStyle, paddingVertical: 4 },
  head: { flexDirection: 'row', justifyContent: 'flex-end', minHeight: 44, paddingLeft: 20, paddingRight: 12 },
  sort: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, paddingHorizontal: 8 },
  sortText: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray600 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, minHeight: 64, paddingHorizontal: 20, paddingVertical: 12 },
  divider: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  pressed: { backgroundColor: Colors.gray50 },
  left: { flex: 1, minWidth: 0 },
  title: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  mutedTitle: { fontFamily: Fonts.wantedMedium, color: Colors.gray500 },
  sub: { fontSize: 13, lineHeight: 20, color: Colors.gray500, marginTop: 3 },
  memo: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 20, color: Colors.gray500, marginTop: 2 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingTop: 1 },
  amount: { fontSize: 16, fontWeight: '600', color: Colors.black },
  action: { fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.action },
  skSub: { marginTop: 6 },
});
