/**
 * 사장·점장 정정 요청 시트(시안 WORK E안). 여는 곳: 홈 겹친 알림·알림 탭 확인할 일·직원 기록 없는 사장님 내 근무(CorrectionInbox).
 * 시트: 이름·날짜·종류, 원래 시각 취소선 → 요청 시각, 사유, '반려 | 승인'. 반려는 사유를 적어야 버튼이 켜진다.
 * 점장 본인 요청은 서버가 사장만 승인하게 하므로 점장 화면 목록에서 뺀다(usePendingCorrections에서 거른다).
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Radius, Type } from '../../../../constants/designTokens';
import { NumericText } from '../../ui/NumericText';
import { WorkSheet } from '../WorkSheet';
import { kstDate, kstDateOf, kstTime, shortDateText } from '../../../work/dates';
import type { AttendanceCorrectionWithHistory } from '../../../../types';
import type { ChangePreview, ReviewOutcomeV2 } from './useCorrectionReviewV2';
import { confirmTitle, PayReductionConfirm, type ConfirmStatus } from './PayReductionConfirm';
import { PayReductionWaiting, type PayReductionWaitingProps } from './PayReductionWaiting';

const KIND_TEXT = { clock_in: '출근', clock_out: '퇴근' } as const;
const REJECT_NOTE_MAX = 500;

function relativeDay(iso: string, today: string): string {
  const days = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${kstDateOf(iso)}T12:00:00Z`)) / 86_400_000);
  return days <= 0 ? '오늘' : days === 1 ? '어제' : `${days}일 전`;
}

/** 정정이 걸린 근무 날짜 */
function requestDate(row: AttendanceCorrectionWithHistory): string {
  return row.original_snapshot?.work_date ?? (row.requested_time ? kstDateOf(row.requested_time) : kstDateOf(row.created_at));
}

function RequestLine({ row }: { row: AttendanceCorrectionWithHistory }) {
  const original = row.original_snapshot;
  const kind = row.kind ?? original?.kind ?? 'clock_in';
  const date = requestDate(row);
  if (row.action === 'add') {
    return <Text style={s.line}>{shortDateText(date)} {KIND_TEXT[kind]} 기록 추가 · <NumericText style={s.strong}>{row.requested_time ? kstTime(row.requested_time) : ''}</NumericText></Text>;
  }
  if (row.action === 'void') {
    return <Text style={s.line}>{shortDateText(date)} {KIND_TEXT[original?.kind ?? kind]} 기록 지우기{original ? ` · ${kstTime(original.punched_at)}` : ''}</Text>;
  }
  const label = original && original.kind !== kind ? `${KIND_TEXT[original.kind]} → ${KIND_TEXT[kind]}` : `${KIND_TEXT[kind]} 시각`;
  return <Text style={s.line}>{shortDateText(date)} {label} · {original && <Text style={s.struck}>{kstTime(original.punched_at)}</Text>} → <NumericText style={s.strong}>{row.requested_time ? kstTime(row.requested_time) : ''}</NumericText></Text>;
}

const OUTCOME_TEXT: Partial<Record<ReviewOutcomeV2, string>> = {
  saving: '처리하고 있어요',
  approved: '승인했어요. 기록이 바뀌었어요',
  rejected: '반려했어요',
  unknown: '처리됐는지 확인하지 못했어요. 시트를 닫았다가 다시 열어 확인해 주세요',
  failed: '처리하지 못했어요. 이미 처리됐거나 취소된 요청일 수 있어요',
  forbidden: '점장 본인 요청은 사장님만 확인할 수 있어요',
  confirm_required: '정산을 마친 달이라 급여가 줄어드는 변경은 직원 확인이 필요해요.',
  confirm_sent: '확인 요청을 보냈어요',
};

/** 사장 화면의 '권한 없음'은 점장 본인 요청 때문이 아니다(퇴사한 직원 등) — 다른 안내를 보인다 */
function outcomeText(outcome: ReviewOutcomeV2, isOwner: boolean): string | undefined {
  if (outcome === 'forbidden' && isOwner) return '처리할 수 없는 요청이에요. 목록을 다시 확인해 주세요';
  return OUTCOME_TEXT[outcome];
}

export interface CorrectionSheetProps {
  visible: boolean;
  rows: readonly AttendanceCorrectionWithHistory[];
  managerEmployeeId: string | null;
  isOwner: boolean;
  outcome: { id: string; outcome: ReviewOutcomeV2; preview?: ChangePreview | null };
  onReview: (id: string, approve: boolean, note: string) => void;
  /** confirm_required 화면의 '확인 요청 보내기'(O9). 없으면 그 화면을 쓰지 않는다. */
  onSendConfirm?: (id: string) => void;
  /** confirm_required 화면 '닫기' — 결과를 지우고 목록으로 돌아간다 */
  onDismissConfirm?: () => void;
  /** 직원 확인을 기다리는 감액 정정(O9). 없으면 그리지 않는다. */
  waiting?: PayReductionWaitingProps;
  onClose: () => void;
}

interface Confirming { id: string; name: string; workDate: string; preview: ChangePreview }

/** 전·후를 받지 못했을 때(서버가 확인 필요 오류로만 알려 옴): 시간·금액 줄만 감추고 확인 요청은 보낼 수 있게 한다. */
const NO_PREVIEW: ChangePreview = { before_minutes: null, after_minutes: null, before_gross: null, after_gross: null };

/** 확인 요청 화면 상태: 보내는 중 → 보냄/바로 반영/실패/모름 */
function confirmStatus(outcome: ReviewOutcomeV2): ConfirmStatus {
  if (outcome === 'saving') return 'sending';
  if (outcome === 'confirm_sent') return 'sent';
  if (outcome === 'approved') return 'applied';
  if (outcome === 'unknown') return 'unknown';
  if (outcome === 'failed' || outcome === 'forbidden') return 'failed';
  return '';
}

