/**
 * 출퇴근 정정 요청 고치기(시안 ATT v1 S50 · WORK v2 고치기 시트).
 * 무엇을 고칠지 세 가지(시각이 달라요 / 출근·퇴근이었어요 / 잘못 찍었어요) → 시·분 휠(퇴근은 다음 날도) → 사유 → 요청하기.
 * 제목·뒤로는 담는 쪽(하루 시트·정정 요청 화면)이 `correctionTitle`로 그린다. 고른 값은 담는 쪽이 들고 있어 뒤로 가도 남는다.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { Type } from '../../../constants/designTokens';
import { ClosingTimeWheel } from '../ClosingTimeWheel';
import { NumericText } from '../ui/NumericText';
import { addDays, kstTime } from '../../work/dates';
import {
  availableModes, canSubmit, correctionArgs, currentRecordText, draftProblem, KIND_LABEL, modeLabel, REASON_MAX, submitLabel,
  type CorrectionArgs, type CorrectionDraft, type CorrectionTarget,
} from '../../work/correctionDraft';

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

/** useAttendanceCorrections의 보내기 결과 */
export type CorrectionOutcome = '' | 'saving' | 'saved' | 'unknown' | 'failed' | 'cancelled';

export interface CorrectionFormProps {
  target: CorrectionTarget;
  draft: CorrectionDraft;
  onChange: (draft: CorrectionDraft) => void;
  nowMs: number;
  /** 점장 본인 요청은 사장만 확인한다 */
  isManager: boolean;
  outcome: CorrectionOutcome;
  onSubmit: (args: CorrectionArgs) => void;
  /** 결과를 모를 때 같은 요청을 다시 보내기 전에 요청 기록을 확인하게 한다 */
  onShowRequests: () => void;
}

function dayLabel(date: string): string {
  const [, month, day] = date.split('-').map(Number);
  return `${month}월 ${day}일`;
}

