/* S27 비용 탭 고정 지출: '나간 고정 지출' + '아직 안 적은 고정 지출(예상)' 두 줄(눌러 펼침), 남은 회차, 아래 '고정 지출 관리'. */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { CardStyle, Type } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { NumericText } from '../ui/NumericText';
import { PlCardHeader } from './PlBreakdownCard';
import { wonText, type FixedItem, type FixedSplit } from './plModel';

interface Props {
  split: FixedSplit;
  onWrite: () => void;
  onManage: () => void;
}

export function PlFixedCard({ split, onWrite, onManage }: Props) {
  const [open, setOpen] = useState<{ paid: boolean; pending: boolean }>({ paid: false, pending: false });
  const hasPending = split.pending.length > 0;
  const total = split.paidTotal + split.pendingTotal;
  return <View style={styles.card} testID="pl-fixed">
    <PlCardHeader title="고정 지출" side={`총 ${total.toLocaleString('ko-KR')}원${hasPending ? ' 예상' : ''}`} />
    <Row label="나간 고정 지출" amount={wonText(split.paidTotal)} expanded={open.paid} disabled={!split.paid.length}
      onPress={() => setOpen(value => ({ ...value, paid: !value.paid }))} />
    {open.paid && <Items items={split.paid} />}
    {hasPending && <>
      <Row label="아직 안 적은 고정 지출" amount={`${wonText(split.pendingTotal)} 예상`} estimate expanded={open.pending}
        onPress={() => setOpen(value => ({ ...value, pending: !value.pending }))} />
      {open.pending && <Items items={split.pending} onWrite={onWrite} />}
    </>}
    <Pressable onPress={onManage} accessibilityRole="button" style={({ pressed }) => [styles.foot, pressed && styles.pressed]}>
      <Text style={styles.footText}>고정 지출 관리</Text>
    </Pressable>
  </View>;
}

function Row({ label, amount, expanded, estimate, disabled, onPress }: {
  label: string; amount: string; expanded: boolean; estimate?: boolean; disabled?: boolean; onPress: () => void;
}) {
  return <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ expanded, disabled }}
    accessibilityLabel={`${label} ${amount}`} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
    <Text style={styles.rowLabel} numberOfLines={1}>{label}</Text>
    <NumericText style={[styles.rowAmount, estimate && styles.estimate]}>{amount}</NumericText>
    {!disabled && <AppIcon name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={Colors.gray400} accessible={false} />}
  </Pressable>;
}

function Items({ items, onWrite }: { items: FixedItem[]; onWrite?: () => void }) {
  return <View style={styles.items}>
    {items.map(item => {
      const note = [item.note, item.remaining != null ? `${item.remaining}회 남음` : ''].filter(Boolean).join(' · ');
      return <View key={item.key} style={styles.item} accessible={!item.carried || !onWrite}
        accessibilityLabel={`${item.name} ${wonText(item.amount)}${note ? `, ${note}` : ''}`}>
        <View style={styles.itemName}>
          <Text style={styles.itemLabel} numberOfLines={1}>{item.name}</Text>
          {!!note && <Text style={styles.itemNote} numberOfLines={1}>{note}</Text>}
        </View>
        <NumericText style={styles.itemAmount}>{wonText(item.amount)}</NumericText>
        {item.carried && onWrite && <Pressable onPress={onWrite} accessibilityRole="button" accessibilityLabel={`${item.name} 적기`} style={styles.write}>
          <Text style={styles.writeText}>적기</Text>
        </Pressable>}
      </View>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  card: { ...CardStyle, paddingHorizontal: 20, paddingTop: 18, overflow: 'hidden' },
  row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowLabel: { flex: 1, fontFamily: Fonts.wantedMedium, fontSize: Type.md, color: Colors.gray800 },
  rowAmount: { fontSize: Type.md, fontWeight: '600', color: Colors.black },
  estimate: { color: Colors.gray500 },
  items: { paddingLeft: 12, paddingBottom: 6, gap: 2 },
  item: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 },
  itemName: { flex: 1, minWidth: 0 },
  itemLabel: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray800 },
  itemNote: { fontFamily: Fonts.wantedRegular, fontSize: 12, color: Colors.gray500, marginTop: 1 },
  itemAmount: { fontSize: Type.base, fontWeight: '500', color: Colors.black },
  write: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  writeText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.action },
  foot: { minHeight: 52, alignItems: 'center', justifyContent: 'center', borderTopWidth: 1, borderTopColor: Colors.hairline, marginHorizontal: -20, marginTop: 6 },
  footText: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.gray600 },
  pressed: { opacity: 0.65 },
});
