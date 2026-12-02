/**
 * 거래처 거르기 시트(목록 탭): 4열 버튼, 고른 것은 연파랑. 고르면 바로 닫히고 목록·달력이 그 거래처만 보인다.
 * 칩 필터 줄 대신 이 시트를 쓴다(S06 v2 — 예전 화면의 거래처 거르기를 보존).
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { TitledSheet } from '../ui/TitledSheet';

export interface SupplierFilterSheetProps {
  visible: boolean;
  suppliers: readonly string[];
  selected: string | null;
  onSelect: (supplier: string | null) => void;
  onClose: () => void;
}

export function SupplierFilterSheet({ visible, suppliers, selected, onSelect, onClose }: SupplierFilterSheetProps) {
  const options: { label: string; value: string | null }[] = [{ label: '전체', value: null }, ...suppliers.map(name => ({ label: name, value: name }))];
  return <TitledSheet visible={visible} title="거래처" onClose={onClose}>
    <View style={s.grid}>
      {options.map(option => {
        const on = option.value === selected;
        return <Pressable key={option.label} onPress={() => onSelect(option.value)} accessibilityRole="button"
          accessibilityLabel={`거래처 ${option.label}`} accessibilityState={{ selected: on }} style={[s.cell, on && s.cellOn]}>
          <Text style={[s.text, on && s.textOn]} numberOfLines={2}>{option.label}</Text>
        </Pressable>;
      })}
    </View>
  </TitledSheet>;
}

const s = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: 8 },
  cell: { width: '22.5%', minHeight: 48, borderRadius: 12, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  cellOn: { backgroundColor: Colors.bg },
  text: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray700, textAlign: 'center' },
  textOn: { fontFamily: Fonts.wantedSemiBold, color: Colors.action },
});
