/* design-system: S22 급여 마감 v4 · 3단계 내보내고 정산 완료하기(점장: 정산 완료하기) + 완료 카드 + CSV 줄(사장만).
 * 시안 O4·O5: 해당할 때만 회색 안내(notices). 서버가 정산을 막으면 이유와 돌아갈 단계(1단계 빠진 것·2단계 주휴, block). */
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { AppIcon } from '../../icons/AppIcon';
import { NumericText } from '../ui/NumericText';
import { namesOf, type CloseRow } from '../../payroll/close';
import { ActionText, Chip, Divider, GrayNote, InfoLine, StepButton, StepCard, type StepLook } from './parts';

export function settleTitle(isOwner: boolean): string {
  return isOwner ? '내보내고 정산 완료하기' : '정산 완료하기';
}

interface SettleStepProps {
  look: StepLook;
  month: number;
  isOwner: boolean;
  rows: CloseRow[];
  total: number;
  /** 정산 전이고 내가 정산할 수 있는 사람 */
  todo: CloseRow[];
  /** 정산 전이지만 사장이 정산할 사람(점장 본인 명세) */
  ownerOnly: CloseRow[];
  /** 정산 전이고 공제 없이 계산된 사람(주 근무시간 없음 또는 다시 계산 필요) */
  noDeduction: CloseRow[];
  /** 방금 정산 완료로 바꾸지 못한 사람 */
  failed: CloseRow[];
  /** 방금 정산을 요청한 인원(실패 안내의 '나머지 n명은 바꿨어요'에 쓴다) */
  requestedCount: number;
  lockedSub: string;
  settling: boolean;
  exporting: boolean;
  /** 공제 없음 안내의 행동('정하기' 또는 '다시 계산') */
  noteAction?: { label: string; onPress: () => void };
  onExport: () => void;
  onSettle: () => void;
  /** 5인 이상·상시 근로자 안내(값이 있을 때만 채운다) */
  notices?: ReactNode;
  /** 주휴수당을 더하지 않은 사람 안내 한 줄 */
  weeklyRestNote?: string | null;
  /** 서버가 정산을 막은 이유와 돌아갈 단계(back: 버튼 글자) */
  block?: { text: string; back: string; onBack: () => void } | null;
}

export function SettleStep(props: SettleStepProps) {
  const { look, isOwner, rows, todo, ownerOnly, failed } = props;
  const title = settleTitle(isOwner);
  if (look !== 'open') return <StepCard n={3} title={title} sub={props.lockedSub} look={look} />;
  const pending = [...todo, ...ownerOnly];
  const settledCount = rows.length - pending.length;
  const someSettled = settledCount > 0;
  const changedCount = props.requestedCount - failed.length;
  // 내가 정산할 사람이 없고 점장 본인 명세만 남았으면 사장 정산을 기다린다(명세가 바뀐 것이 아니다).
  const waitingOwner = todo.length === 0 && ownerOnly.length > 0;
  const sub = waitingOwner ? '사장님 정산을 기다려요' : failed.length ? `${todo.length}명 남았어요`
    : someSettled ? `${todo.length}명 명세가 바뀌었어요` : `${rows.length}명 정산 전`;
  return (
    <StepCard n={3} title={title} sub={sub} look="open">
      <Divider />
      {someSettled && !failed.length && !waitingOwner
        ? <InfoLine strong text={`${namesOf(todo)}은 정산 전이에요. 나머지 ${settledCount}명은 그대로 정산 완료예요.`} />
        : <View style={s.tot}><Text style={s.totKey}>{rows.length}명 예상 실수령 합계</Text><NumericText style={s.totValue}>{props.total.toLocaleString('ko-KR')}<Text style={s.totUnit}>원</Text></NumericText></View>}
      {failed.length > 0 && (
        <View style={s.err} accessibilityLiveRegion="polite">
          <Text style={s.errTitle}>{namesOf(failed)}은 정산 완료로 바꾸지 못했어요</Text>
          <Text style={s.errBody}>{changedCount > 0 ? `나머지 ${changedCount}명은 바꿨어요. ` : ''}다시 해 주세요.</Text>
        </View>
      )}
      {props.block && (
        <View style={s.err} accessibilityLiveRegion="polite">
          <Text style={s.errBody}>{props.block.text}</Text>
          <View style={s.errAct}><ActionText label={props.block.back} small onPress={props.block.onBack} /></View>
        </View>
      )}
      {props.notices}
      {!!props.weeklyRestNote && <InfoLine text={props.weeklyRestNote} />}
      {props.noDeduction.length > 0 && (
        <GrayNote style={s.note} text={`${namesOf(props.noDeduction)}은 공제 없이 계산했어요`} action={props.noteAction?.label} onAction={props.noteAction?.onPress} />
      )}
      {ownerOnly.length > 0 && <InfoLine text={`${namesOf(ownerOnly)} 명세는 사장님이 정산해요`} />}
      {isOwner && <CsvRow inStep busy={props.exporting} onPress={props.onExport} month={props.month} />}
      {todo.length > 0 && <StepButton label={`${todo.length}명 정산 완료로 바꾸기`} busy={props.settling} onPress={props.onSettle} />}
    </StepCard>
  );
}

