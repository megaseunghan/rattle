/**
 * '분류별' 카드 네 장(S06 v2 비용): 머리 줄 = 아이콘·이름·비율 칩·금액(없으면 —) + 지난달 비교, 아래 그 분류의 줄들.
 * 줄 아래 작은 글자는 '매달 25일'(고정비 반복) 또는 '11월 14일'. 예정 금액은 회색 'n원 예정'.
 * 빈 분류는 'N월에 적은 {분류}가 없어요' + '적기'. 고정비는 사장·점장만 고친다(정규직에게 아래 안내).
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { CardStyle } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import type { ExpenseCategory } from '../../../types';
import { formatWon } from '../../calendar/monthGrid';
import { canEditCategory, expenseIconOf, type ExpenseEntry, type ExpenseGroup } from '../../expenses/expenseMonth';
import { LedgerIcon, LedgerRow, type LedgerRowItem } from '../ledger/LedgerRow';
import { NumericText } from '../ui/NumericText';
import { Skeleton, SkeletonGroup } from '../skeleton';

export interface ExpenseCategoryCardsProps {
  groups: readonly ExpenseGroup[] | null;
  loading: boolean;
  month: string;
  isAdmin: boolean;
  rowItem: (entry: ExpenseEntry, grouped: boolean) => LedgerRowItem;
  onAdd: (category: ExpenseCategory) => void;
  /** 예전 월 단위 고정비 이월이 있으면(사장·점장) 이번 달로 옮기기 */
  onCopyCarried?: () => void;
  /** 이번 달 나가지 않는 반복 고정비 규칙(사장·점장만 — 중단·종료·아직 시작 전). 눌러서 다시 켜거나 고친다. */
  idleRules?: readonly IdleRule[];
  onOpenRule?: (ruleId: string) => void;
}

export interface IdleRule { id: string; name: string; note: string }

const SKELETON_CARDS = 3;

export function ExpenseCategoryCards({ groups, loading, month, isAdmin, rowItem, onAdd, onCopyCarried, idleRules = [], onOpenRule }: ExpenseCategoryCardsProps) {
  if (loading) {
    return <SkeletonGroup label="분류별 불러오는 중" style={s.stack}>
      {Array.from({ length: SKELETON_CARDS }, (_, index) => <View key={index} style={[s.card, s.skRow]}>
        <Skeleton width={36} height={36} radius={18} />
        <View style={s.grow}><Skeleton width="40%" height={15} /></View>
        <Skeleton width={80} height={16} />
      </View>)}
    </SkeletonGroup>;
  }
  if (!groups) return null;
  const monthNumber = Number(month.slice(5, 7));
  return <View style={s.stack}>
    <Text style={s.section} accessibilityRole="header">분류별</Text>
    {groups.map(group => {
      const icon = expenseIconOf(group.category);
      const editable = canEditCategory(group.category, isAdmin);
      const hasCarried = group.category === '고정비' && group.entries.some(entry => entry.kind === 'carried');
      return <View key={group.category} style={s.card} testID={`expense-group-${group.category}`}>
        <View style={s.head} accessible accessibilityRole="header"
          accessibilityLabel={`${group.category} ${group.amount > 0 ? formatWon(group.amount) : '없음'}${group.chip ? `, ${group.chip.text}` : ''}${group.diff ? `, ${group.diff}` : ''}`}>
          <LedgerIcon name={icon.name} tone={icon.tone} />
          <View style={s.nameLine}>
            <Text style={s.name}>{group.category}</Text>
            {group.chip && <View style={[s.chip, group.chip.highlight && s.chipBlue]}>
              <NumericText style={[s.chipText, group.chip.highlight && s.chipTextBlue]}>{group.chip.text}</NumericText>
            </View>}
          </View>
          <NumericText style={[s.amount, group.amount === 0 && s.none]}>{group.amount > 0 ? formatWon(group.amount) : '—'}</NumericText>
        </View>
        {group.diff && <Text style={s.diff}>{group.diff}</Text>}
        {group.entries.length > 0
          ? group.entries.map((entry, index) => <LedgerRow key={entry.key} item={rowItem(entry, true)} divider={index > 0} />)
          : <View style={s.empty}>
            <Text style={s.emptyText}>{monthNumber}월에 적은 {group.category}가 없어요</Text>
            {editable && <Pressable onPress={() => onAdd(group.category)} accessibilityRole="button" accessibilityLabel={`${group.category} 적기`} style={s.emptyAction}>
              <Text style={s.emptyActionText}>적기</Text>
            </Pressable>}
          </View>}
        {group.category === '고정비' && isAdmin && idleRules.length > 0 && onOpenRule && <View style={s.idle}>
          <Text style={s.idleHead}>이번 달 나가지 않는 고정비</Text>
          {idleRules.map(rule => <LedgerRow key={rule.id} item={{ key: rule.id, title: rule.name, sub: rule.note, amount: '—', scheduled: true,
            accessibilityLabel: `${rule.name}, ${rule.note}, 이번 달 나가지 않아요, 고치기`, onPress: () => onOpenRule(rule.id) }} />)}
        </View>}
        {hasCarried && isAdmin && onCopyCarried && <Pressable onPress={onCopyCarried} accessibilityRole="button" style={s.foot}>
          <Text style={s.footAction}>지난달 고정비를 이번 달로 옮기기</Text>
        </Pressable>}
        {hasCarried && !isAdmin && <Text style={s.footNote}>지난달까지 적은 고정비를 그대로 보여 주고 있어요.</Text>}
        {!editable && <View style={s.foot}><Text style={s.footNote}>고정비는 사장·점장만 고칠 수 있어요</Text></View>}
      </View>;
    })}
  </View>;
}

const s = StyleSheet.create({
  stack: { gap: 12 },
  section: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.gray600, paddingHorizontal: 4, marginTop: 4 },
  card: { ...CardStyle, paddingHorizontal: 20, paddingVertical: 12 },
  skRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60 },
  grow: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  nameLine: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.black },
  chip: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: Colors.gray100 },
  chipBlue: { backgroundColor: Colors.bg },
  chipText: { fontSize: 12, fontWeight: '600', color: Colors.gray600 },
  chipTextBlue: { color: Colors.action },
  amount: { fontSize: 16, fontWeight: '600', color: Colors.black },
  none: { color: Colors.gray400 },
  diff: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.gray500, marginLeft: 48, marginBottom: 4 },
  empty: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, borderTopWidth: 1, borderTopColor: Colors.hairline, marginTop: 4 },
  emptyText: { flex: 1, fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500 },
  emptyAction: { minHeight: 44, minWidth: 44, paddingHorizontal: 8, justifyContent: 'center', alignItems: 'center' },
  emptyActionText: { fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.action },
  foot: { minHeight: 44, alignItems: 'center', justifyContent: 'center', borderTopWidth: 1, borderTopColor: Colors.hairline, marginTop: 4 },
  footAction: { fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.action },
  idle: { borderTopWidth: 1, borderTopColor: Colors.hairline, marginTop: 4, paddingTop: 8 },
  idleHead: { fontFamily: Fonts.wantedMedium, fontSize: 13, color: Colors.gray500 },
  footNote: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500, textAlign: 'center' },
});
