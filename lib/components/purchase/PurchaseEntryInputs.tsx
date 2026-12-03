/* design-system: DESIGN.md — 입력 카드 머리('적은 내용' + 오른쪽 글자 탭 품목별 · 금액별, S29 v2 2026-11-30)와 카테고리별 금액 줄 */
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { ui, won } from './PurchaseUi';

export type EntryMode = 'amounts' | 'items';
const MODES: [EntryMode, string][] = [['items', '품목별'], ['amounts', '금액별']];

/** 칸 머리: 왼쪽 제목, 오른쪽 글자 탭(회색 칸 막대 대신). 고른 탭만 검은 글자. */
export function EntryModeHeader({ mode, onChange }: { mode: EntryMode; onChange: (mode: EntryMode) => void }) {
  return <View style={styles.head}>
    <Text accessibilityRole="header" style={styles.headTitle}>적은 내용</Text>
    <View accessibilityRole="tablist" accessibilityLabel="입력 방식" style={styles.tabs}>
      {MODES.map(([value, label]) => <TouchableOpacity key={value} accessibilityRole="tab" accessibilityState={{ selected: mode === value }}
        style={styles.tab} onPress={() => onChange(value)}>
        <Text style={[styles.tabText, mode === value && styles.tabTextOn]}>{label}</Text>
      </TouchableOpacity>)}
    </View>
  </View>;
}

/** 금액 칸. 값은 숫자만 보관하고 화면에는 천 단위 쉼표로 보여준다. */
export function AmountLine({ label, value, onChange, changed = false, onFocus, editable = true }: {
  label: string; value: string; onChange: (digits: string) => void; changed?: boolean; onFocus?: (target: unknown) => void; editable?: boolean;
}) {
  return <View style={[styles.amountLine, ui.rowLine]}>
    <Text style={styles.amountLabel}>{label}</Text>
    <TextInput style={[ui.input, styles.amountInput, changed && styles.changed]} accessibilityLabel={`${label} 금액`} keyboardType="number-pad"
      value={value ? won(Number(value)) : ''} placeholder="0원" placeholderTextColor={Colors.gray400} maxLength={17} editable={editable}
      onFocus={event => onFocus?.(event.currentTarget)} onChangeText={text => onChange(text.replace(/\D/g, ''))} />
  </View>;
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48, marginRight: -8 },
  headTitle: { marginRight: 'auto', fontFamily: Fonts.wantedBold, fontSize: 16, color: Colors.black },
  tabs: { flexDirection: 'row', gap: 2 },
  tab: { minHeight: 44, minWidth: 44, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  tabText: { fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.gray400 },
  tabTextOn: { fontFamily: Fonts.wantedSemiBold, color: Colors.black },
  amountLine: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12 },
  amountLabel: { flex: 1, fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.black },
  amountInput: { width: 150, textAlign: 'right', fontSize: 16 },
  changed: { borderColor: Colors.primary },
});
