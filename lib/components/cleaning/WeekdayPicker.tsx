/** 요일 고르기(일~토 7칸). S10 맨 아래 입력줄과 항목 고치기 시트에서 쓴다. */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { WEEKDAY_LABELS } from './cleaningUi';

export function WeekdayPicker({ value, onChange, disabled, large }: { value: number; onChange: (weekday: number) => void; disabled?: boolean; large?: boolean }) {
  return <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel="요일">
    {WEEKDAY_LABELS.map((label, index) => {
      const selected = value === index;
      return <Pressable key={label} accessibilityRole="radio" accessibilityLabel={`${label}요일`} accessibilityState={{ checked: selected, disabled: !!disabled }}
        disabled={disabled} onPress={() => onChange(index)} style={[styles.day, large && styles.large, selected && styles.selected]}>
        <Text style={[styles.text, selected && styles.textSelected]}>{label}</Text>
      </Pressable>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 4 },
  day: { flex: 1, minHeight: 40, borderRadius: 10, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center' },
  large: { minHeight: 44 },
  selected: { backgroundColor: Colors.bg },
  text: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray600 },
  textSelected: { fontFamily: Fonts.wantedBold, color: Colors.action },
});