/** 'CSV로 내려받기 · 11월 직원·일용근로자 급여·근무 기록' */
export function CsvRow({ inStep, busy, onPress, month }: { inStep?: boolean; busy: boolean; onPress: () => void; month: number }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="CSV로 내려받기" accessibilityState={{ busy, disabled: busy }} disabled={busy} onPress={onPress}
      style={({ pressed }) => [s.link, inStep ? s.linkInStep : s.linkCard, pressed && s.pressed]}>
      <View style={s.linkIcon}><AppIcon name="document-text-outline" size={22} color={Colors.positive} /></View>
      <View style={s.linkText}>
        <Text style={s.linkTitle}>CSV로 내려받기</Text>
        <Text style={s.linkSub}>{month}월 직원·일용근로자 급여·근무 기록</Text>
      </View>
      {busy ? <ActivityIndicator color={Colors.gray500} /> : <AppIcon name="chevron-forward" size={18} color={Colors.gray400} />}
    </Pressable>
  );
}

export function DoneCard({ month, total, count, settledOn }: { month: number; total: number; count: number; settledOn: string | null }) {
  return (
    <View style={s.done}>
      <View style={s.doneTop}><Text style={s.doneTitle}>{month}월 정산을 마쳤어요</Text><Chip label="정산 완료" tone="ok" /></View>
      <NumericText style={s.doneBig} accessibilityLabel={`${count}명 예상 실수령 합계 ${total.toLocaleString('ko-KR')}원`}>{total.toLocaleString('ko-KR')}<Text style={s.doneUnit}>원</Text></NumericText>
      <Text style={s.doneMeta}>{count}명 예상 실수령 합계{settledOn ? ` · ${settledOn}` : ''}</Text>
      <View style={s.doneInfo}>
        <AppIcon name="information-circle-outline" size={18} color={Colors.gray500} />
        <Text style={s.doneInfoText}>명세를 고치면 그 사람만 정산 완료가 풀려요.</Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  tot: { flexDirection: 'row', alignItems: 'baseline', gap: 8, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 4 },
  totKey: { flex: 1, fontSize: 15, color: Colors.gray600 },
  totValue: { fontSize: 20, fontWeight: '600', color: Colors.black },
  totUnit: { fontSize: 15, fontWeight: '500' },
  err: { marginHorizontal: 20, marginTop: 10, backgroundColor: Colors.gray100, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  errTitle: { fontSize: 14, fontWeight: '600', color: Colors.gray700, marginBottom: 2 },
  errBody: { fontSize: 14, lineHeight: 21, color: Colors.gray700 },
  errAct: { flexDirection: 'row', marginLeft: -8 },
  note: { marginHorizontal: 20, marginTop: 8 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingLeft: 20, paddingRight: 16, paddingVertical: 10, backgroundColor: Colors.white },
  linkInStep: { borderTopWidth: 1, borderTopColor: Colors.hairline, marginTop: 8 },
  linkCard: { borderRadius: 20 },
  linkIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: Colors.sentiment.positiveBg, alignItems: 'center', justifyContent: 'center' },
  linkText: { flex: 1, minWidth: 0 },
  linkTitle: { fontSize: 16, fontWeight: '600', color: Colors.black },
  linkSub: { fontSize: 13, color: Colors.gray500, marginTop: 2 },
  pressed: { opacity: 0.7 },
  done: { backgroundColor: Colors.white, borderRadius: 20, padding: 20 },
  doneTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  doneTitle: { flex: 1, fontSize: 15, color: Colors.gray600 },
  doneBig: { fontSize: 30, fontWeight: '600', color: Colors.black, letterSpacing: -0.6, marginTop: 6 },
  doneUnit: { fontSize: 19, fontWeight: '500' },
  doneMeta: { fontSize: 14, color: Colors.gray500, marginTop: 4 },
  doneInfo: { flexDirection: 'row', gap: 8, paddingTop: 12, marginTop: 14, borderTopWidth: 1, borderTopColor: Colors.hairline },
  doneInfoText: { flex: 1, fontSize: 14, lineHeight: 21, color: Colors.gray500 },
});
