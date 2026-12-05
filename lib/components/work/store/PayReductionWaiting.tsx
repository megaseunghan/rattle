/**
 * 확정 시안 O9 — 직원 확인을 기다리는 감액 정정(정정 시트 아래). 직원 계정이 없거나 직접 말로 동의를 받은 경우
 * '직원에게 직접 동의를 받았어요' → 어떻게 받았는지 적기(1~1000자) → 기록하면 정정이 반영된다.
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Radius, Type } from '../../../../constants/designTokens';
import { NumericText } from '../../ui/NumericText';
import { getErrorMessage } from '../../../utils/error';
import type { PayReductionRequestV2 } from '../../../types/payrollAbsence';
import type { PayReductionStatus } from '../../../../types';
import { changeLine, CONSENT_NOTE_MAX, consentNoteError, consentResultText, grossChangeText } from './payReductionText';

export interface PayReductionWaitingProps {
  rows: readonly PayReductionRequestV2[];
  /** 불러오지 못했으면 다시 불러오기를 보인다 */
  failed: boolean;
  saving: boolean;
  onRetry: () => void;
  /**
   * 성공하면 resolve(status = 서버 처리 결과, cancelled면 그사이 기록이 바뀌어 취소됨 / refreshRequired = 저장은 됐는데 다시 받지 못함),
   * 실패하면 throw(문구는 서비스가 해요체로 만든다)
   */
  onConsent: (id: string, note: string) => Promise<{ refreshRequired: boolean; status: PayReductionStatus }>;
}

export function PayReductionWaiting({ rows, failed, saving, onRetry, onConsent }: PayReductionWaitingProps) {
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<{ id: string; ok: boolean; text: string } | null>(null);
  useEffect(() => { if (open && !rows.some(row => row.id === open)) { setOpen(null); setNote(''); } }, [rows, open]);
  if (failed && !rows.length) return <View style={s.section}>
    <Text style={s.head}>직원 확인을 기다리는 정정을 불러오지 못했어요</Text>
    <Pressable accessibilityRole="button" onPress={onRetry} style={s.link}><Text style={s.linkText}>다시 불러오기</Text></Pressable>
  </View>;
  // 마지막 건을 처리해 목록이 비어도 결과(반영됨·취소됨)는 남긴다.
  if (!rows.length) return message ? <Text accessibilityLiveRegion="polite" style={[s.result, !message.ok && s.bad]}>{message.text}</Text> : null;

  async function submit(id: string) {
    if (saving || consentNoteError(note)) return;
    try {
      const { refreshRequired, status } = await onConsent(id, note);
      setOpen(null); setNote('');
      setMessage({ id, ok: status !== 'cancelled', text: consentResultText(status, refreshRequired) });
    } catch (e) {
      setMessage({ id, ok: false, text: getErrorMessage(e, '기록하지 못했어요. 다시 시도해 주세요.') });
    }
  }
  return <View style={s.section}>
    <Text style={s.head} accessibilityRole="header">직원 확인을 기다려요 {rows.length}건</Text>
    {!!message && !rows.some(row => row.id === message.id) && <Text accessibilityLiveRegion="polite" style={[s.result, !message.ok && s.bad]}>{message.text}</Text>}
    {rows.map(row => {
      const line = changeLine(row.work_date, row);
      const gross = grossChangeText(row);
      const editing = open === row.id;
      const error = editing && note.trim() ? consentNoteError(note) : null;
      return <View key={row.id} style={s.item}>
        <Text style={s.name}>{row.employee_name}</Text>
        {!!line && <Text style={s.line}>{line}</Text>}
        {!!gross && <NumericText style={s.line}>{gross}</NumericText>}
        {editing ? <>
          <Text style={s.label}>어떻게 동의를 받았는지 적어 주세요</Text>
          <TextInput accessibilityLabel="동의 받은 방법" value={note} onChangeText={setNote} multiline maxLength={CONSENT_NOTE_MAX} editable={!saving}
            placeholder="예: 12월 5일 매장에서 직접 설명하고 동의받음" placeholderTextColor={Colors.gray400} style={s.input} />
          {!!error && <Text accessibilityRole="alert" style={s.bad}>{error}</Text>}
          <View style={s.buttons}>
            <Pressable accessibilityRole="button" disabled={saving} onPress={() => { setOpen(null); setNote(''); }} style={[s.button, s.secondary]}>
              <Text style={s.secondaryText}>그만두기</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: saving || !!consentNoteError(note) }} disabled={saving || !!consentNoteError(note)}
              onPress={() => void submit(row.id)} style={[s.button, !saving && !consentNoteError(note) ? s.primary : s.disabled]}>
              <Text style={!saving && !consentNoteError(note) ? s.primaryText : s.disabledText}>{saving ? '기록하고 있어요' : '기록하기'}</Text>
            </Pressable>
          </View>
        </> : <Pressable accessibilityRole="button" disabled={saving} onPress={() => { setOpen(row.id); setNote(''); setMessage(null); }} style={s.link}>
          <Text style={s.linkText}>직원에게 직접 동의를 받았어요</Text>
        </Pressable>}
        {message?.id === row.id && <Text accessibilityLiveRegion="polite" style={[s.result, !message.ok && s.bad]}>{message.text}</Text>}
      </View>;
    })}
  </View>;
}

const s = StyleSheet.create({
  section: { marginTop: 16, paddingTop: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder, gap: 4 },
  head: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.gray600 },
  item: { paddingVertical: 12, gap: 4 },
  name: { fontFamily: Fonts.wantedBold, fontSize: Type.lg, color: Colors.black },
  line: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray700 },
  label: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.black, marginTop: 6 },
  input: { minHeight: 72, borderRadius: Radius.field, backgroundColor: Colors.gray100, padding: 12, fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.black, textAlignVertical: 'top' },
  buttons: { flexDirection: 'row', gap: 10, marginTop: 6 },
  button: { flex: 1, minHeight: 48, borderRadius: Radius.field, alignItems: 'center', justifyContent: 'center' },
  secondary: { backgroundColor: Colors.gray100 },
  secondaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.gray700 },
  primary: { backgroundColor: Colors.action },
  primaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.white },
  disabled: { backgroundColor: Colors.gray200 },
  disabledText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.gray400 },
  link: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  linkText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.action },
  result: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.action, marginTop: 4 },
  bad: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.danger },
});