export function CorrectionSheet({ visible, rows, managerEmployeeId, isOwner, outcome, onReview, onSendConfirm, onDismissConfirm, waiting, onClose }: CorrectionSheetProps) {
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  useEffect(() => { if (!visible) { setRejecting(null); setNote(''); setConfirming(null); } }, [visible]);
  // v2가 confirm_required를 돌려주면 그 요청의 이름·날짜를 붙잡아 둔다(보낸 뒤 목록에서 빠져도 화면을 유지).
  useEffect(() => {
    if (outcome.outcome !== 'confirm_required' || !onSendConfirm) return;
    const row = rows.find(item => item.id === outcome.id);
    if (row) setConfirming({ id: row.id, name: row.employee?.name ?? '직원', workDate: requestDate(row), preview: outcome.preview ?? NO_PREVIEW });
  }, [outcome.outcome, outcome.id, outcome.preview]); // eslint-disable-line react-hooks/exhaustive-deps
  const today = kstDate();
  const busy = outcome.outcome === 'saving';
  if (confirming && onSendConfirm) {
    const status = outcome.id === confirming.id ? confirmStatus(outcome.outcome) : '';
    return <WorkSheet visible={visible} title={confirmTitle(confirming.name)} onClose={onClose}>
      <PayReductionConfirm name={confirming.name} workDate={confirming.workDate} amounts={confirming.preview} status={status}
        onClose={() => { if (status === 'sending') return; setConfirming(null); onDismissConfirm?.(); }}
        onSend={() => onSendConfirm(confirming.id)} />
    </WorkSheet>;
  }
  return <WorkSheet visible={visible} title={`출퇴근 정정 요청 ${rows.length}건`} onClose={onClose}>
    {!!rows.length && <Text style={s.hint}>승인하면 요청한 시각으로 기록이 바뀌어요.</Text>}
    {!rows.length && <Text style={s.hint}>확인할 정정 요청이 없어요</Text>}
    {!!outcome.outcome && !rows.some(row => row.id === outcome.id) && <Text accessibilityLiveRegion="polite" style={s.result}>{outcomeText(outcome.outcome, isOwner)}</Text>}
    {rows.map((row, index) => {
      const isRejecting = rejecting === row.id;
      const ownManager = isOwner && !!managerEmployeeId && row.employee_id === managerEmployeeId;
      const message = outcome.id === row.id ? outcomeText(outcome.outcome, isOwner) : undefined;
      // 처리했거나 결과를 모르는 요청은 목록을 새로 받을 때까지(시트를 다시 열 때까지) 다시 누르지 못하게 한다.
      const locked = busy || (outcome.id === row.id && ['approved', 'rejected', 'unknown'].includes(outcome.outcome));
      return <View key={row.id} style={[s.item, index > 0 && s.itemBorder]}>
        <View style={s.itemHead}>
          <Text style={s.name}>{row.employee?.name ?? '이름 없는 직원'}</Text>
          <Text style={s.when}>{relativeDay(row.created_at, today)}</Text>
        </View>
        <RequestLine row={row} />
        <Text style={s.reason}>“{row.reason}”{ownManager ? ' · 점장 본인 요청이라 사장님만 확인해요' : ''}</Text>
        {isRejecting ? <>
          <Text style={s.label}>반려 사유</Text>
          <TextInput accessibilityLabel="반려 사유" value={note} onChangeText={setNote} multiline maxLength={REJECT_NOTE_MAX} editable={!locked}
            placeholder="예: 근무표와 달라요. 직접 말씀해 주세요" placeholderTextColor={Colors.gray400} style={s.input} />
          <View style={s.buttons}>
            <Pressable accessibilityRole="button" onPress={() => { setRejecting(null); setNote(''); }} style={[s.button, s.secondary]}><Text style={s.secondaryText}>그만두기</Text></Pressable>
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: locked || !note.trim() }} disabled={locked || !note.trim()}
              onPress={() => { onReview(row.id, false, note); }} style={[s.button, note.trim() ? s.primary : s.disabled]}>
              <Text style={note.trim() ? s.primaryText : s.disabledText}>반려하기</Text>
            </Pressable>
          </View>
        </> : <View style={s.buttons}>
          <Pressable accessibilityRole="button" disabled={locked} onPress={() => { setRejecting(row.id); setNote(''); }} style={[s.button, s.secondary]}><Text style={s.secondaryText}>반려</Text></Pressable>
          <Pressable accessibilityRole="button" disabled={locked} onPress={() => onReview(row.id, true, '')} style={[s.button, s.primary]}><Text style={s.primaryText}>승인</Text></Pressable>
        </View>}
        {!!message && <Text accessibilityLiveRegion="polite" style={s.result}>{message}</Text>}
      </View>;
    })}
    {waiting && <PayReductionWaiting {...waiting} />}
  </WorkSheet>;
}

const s = StyleSheet.create({
  hint: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500, marginBottom: 8 },
  item: { paddingVertical: 16, gap: 6 },
  itemBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  itemHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  name: { fontFamily: Fonts.wantedBold, fontSize: Type.lg, color: Colors.black },
  when: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  line: { fontFamily: Fonts.wantedRegular, fontSize: Type.md, lineHeight: 22, color: Colors.black },
  struck: { color: Colors.gray400, textDecorationLine: 'line-through' },
  strong: { fontWeight: '700', color: Colors.black },
  reason: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 19, color: Colors.gray500 },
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
  result: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.action, marginTop: 4 },
});
