/* design-system: S22 급여 마감 1단계 시트(시안 O2). 답한 줄 '바꾸기'(유급↔무급·다른 답·답 지우기)와 정규직 하루치 공제 묻기
 * "하루치 n원을 뺄까요?" [빼지 않기][n원 빼기] — 기본 강조는 '빼지 않기'. 한 시트 안에서 바꾸기 → 공제 묻기로 넘어간다(iOS 시트 겹침 방지). */
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import type { Employee } from '../../../types';
import { formatMonthDayWeekday } from '../../utils/payday';
import { TitledSheet } from '../ui/TitledSheet';
import { answerLabel, changeOptions, deductPreview, monthDays, type AnsweredPerson, type ChangeOption } from './closeGapModel';
import { GrayNote } from './parts';

export interface DeductTarget {
  employee: Employee;
  workDate: string;
  kind: 'absence_unexcused' | 'absence_approved';
  isPaid: boolean | null;
  /** 줄 key(저장 결과 문구 자리) */
  rowKey: string;
  /** '바꾸기'에서 넘어왔으면 그 답(뒤로 가기) */
  from?: AnsweredPerson;
}

export type RestSheetTarget = { mode: 'change'; answer: AnsweredPerson; rowKey: string } | ({ mode: 'deduct' } & DeductTarget);

interface RestDaySheetProps {
  target: RestSheetTarget | null;
  /** 누른 버튼(저장 중) */
  busy: string | null;
  error: string | null;
  onClose: () => void;
  onBack: () => void;
  onPick: (option: ChangeOption) => void;
  onDeduct: (deduct: boolean) => void;
}

function titleOf(target: RestSheetTarget): string {
  if (target.mode === 'change') return `${target.answer.employee.name} 님 ${formatMonthDayWeekday(target.answer.work_date)} 답 바꾸기`;
  return `${target.employee.name} 님 ${formatMonthDayWeekday(target.workDate)} ${target.kind === 'absence_unexcused' ? '무단결근' : '무급 결근'}`;
}

export function RestDaySheet({ target, busy, error, onClose, onBack, onPick, onDeduct }: RestDaySheetProps) {
  const back = target?.mode === 'deduct' && target.from ? onBack : undefined;
  return (
    <TitledSheet visible={!!target} title={target ? titleOf(target) : ''} onClose={onClose} onBack={back}>
      {target?.mode === 'change' && <ChangeBody answer={target.answer} busy={busy} onPick={onPick} />}
      {target?.mode === 'deduct' && <DeductBody target={target} busy={busy} onDeduct={onDeduct} />}
      {!!error && <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text>}
    </TitledSheet>
  );
}

function ChangeBody({ answer, busy, onPick }: { answer: AnsweredPerson; busy: string | null; onPick: (option: ChangeOption) => void }) {
  return (
    <View>
      <Text style={s.lead}>지금 답은 ‘{answerLabel(answer)}’이에요.</Text>
      <View style={s.options}>
        {changeOptions(answer).map(option => (
          <Pressable key={option.label} accessibilityRole="button" accessibilityLabel={option.label} accessibilityState={{ disabled: busy !== null, busy: busy === option.label }}
            disabled={busy !== null} onPress={() => onPick(option)} style={({ pressed }) => [s.option, pressed && s.pressed, busy !== null && busy !== option.label && s.dim]}>
            {busy === option.label ? <ActivityIndicator color={Colors.gray600} />
              : <Text style={[s.optionText, option.choice.kind === null && s.optionGray]}>{option.label}</Text>}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function DeductBody({ target, busy, onDeduct }: { target: DeductTarget; busy: string | null; onDeduct: (deduct: boolean) => void }) {
  const month = Number(target.workDate.slice(5, 7));
  const amount = deductPreview(target.employee, target.workDate);
  const amountLabel = amount == null ? null : `${amount.toLocaleString('ko-KR')}원`;
  const deductLabel = amountLabel ? `${amountLabel} 빼기` : '하루치 빼기';
  return (
    <View>
      {amountLabel ? (
        <Text style={s.lead}>{month}월 급여에서 하루치 <Text style={s.strong}>{amountLabel}</Text>을 뺄까요? {month}월 일수({monthDays(target.workDate.slice(0, 7))}일)로 나눈 금액이에요.</Text>
      ) : <Text style={s.lead}>{month}월 급여에서 하루치를 뺄까요?</Text>}
      <GrayNote style={s.note} text={`빼지 않아도 ${target.kind === 'absence_unexcused' ? '무단결근' : '결근'} 기록은 남아요.`} />
      <View style={s.row2}>
        <SheetButton label="빼지 않기" primary busy={busy === 'skip'} disabled={busy !== null} onPress={() => onDeduct(false)} />
        <SheetButton label={deductLabel} busy={busy === 'deduct'} disabled={busy !== null} onPress={() => onDeduct(true)} />
      </View>
    </View>
  );
}

function SheetButton({ label, primary, busy, disabled, onPress }: { label: string; primary?: boolean; busy: boolean; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, busy }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [s.btn, primary && s.btnPrimary, pressed && s.pressed, disabled && !busy && s.dim]}>
      {busy ? <ActivityIndicator color={primary ? Colors.white : Colors.gray600} /> : <Text style={[s.btnText, primary && s.btnTextPrimary]}>{label}</Text>}
    </Pressable>
  );
}

const s = StyleSheet.create({
  lead: { fontSize: 15, lineHeight: 24, color: Colors.gray600 },
  strong: { fontWeight: '700', color: Colors.black },
  note: { marginTop: 14 },
  options: { gap: 8, marginTop: 14, marginBottom: 4 },
  option: { minHeight: 52, borderRadius: 14, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  optionText: { fontSize: 16, fontWeight: '600', color: Colors.gray700 },
  optionGray: { color: Colors.gray500, fontWeight: '500' },
  row2: { flexDirection: 'row', gap: 8, marginTop: 20, marginBottom: 4 },
  btn: { flex: 1, minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.gray100, paddingHorizontal: 8 },
  btnPrimary: { backgroundColor: Colors.action },
  btnText: { fontSize: 16, fontWeight: '600', color: Colors.gray700 },
  btnTextPrimary: { color: Colors.white },
  error: { fontSize: 14, lineHeight: 20, color: Colors.negative, marginTop: 10 },
  pressed: { opacity: 0.7 },
  dim: { opacity: 0.5 },
});