export function CorrectionForm({ target, draft, onChange, nowMs, isManager, outcome, onSubmit, onShowRequests }: CorrectionFormProps) {
  const locked = outcome === 'saving' || outcome === 'unknown';
  // 휠이 관성으로 도는 동안에는 멈출 값이 정해지지 않았으므로 보내지 않는다.
  const [hourMoving, setHourMoving] = useState(false);
  const [minuteMoving, setMinuteMoving] = useState(false);
  const modes = availableModes(target);
  const problem = draftProblem(target, draft, nowMs);
  const ready = canSubmit(target, draft, nowMs) && !locked && !hourMoving && !minuteMoving;
  const usesWheel = draft.mode === 'change' || draft.mode === 'add';
  const set = (patch: Partial<CorrectionDraft>) => { if (!locked) onChange({ ...draft, ...patch }); };
  function submit() {
    const args = correctionArgs(target, draft, nowMs);
    if (args && !locked) onSubmit(args);
  }
  return <View testID="correction-form">
    {modes.length > 1 && <View style={s.row} accessibilityLabel="무엇을 고칠까요">
      {modes.map(mode => {
        const selected = draft.mode === mode;
        return <Pressable key={mode} accessibilityRole="radio" accessibilityState={{ selected, disabled: locked }} disabled={locked}
          onPress={() => set({ mode })} style={[s.choice, selected && s.choiceOn]} testID={`correction-mode-${mode}`}>
          <Text style={[s.choiceText, selected && s.choiceTextOn]} numberOfLines={1} adjustsFontSizeToFit>{modeLabel(target, mode)}</Text>
        </Pressable>;
      })}
    </View>}
    <Text style={s.now}>{currentRecordText(target)}</Text>
    {draft.mode === 'void' && target.punch && <View style={s.box}>
      <NumericText style={s.struck}>{kstTime(target.punch.punched_at)}</NumericText>
      <Text style={s.boxText}>이 {KIND_LABEL[target.kind]} 기록을 지워 달라고 요청해요</Text>
    </View>}
    {draft.mode === 'kind' && target.punch && <View style={s.box}>
      <NumericText style={s.boxTime}>{kstTime(target.punch.punched_at)}</NumericText>
      <Text style={s.boxText}>이 기록을 {KIND_LABEL[target.kind === 'clock_in' ? 'clock_out' : 'clock_in']}으로 바꿔 달라고 요청해요</Text>
    </View>}
    {usesWheel && <>
      {target.kind === 'clock_out' && <View style={[s.row, s.dayRow]} accessibilityLabel="날짜">
        {([0, 1] as const).map(offset => {
          const selected = draft.dayOffset === offset;
          return <Pressable key={offset} accessibilityRole="radio" accessibilityState={{ selected, disabled: locked }} disabled={locked}
            onPress={() => set({ dayOffset: offset })} style={[s.choice, s.dayChoice, selected && s.choiceOn]} testID={`correction-day-${offset}`}>
            <Text style={[s.choiceText, selected && s.choiceTextOn]}>{offset === 0 ? dayLabel(target.workDate) : '다음 날 (새벽)'}</Text>
          </Pressable>;
        })}
      </View>}
      <View style={s.wheel}>
        <View style={s.band} pointerEvents="none" />
        <ClosingTimeWheel label="시" options={HOURS} index={draft.hour} disabled={locked} numeric
          onChange={hour => set({ hour })} onMoving={setHourMoving} testID="correction-wheel-hour" />
        <Text style={s.colon}>:</Text>
        <ClosingTimeWheel label="분" options={MINUTES} index={draft.minute} disabled={locked} numeric
          onChange={minute => set({ minute })} onMoving={setMinuteMoving} testID="correction-wheel-minute" />
      </View>
      {draft.dayOffset === 1 && <Text style={s.hint}>{dayLabel(addDays(target.workDate, 1))} 새벽에 퇴근했어요</Text>}
    </>}
    <Text style={s.problem} accessibilityLiveRegion="polite">{problem}</Text>
    <Text style={s.label}>사유</Text>
    <TextInput accessibilityLabel="사유" editable={!locked} value={draft.reason} onChangeText={reason => set({ reason })}
      multiline maxLength={REASON_MAX} style={s.field} placeholderTextColor={Colors.gray400}
      placeholder={draft.mode === 'add' ? '예: 매장폰이 꺼져 있었어요' : '예: 마감 정리하느라 늦게 찍었어요'} />
    {outcome === 'unknown' ? <>
      <View style={s.note} accessibilityLiveRegion="polite">
        <Text style={s.noteTitle}>앞서 보낸 요청이 처리됐는지 확인하지 못했어요</Text>
        <Text style={s.noteText}>같은 요청을 다시 보내기 전에 요청 기록을 먼저 확인해 주세요</Text>
      </View>
      <Pressable accessibilityRole="button" onPress={onShowRequests} style={[s.button, s.buttonGray]}>
        <Text style={[s.buttonText, s.buttonGrayText]}>요청 기록 보기</Text>
      </Pressable>
    </> : <Pressable accessibilityRole="button" accessibilityState={{ disabled: !ready, busy: outcome === 'saving' }} disabled={!ready}
      onPress={submit} style={[s.button, !ready && s.buttonOff]} testID="correction-submit">
      <Text style={[s.buttonText, !ready && s.buttonOffText]}>{outcome === 'saving' ? '보내고 있어요' : submitLabel(draft.mode)}</Text>
    </Pressable>}
    {outcome === 'failed' && <Text style={s.failed} accessibilityRole="alert">요청하지 못했어요. 잠시 후 다시 눌러 주세요</Text>}
    <Text style={s.who}>{isManager ? '사장님이 확인하면 기록이 바뀌어요' : '사장님이나 점장님이 확인하면 기록이 바뀌어요'}</Text>
  </View>;
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, marginTop: 4, marginBottom: 12 },
  dayRow: { marginTop: 8, marginBottom: 0 },
  choice: { flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  dayChoice: { minHeight: 44 },
  choiceOn: { backgroundColor: Colors.bg },
  choiceText: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.gray700 },
  choiceTextOn: { fontFamily: Fonts.wantedSemiBold, color: Colors.action },
  now: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, textAlign: 'center' },
  box: { backgroundColor: Colors.gray100, borderRadius: 14, padding: 14, alignItems: 'center', gap: 2, marginTop: 8 },
  struck: { fontSize: 22, fontWeight: '600', color: Colors.gray400, textDecorationLine: 'line-through' },
  boxTime: { fontSize: 22, fontWeight: '600', color: Colors.black },
  boxText: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray600, textAlign: 'center' },
  wheel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 8, paddingHorizontal: 40 },
  band: { position: 'absolute', left: 0, right: 0, top: 68, height: 44, borderRadius: 12, backgroundColor: Colors.gray100 },
  colon: { fontFamily: Fonts.geistSemiBold, fontSize: 20, color: Colors.gray700 },
  hint: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, textAlign: 'center' },
  problem: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.danger, textAlign: 'center', minHeight: 20, marginTop: 4 },
  label: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.black, marginTop: 6, marginBottom: 6 },
  field: { minHeight: 84, borderRadius: 14, backgroundColor: Colors.gray100, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 12,
    fontFamily: Fonts.wantedRegular, fontSize: Type.md, lineHeight: 22, color: Colors.black, textAlignVertical: 'top' },
  button: { minHeight: 52, borderRadius: 14, backgroundColor: Colors.action, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  buttonOff: { backgroundColor: Colors.gray200 },
  buttonText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.white },
  buttonOffText: { color: Colors.gray400 },
  buttonGray: { backgroundColor: Colors.gray100, marginTop: 10 },
  buttonGrayText: { color: Colors.gray700 },
  note: { backgroundColor: Colors.gray100, borderRadius: 14, padding: 12, marginTop: 16, gap: 2 },
  noteTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.black },
  noteText: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray600 },
  failed: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.danger, textAlign: 'center', marginTop: 10 },
  who: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, textAlign: 'center', marginTop: 12 },
});
