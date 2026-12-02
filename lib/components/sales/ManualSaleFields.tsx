/** 매출 하루 시트 안의 작은 조각: 금액 입력 줄, 읽기 전용 상자. */
import { useRef } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { formatWon } from '../../calendar/monthGrid';
import { NumericText } from '../ui/NumericText';

const MAX_DIGITS = 12;

export function digitsOnly(text: string): string {
  return text.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '').slice(0, MAX_DIGITS);
}

/**
 * 회색 상자 어디를 눌러도(위아래 여백·'원' 포함) 이 칸으로 옮겨 간다.
 * 입력칸이 글자 한 줄 높이뿐이면 상자 가장자리를 누를 때 키보드만 내려가고 칸이 안 바뀌었다(2026-12-02 실기기).
 */
export function AmountField({ label, value, onChange, editable }: { label: string; value: string; onChange: (digits: string) => void; editable: boolean }) {
  const input = useRef<TextInput>(null);
  return <View style={f.row}>
    <Text style={f.label}>{label}</Text>
    <Pressable testID={`amount-box-${label}`} style={f.box} accessible={false} focusable={false} disabled={!editable} onPress={() => input.current?.focus()}>
      <TextInput ref={input} style={f.input} value={value ? Number(value).toLocaleString('ko-KR') : ''} onChangeText={text => onChange(digitsOnly(text))}
        editable={editable} keyboardType="number-pad" placeholder="금액" placeholderTextColor={Colors.gray400}
        accessibilityLabel={`${label} 금액, 원`} />
      <Text style={f.unit}>원</Text>
    </Pressable>
  </View>;
}

export interface ReadOnlySale {
  total: number;
  card: number;
  cash: number;
  discount: number;
}

/** 파트타이머용 읽기 전용 금액 상자 */
export function SaleReadOnlyBox({ sale }: { sale: ReadOnlySale }) {
  return <View style={f.readBox}>
    <Text style={f.readLabel}>매출</Text>
    <Text style={f.readAmountLine}>
      <NumericText style={f.readAmount}>{Math.round(sale.total).toLocaleString('ko-KR')}</NumericText>
      <Text style={f.readWon}>원</Text>
    </Text>
    <View style={f.readRows}>
      <ReadRow label="카드" value={formatWon(sale.card)} />
      <ReadRow label="현금" value={formatWon(sale.cash)} />
      <ReadRow label="할인" value={sale.discount > 0 ? formatWon(sale.discount) : '없음'} />
    </View>
  </View>;
}

function ReadRow({ label, value }: { label: string; value: string }) {
  return <View style={f.readRow}>
    <Text style={f.readRowLabel}>{label}</Text>
    <NumericText style={f.readRowValue}>{value}</NumericText>
  </View>;
}

export const f = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 52 },
  label: { fontFamily: Fonts.wantedRegular, fontSize: 15, color: Colors.gray600 },
  box: { flexDirection: 'row', alignItems: 'center', gap: 4, width: '58%', maxWidth: 168, height: 44, borderRadius: 12, backgroundColor: Colors.gray50, paddingHorizontal: 12 },
  input: { flex: 1, alignSelf: 'stretch', minWidth: 0, textAlign: 'right', fontFamily: Fonts.geistSemiBold, fontSize: 16, color: Colors.black, paddingVertical: 0 },
  unit: { fontFamily: Fonts.wantedRegular, fontSize: 15, color: Colors.gray500 },
  readBox: { backgroundColor: Colors.gray50, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 14, marginTop: 6 },
  readLabel: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray500 },
  readAmountLine: { marginTop: 2 },
  readAmount: { fontSize: 22, fontWeight: '600', color: Colors.black, letterSpacing: -0.3 },
  readWon: { fontFamily: Fonts.wantedSemiBold, fontSize: 18, color: Colors.black },
  readRows: { marginTop: 10, paddingTop: 6, borderTopWidth: 1, borderTopColor: Colors.hairline },
  readRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 36 },
  readRowLabel: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray600 },
  readRowValue: { fontSize: 14, fontWeight: '600', color: Colors.black },
});
