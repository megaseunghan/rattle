/* design-system: S22 급여 마감 v4 · 공제 고치기 시트('OOO 님 소득세')와 정산 확인 시트('n명을 정산 완료로 바꿀까요?'). */
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { TitledSheet } from '../ui/TitledSheet';
import { amountText, parseAmount, won } from '../daily-labor/format';
import { GrayNote } from './parts';
import { confirmDiscard } from '../../utils/confirmDiscard';

export interface DeductionEditTarget {
  payrollId: string;
  name: string;
  label: string;
  saved: number;
  /** 앱이 계산한 예상값. 모르면 null(되돌리기를 보이지 않는다). */
  expected: number | null;
  /** 예상값을 계산하는 중이면 true(모르는 것과 구분한다) */
  expectedLoading?: boolean;
  /** 이 칸에 넣을 수 있는 최대 금액(세전 - 다른 공제 합계) */
  max: number;
  settled: boolean;
}

interface DeductionSheetProps {
  target: DeductionEditTarget | null;
  saving: boolean;
  onClose: () => void;
  onSave: (value: number) => void;
}

export function DeductionSheet({ target, saving, onClose, onSave }: DeductionSheetProps) {
  const [edited, setEdited] = useState(false);
  useEffect(() => { if (!target) setEdited(false); }, [target]);
  // 저장 중에는 묻지 않는다(닫아도 저장은 이어진다). 저장이 끝나면 화면이 시트를 닫는다.
  const dirty = edited && !saving;
  const requestClose = () => { if (dirty) confirmDiscard(onClose); else onClose(); };
  return (
    <TitledSheet visible={!!target} title={target ? `${target.name} 님 ${target.label}` : ''} onClose={onClose} dirty={dirty}>
      {target && <DeductionForm key={`${target.payrollId}:${target.label}:${target.saved}`} target={target} saving={saving}
        onClose={requestClose} onSave={onSave} onDirtyChange={setEdited} />}
    </TitledSheet>
  );
}

function DeductionForm({ target, saving, onClose, onSave, onDirtyChange }: Omit<DeductionSheetProps, 'target'> & {
  target: DeductionEditTarget; onDirtyChange: (dirty: boolean) => void;
}) {
  const [value, setValue] = useState<number | null>(target.saved);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { onDirtyChange(value !== target.saved); }, [value, target.saved, onDirtyChange]);
  const edited = target.expected != null && target.saved !== target.expected;
  const submit = (next: number | null) => {
    if (saving) return;
    if (next == null) { setError('금액을 숫자로 적어 주세요'); return; }
    if (next > target.max) { setError(`공제 합계가 세전보다 커져요. ${won(target.max)}까지 적을 수 있어요`); return; }
    setError(null);
    onSave(next);
  };
  return (
    <View>
      <Text style={s.lead}>실제로 뗄 금액을 적어 주세요.</Text>
      <View style={[s.inputBox, !!error && s.inputError]}>
        <TextInput style={s.input} value={amountText(value)} onChangeText={text => { setValue(parseAmount(text)); setError(null); }}
          keyboardType="number-pad" selectTextOnFocus autoFocus accessibilityLabel={`${target.label} 금액`} editable={!saving} />
        <Text style={s.unit}>원</Text>
      </View>
      {!!error && <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text>}
      <View style={s.ref}>
        <Text style={s.refText}>{target.expected == null ? (target.expectedLoading ? '예상값을 계산하고 있어요' : '예상값을 불러오지 못했어요') : `앱이 계산한 예상 ${won(target.expected)}`}</Text>
        {edited && target.expected != null && (
          <Pressable accessibilityRole="button" disabled={saving} onPress={() => submit(target.expected)} hitSlop={4} style={({ pressed }) => [s.refAct, pressed && s.pressed]}>
            <Text style={s.refActText}>예상값으로 되돌리기</Text>
          </Pressable>
        )}
      </View>
      {target.settled && <GrayNote style={s.note} text={`저장하면 ${target.name} 님은 정산 완료가 풀려요`} />}
      <SheetButtons left="닫기" right="저장하기" busy={saving} onLeft={onClose} onRight={() => submit(value)} />
    </View>
  );
}

interface ConfirmSheetProps {
  visible: boolean;
  count: number;
  noDeductionNames: string | null;
  onClose: () => void;
  onConfirm: () => void;
}

export function ConfirmSettleSheet({ visible, count, noDeductionNames, onClose, onConfirm }: ConfirmSheetProps) {
  return (
    <TitledSheet visible={visible} title={`${count}명을 정산 완료로 바꿀까요?`} onClose={onClose}>
      <Text style={s.lead}>명세를 고치면 그 사람만 정산 완료가 풀려요.</Text>
      {noDeductionNames && <GrayNote style={s.note} text={`${noDeductionNames}은 공제 없이 계산했어요`} />}
      <SheetButtons left="닫기" right="정산 완료로 바꾸기" onLeft={onClose} onRight={onConfirm} />
    </TitledSheet>
  );
}

function SheetButtons({ left, right, busy, onLeft, onRight }: { left: string; right: string; busy?: boolean; onLeft: () => void; onRight: () => void }) {
  return (
    <View style={s.row2}>
      <Pressable accessibilityRole="button" onPress={onLeft} style={({ pressed }) => [s.btn, pressed && s.pressed]}><Text style={s.btnText}>{left}</Text></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={right} accessibilityState={{ busy: !!busy, disabled: !!busy }} disabled={busy} onPress={onRight}
        style={({ pressed }) => [s.btn, s.btnPrimary, pressed && s.pressed]}>
        {busy ? <ActivityIndicator color={Colors.white} /> : <Text style={[s.btnText, s.btnTextPrimary]}>{right}</Text>}
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  lead: { fontSize: 15, lineHeight: 24, color: Colors.gray600 },
  inputBox: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 16, borderWidth: 2, borderColor: Colors.action, borderRadius: 14, paddingHorizontal: 16, minHeight: 60 },
  inputError: { borderColor: Colors.negative },
  input: { flex: 1, minWidth: 0, fontSize: 24, fontWeight: '600', color: Colors.black, paddingVertical: 10 },
  unit: { fontSize: 18, color: Colors.gray600 },
  error: { fontSize: 14, color: Colors.negative, marginTop: 8 },
  ref: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, minHeight: 44 },
  refText: { flex: 1, fontSize: 14, color: Colors.gray500 },
  refAct: { minHeight: 44, justifyContent: 'center', paddingLeft: 8 },
  refActText: { fontSize: 14, fontWeight: '600', color: Colors.action },
  note: { marginTop: 14 },
  row2: { flexDirection: 'row', gap: 8, marginTop: 20, marginBottom: 4 },
  btn: { flex: 1, minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.gray100 },
  btnPrimary: { backgroundColor: Colors.action },
  btnText: { fontSize: 16, fontWeight: '600', color: Colors.gray700 },
  btnTextPrimary: { color: Colors.white },
  pressed: { opacity: 0.7 },
});
