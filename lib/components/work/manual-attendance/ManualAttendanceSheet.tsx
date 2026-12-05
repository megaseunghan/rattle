/**
 * 관리자가 직원의 출퇴근 기록을 넣는 시트(확정 시안 O1 '퇴근 시각 넣기'·'기록 넣기', O8 하루 근무 시트에서 열림).
 * - clock_out: 출근은 있고 퇴근만 없는 날 — 찍힌 출근을 읽기 전용으로 보이고 퇴근만 고른다.
 * - day: 그날 기록이 아예 없는 날 — 출근·퇴근을 둘 다 고르고 출근 → 퇴근 순서로 저장한다.
 * 사유 한 줄(필수) → [닫기][저장하기]. 정산을 마친 달 급여가 줄면 확인 요청 화면(O9, PayReductionConfirm)으로 넘어간다.
 * 금액은 확인 요청 화면에만 나온다. 점장 본인 기록은 서버가 거절하고 그 안내를 그대로 보인다.
 */
import { useEffect, useMemo, useState, type JSX } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Radius, Type } from '../../../../constants/designTokens';
import { WorkSheet } from '../WorkSheet';
import { kstTime } from '../../../work/dates';
import { confirmDiscard } from '../../../utils/confirmDiscard';
import { confirmTitle, PayReductionConfirm } from '../store/PayReductionConfirm';
import { ManualTimeFields } from './ManualTimeFields';
import {
  canSaveManual, initialManualDraft, manualProblem, manualSteps, manualTitle, MANUAL_PARTIAL_TEXT, MANUAL_REASON_MAX, outIsNextDay,
  type ManualContext, type ManualDraft,
} from './manualAttendanceValues';
import { useManualAttendanceSave } from './useManualAttendanceSave';

export interface ManualAttendanceSheetProps {
  visible: boolean;
  employee: { id: string; name: string };
  /** 'YYYY-MM-DD' (매장 기준 근무 날짜) */
  workDate: string;
  /** clock_out: 출근은 있고 퇴근만 없음 / day: 그날 기록이 아예 없음(출근+퇴근 둘 다 넣기) */
  mode: 'clock_out' | 'day';
  /** mode가 clock_out일 때 이미 찍힌 출근 시각(ISO). 표시와 '퇴근은 출근 뒤' 검증에 쓴다 */
  clockInAt?: string | null;
  /** 'HH:MM' 근무표 시작(있으면 기본값) */
  scheduleStart?: string | null;
  /** 'HH:MM' 근무표 끝(있으면 기본값) */
  scheduleEnd?: string | null;
  onClose: () => void;
  /**
   * 저장(또는 확인 요청 보내기)까지 끝난 뒤 한 번. 바로 반영되면 onClose 뒤에 부른다.
   * 일부만 저장됐거나(출근만) 결과를 모른 채 닫을 때도 다시 받도록 닫으면서 한 번 부른다.
   */
  onSaved: () => void;
}

