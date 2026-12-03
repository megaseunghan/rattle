/* design-system: S07 묶음 단위(2026-12-03 RQ-25·26 확정) — 품목 정보·등록 화면의 '묶음으로 세기': 스위치, 이름 칩(팩·병·봉지·박스·캔·통), '한 팩 [1000] ml'. */
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { PACK_LABELS, parsePackSizeInput, wholePacks, type Pack } from '../../utils/pack';
import { formatQuantity, josa, parseQuantityInput } from '../../utils/stockCheck';
import type { PackDraft } from '../../utils/packDraft';

export interface PackFieldsEditorProps {
  value: PackDraft;
  onChange: (next: PackDraft) => void;
  /** 품목 단위(ml·g·개 등) */
  unit: string;
  disabled?: boolean;
  /** 단위 카드 안에 넣을 때(S40·S41 카드 틀): 테두리 상자 대신 위 가는 줄로 나눈다. */
  inline?: boolean;
  /** 칸 아래 오류(저장을 눌렀는데 한 묶음 양이 잘못됐을 때) */
  error?: string;
}

export function PackFieldsEditor({ value, onChange, unit, disabled = false, inline = false, error }: PackFieldsEditorProps) {
  const sizeInvalid = value.enabled && ((value.sizeText.trim() !== '' && parsePackSizeInput(value.sizeText) === null) || !!error);
  return <View style={inline ? s.inline : s.box}>
    <View style={s.head}>
      <View style={s.headText}>
        <Text style={s.title}>묶음으로 세기</Text>
        <Text style={s.help}>재고를 '18팩 · 18,000ml'처럼 함께 보여 줘요.</Text>
      </View>
      <Switch value={value.enabled} onValueChange={enabled => onChange({ ...value, enabled })} disabled={disabled}
        accessibilityLabel="묶음으로 세기" trackColor={{ true: Colors.primary }} />
    </View>
    {value.enabled && <>
      <View style={s.chips} accessibilityRole="radiogroup">
        {PACK_LABELS.map(label => <Pressable key={label} onPress={() => onChange({ ...value, label })} disabled={disabled}
          accessibilityRole="radio" accessibilityState={{ checked: value.label === label, disabled }}
          style={({ pressed }) => [s.chip, value.label === label && s.chipOn, pressed && s.pressed]}>
          <Text style={[s.chipText, value.label === label && s.chipTextOn]}>{label}</Text>
        </Pressable>)}
      </View>
      <View style={s.sizeRow}>
        <Text style={s.sizeLabel}>한 {value.label}</Text>
        <View style={[s.sizeField, sizeInvalid && s.sizeFieldBad]}>
          <TextInput value={value.sizeText} onChangeText={sizeText => onChange({ ...value, sizeText })} editable={!disabled}
            keyboardType="decimal-pad" inputMode="decimal" maxLength={9} placeholder="예) 1000" placeholderTextColor={Colors.gray400}
            accessibilityLabel={`한 ${value.label}에 든 양, ${unit}`} style={s.sizeInput} />
          <Text style={s.unit}>{unit}</Text>
        </View>
      </View>
      <Text style={[s.help, sizeInvalid && s.helpBad]}>
        {sizeInvalid ? (error ?? '0보다 큰 숫자로 적어 주세요.') : `수량 확인에서 ${value.label} 수로 세요. 뜯은 ${value.label}${josa(value.label, '은', '는')} 빼고 세요.`}
      </Text>
    </>}
  </View>;
}

/** 남은 양·기준 칸 아래 '= 18팩'(남은 양은 뜯은 묶음을 뺀 정수) / '= 4팩'(정수배일 때만). 묶음이 없거나 숫자가 아니면 숨긴다. */
export function PackAmountHint({ pack, text, kind }: { pack: Pack | null; text: string; kind: 'current' | 'min' }) {
  const value = parseQuantityInput(text);
  if (!pack || value === null) return null;
  const count = kind === 'current' ? wholePacks(value, pack) : value / pack.size;
  // 기준은 묶음의 정수배일 때만 묶음으로 보인다(카드·시트의 formatMinStock과 같은 규칙).
  if (kind === 'min' && Math.abs(count - Math.round(count)) > 1e-9) return null;
  return <Text style={s.amountHint}>= {formatQuantity(Math.round(count))}{pack.label}</Text>;
}

const s = StyleSheet.create({
  amountHint: { marginTop: 4, fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  inline: { marginTop: 14, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  box: { marginTop: 16, backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.homeBorder, borderRadius: 16, padding: 14 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  headText: { flex: 1, minWidth: 0 },
  title: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  help: { marginTop: 4, fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.gray500 },
  helpBad: { color: Colors.negative },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  chip: { minWidth: 44, minHeight: 44, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: Colors.homeBorder, backgroundColor: Colors.white, alignItems: 'center', justifyContent: 'center' },
  chipOn: { borderColor: Colors.primary, backgroundColor: Colors.bg },
  chipText: { fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.gray600 },
  chipTextOn: { color: Colors.primary },
  sizeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 },
  sizeLabel: { fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.gray700 },
  sizeField: { flex: 1, minWidth: 0, minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: Colors.homeBorder, backgroundColor: Colors.white },
  sizeFieldBad: { borderColor: Colors.negative },
  sizeInput: { flex: 1, minWidth: 0, paddingVertical: 10, fontFamily: Fonts.geistSemiBold, fontSize: 16, color: Colors.black, fontVariant: ['tabular-nums'] },
  unit: { fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500 },
  pressed: { opacity: 0.75 },
});