export function ManualAttendanceSheet(props: ManualAttendanceSheetProps): JSX.Element {
  const { visible, employee, workDate, mode, clockInAt, scheduleStart, scheduleEnd, onClose, onSaved } = props;
  const flow = useManualAttendanceSave({ employeeId: employee.id, onClose, onSaved });
  const initial = useMemo(() => initialManualDraft(mode, scheduleStart, scheduleEnd), [mode, scheduleStart, scheduleEnd]);
  const [draft, setDraft] = useState<ManualDraft>(initial);
  const [moving, setMoving] = useState(false);
  const { reset } = flow;
  useEffect(() => {
    if (!visible) return;
    setDraft(initial); setMoving(false); reset();
  }, [visible, employee.id, workDate, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const { state } = flow;
  // day 모드에서 출근만 넣었으면 그 뒤로는 퇴근만 넣는다.
  const effectiveMode = state.savedClockInAt ? 'clock_out' : mode;
  const ctx: ManualContext = { mode: effectiveMode, workDate, clockInAt: state.savedClockInAt ?? clockInAt, nowMs: Date.now() };
  const title = manualTitle(employee.name, workDate, effectiveMode);
  if (state.phase === 'confirm' && state.confirm) {
    const { confirm } = state;
    return <WorkSheet visible={visible} title={confirmTitle(employee.name)} onClose={() => { if (confirm.status !== 'sending') flow.close(); }}>
      <PayReductionConfirm name={employee.name} workDate={confirm.workDate ?? workDate} amounts={confirm.amounts} status={confirm.status}
        onClose={() => { if (confirm.status !== 'sending') flow.close(); }} onSend={() => void flow.sendConfirm(draft.reason)} />
    </WorkSheet>;
  }
  const saving = state.phase === 'saving';
  const locked = saving || state.phase === 'unknown' || state.phase === 'done';
  const problem = manualProblem(ctx, draft);
  const ready = !locked && !moving && !flow.previewing && canSaveManual(ctx, draft);
  const dirty = !locked && (draft.reason.trim() !== '' || JSON.stringify(draft) !== JSON.stringify(initial));
  const save = () => { const steps = manualSteps(ctx, draft); if (ready && steps) void flow.save(steps, draft.reason); };
  const fixedClockIn = effectiveMode === 'clock_out' && ctx.clockInAt ? kstTime(ctx.clockInAt) : null;
  const footer = <Footer message={state.message} bad={state.phase !== 'unknown' && !!state.message && state.message !== MANUAL_PARTIAL_TEXT}
    saving={saving} ready={ready} onClose={() => (dirty ? confirmDiscard(flow.close) : flow.close())} onSave={save} />;
  return <WorkSheet visible={visible} title={title} onClose={() => { if (!saving) flow.close(); }} dirty={dirty} footer={footer}>
    {flow.previewing && <Text style={s.note}>미리보기에서는 기록을 넣을 수 없어요.</Text>}
    <ManualTimeFields draft={draft} fixedClockIn={fixedClockIn} outNextDay={outIsNextDay(ctx, draft)} disabled={locked}
      onChange={setDraft} onMoving={setMoving} />
    {!!problem && <Text style={s.problem} accessibilityLiveRegion="polite">{problem}</Text>}
    <Text style={s.label}>사유</Text>
    <TextInput accessibilityLabel="사유" value={draft.reason} editable={!locked} maxLength={MANUAL_REASON_MAX}
      onChangeText={reason => setDraft(old => ({ ...old, reason }))} placeholder={effectiveMode === 'clock_out' ? '예: 퇴근을 안 찍었어요' : '예: 매장폰이 꺼져 있었어요'}
      placeholderTextColor={Colors.gray400} style={s.field} returnKeyType="done" />
  </WorkSheet>;
}

function Footer({ message, bad, saving, ready, onClose, onSave }: {
  message: string | null; bad: boolean; saving: boolean; ready: boolean; onClose: () => void; onSave: () => void;
}) {
  return <View style={s.footer}>
    {!!message && <Text accessibilityRole="alert" style={[s.message, bad && s.messageBad]}>{message}</Text>}
    <View style={s.buttons}>
      <Pressable accessibilityRole="button" disabled={saving} onPress={onClose} style={({ pressed }) => [s.button, s.secondary, pressed && s.pressed]}>
        <Text style={s.secondaryText}>닫기</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: !ready, busy: saving }} disabled={!ready} onPress={onSave}
        style={({ pressed }) => [s.button, ready ? s.primary : s.off, pressed && s.pressed]}>
        <Text style={ready ? s.primaryText : s.offText}>{saving ? '저장하고 있어요' : '저장하기'}</Text>
      </Pressable>
    </View>
  </View>;
}

const s = StyleSheet.create({
  note: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 20, color: Colors.gray500, marginBottom: 4 },
  problem: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, lineHeight: 20, color: Colors.danger, marginTop: 8 },
  label: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.black, marginTop: 16, marginBottom: 6 },
  field: { minHeight: 48, borderRadius: Radius.field, backgroundColor: Colors.gray100, paddingHorizontal: 14, paddingVertical: 12,
    fontFamily: Fonts.wantedRegular, fontSize: Type.md, color: Colors.black, marginBottom: 4 },
  footer: { paddingTop: 12, gap: 8 },
  message: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, lineHeight: 19, color: Colors.action, textAlign: 'center' },
  messageBad: { color: Colors.danger },
  buttons: { flexDirection: 'row', gap: 8 },
  button: { flex: 1, minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  secondary: { backgroundColor: Colors.gray100 },
  secondaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.gray700 },
  primary: { backgroundColor: Colors.action },
  primaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.white },
  off: { backgroundColor: Colors.gray200 },
  offText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.gray400 },
  pressed: { opacity: 0.75 },
});
