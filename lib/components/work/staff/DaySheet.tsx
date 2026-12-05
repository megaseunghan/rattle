/**
 * 직원 하루 시트(시안 WORK A안): 맨 위 '근무표' 줄 → 출근·퇴근 줄(수정 요청/추가 요청/요청 취소) →
 * 파트타이머는 그날 '급여 · 세전 예상'. 앞으로 올 날은 근무표만.
 * '수정 요청'·'추가 요청'을 누르면 같은 시트가 고치기로 바뀐다(시안 ATT v1 S50). 뒤로(‹)를 누르면 하루 시트로 돌아오고 고른 값은 남는다.
 * 아직 시작 전인 근무일은 [대타 구하기] → 같은 시트 안 확인(결원·대타 시안 E1·E2, CoverDay.tsx).
 */
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Radius, Type } from '../../../../constants/designTokens';
import { NumericText } from '../../ui/NumericText';
import { WorkSheet } from '../WorkSheet';
import { CorrectionForm, type CorrectionOutcome } from '../../attendance/CorrectionForm';
import { correctionTitle, initialDraft, type CorrectionArgs, type CorrectionDraft, type CorrectionTarget } from '../../../work/correctionDraft';
import { addDays, kstDateOf, kstTime, longDateText } from '../../../work/dates';
import { MonthCell } from '../../../work/monthCalendar';
import { DayRecord } from '../../../work/records';
import { COVER_OFF_TEXT, plannedText } from '../../../work/schedule';
import { CoverConfirmBody, CoverDayRow, coverConfirmTitle, useCoverDayFlow, type DayCoverProps } from './CoverDay';
import { durationText, won } from '../../../work/payEstimate';
import type { AttendanceCorrectionWithHistory, DailyWorkRecord } from '../../../../types';

type Kind = 'clock_in' | 'clock_out';
export interface DaySheetProps {
  cell: MonthCell | null;
  record: DayRecord | null;
  today: string;
  nowMs: number;
  isPartTime: boolean;
  dailyWork: DailyWorkRecord | null;
  dailyWorkError: boolean;
  corrections: readonly AttendanceCorrectionWithHistory[];
  /** 정정 요청 목록 상태. 불러오는 중·실패면 이미 낸 요청을 모르므로 새 요청을 막는다 */
  correctionsState: 'ready' | 'loading' | 'error';
  onRetryCorrections: () => void;
  /** 정정 요청이 걸린 근무일(익일 퇴근 추가는 전날) */
  requestDate: (request: AttendanceCorrectionWithHistory) => string | null;
  isManager: boolean;
  previewing: boolean;
  cancelBusy: boolean;
  onCancel: (requestId: string) => void;
  onClose: () => void;
  /** 고치기 시트에서 정정 요청 보내기 */
  onSubmitCorrection: (args: CorrectionArgs) => void;
  /** 정정 요청 보내기 결과(useAttendanceCorrections.outcome) */
  correctionOutcome: CorrectionOutcome;
  /** 새 고치기를 열 때 지난 보내기 결과를 지운다 */
  onResetCorrection: () => void;
  /** 결과를 모를 때 요청 기록 화면으로 */
  onShowRequests: () => void;
  /** 대타 구하기(E1·E2). 없으면 대타 줄을 그리지 않는다 */
  cover?: DayCoverProps;
}

/** 빠진 기록의 기본 시각: 근무표 시작·끝(익일이면 다음 날), 없으면 09:00/18:00. 지금보다 늦으면 지금 */
function defaultAddAt(cell: MonthCell, kind: Kind, nowMs: number): string {
  const planned = cell.planned;
  const time = kind === 'clock_in' ? planned?.start ?? '09:00' : planned?.end ?? '18:00';
  const date = kind === 'clock_out' && planned?.overnight ? addDays(cell.date, 1) : cell.date;
  const at = Date.parse(`${date}T${time}:00+09:00`);
  return new Date(Math.min(at, nowMs)).toISOString();
}

function pendingFor(corrections: readonly AttendanceCorrectionWithHistory[], date: string, kind: Kind, punchId: string | undefined, dateOf: DaySheetProps['requestDate']) {
  return corrections.find(row => row.status === 'pending' && (punchId ? row.target_punch_id === punchId
    : row.action === 'add' && row.kind === kind && dateOf(row) === date));
}

/** 하루 시트의 출근·퇴근 한 줄을 고치기 대상으로 */
export function correctionTargetFor(cell: MonthCell, record: DayRecord | null, kind: Kind, nowMs: number): CorrectionTarget {
  const punch = kind === 'clock_in' ? record?.clockIn : record?.clockOut;
  const partner = kind === 'clock_in' ? record?.clockOut : record?.clockIn;
  return {
    workDate: cell.date, kind, punch: punch ? { id: punch.id, punched_at: punch.punched_at } : null,
    partnerAt: partner?.punched_at ?? null, defaultAt: punch ? null : defaultAddAt(cell, kind, nowMs),
  };
}

interface Editing { key: string; target: CorrectionTarget; draft: CorrectionDraft }

export function DaySheet(props: DaySheetProps) {
  const { cell, record, today, nowMs, correctionOutcome } = props;
  const [confirming, setConfirming] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [open, setOpen] = useState(false);
  /** 뒤로 가도 고른 값이 남도록 마지막 고치기를 기억한다(보낸 뒤에는 지운다) */
  const kept = useRef<Editing | null>(null);
  const [sent, setSent] = useState(false);
  /** 이 고치기에서 보낸 요청의 저장만 '보냈어요'로 닫는다(취소·다른 요청의 결과와 섞지 않는다) */
  const sentHere = useRef(false);
  useEffect(() => { setConfirming(null); setOpen(false); setSent(false); kept.current = null; }, [cell?.date]);
  /** 고치는 줄에 확인을 기다리는 요청이 생겼는지(늦게 확인된 요청 포함). 있으면 이 줄로는 다시 보내지 않는다 */
  const editingPending = open && editing
    ? pendingFor(props.corrections, editing.target.workDate, editing.target.kind, editing.target.punch?.id, props.requestDate)
    : undefined;
  useEffect(() => {
    if (!open || correctionOutcome === 'saving') return;
    if (editingPending || correctionOutcome === 'saved' && sentHere.current) {
      // 이 줄의 요청이 들어갔다(방금 보냈거나 결과를 몰랐던 요청이 늦게 확인됨): 하루 시트로 돌아가 '확인 대기'로 보인다.
      setSent(sentHere.current || correctionOutcome === 'saved');
      sentHere.current = false; setOpen(false); kept.current = null;
      return;
    }
    // 다른 줄의 요청이 뒤늦게 저장으로 확인된 경우: 이 고치기는 열어 두고 결과만 지워 보낼 수 있게 한다.
    if (correctionOutcome === 'saved') props.onResetCorrection();
  }, [open, correctionOutcome, editingPending]);
  const coverFlow = useCoverDayFlow(cell, props.cover);
  const title = cell ? longDateText(cell.date) : '';
  const future = !!cell && cell.date > today;
  function edit(kind: Kind) {
    // 요청 취소를 보내는 중에는 열지 않는다.
    if (!cell || correctionOutcome === 'saving') return;
    const target = correctionTargetFor(cell, record, kind, nowMs);
    if (pendingFor(props.corrections, target.workDate, kind, target.punch?.id, props.requestDate)) return;
    const key = `${cell.date}:${kind}:${target.punch?.id ?? 'add'}`;
    const previous = kept.current?.key === key ? kept.current : null;
    const next = previous ?? { key, target, draft: initialDraft(target) };
    kept.current = next;
    props.onResetCorrection();
    sentHere.current = false;
    setSent(false); setConfirming(null); setEditing(next); setOpen(true);
  }
  function back() {
    if (correctionOutcome === 'saving') return;
    setOpen(false);
  }
  function close() {
    if (open && correctionOutcome === 'saving') return;
    if (coverFlow.confirming && props.cover?.saving) return;
    setOpen(false); coverFlow.back(); props.onClose();
  }
  function line(kind: Kind) {
    if (!cell) return null;
    const punch = kind === 'clock_in' ? record?.clockIn : record?.clockOut;
    const working = kind === 'clock_out' && !!record?.working;
    const pending = pendingFor(props.corrections, cell.date, kind, punch?.id ?? undefined, props.requestDate);
    const overnight = kind === 'clock_out' && !!punch && kstDateOf(punch.punched_at) > cell.date;
    const value = punch && !working ? `${overnight ? '익일 ' : ''}${kstTime(punch.punched_at)}` : working ? '근무 중' : '기록 없음';
    const canRequest = !props.previewing && !working && cell.date <= today && props.correctionsState === 'ready';
    return <View style={s.row}>
      <Text style={s.label}>{kind === 'clock_in' ? '출근' : '퇴근'}</Text>
      <NumericText style={[s.value, !punch && s.valueMuted, working && s.working]}>{value}</NumericText>
      {pending ? (confirming === pending.id
        ? <Pressable accessibilityRole="button" disabled={props.cancelBusy} onPress={() => { setConfirming(null); props.onCancel(pending.id); }} style={s.action}><Text style={[s.link, s.danger]}>취소하기</Text></Pressable>
        : <View style={s.pendingWrap}>
          <Text style={s.pending}>확인 대기</Text>
          {!props.previewing && <Pressable accessibilityRole="button" accessibilityLabel={`${kind === 'clock_in' ? '출근' : '퇴근'} 요청 취소`} onPress={() => setConfirming(pending.id)} style={s.action}><Text style={s.link}>요청 취소</Text></Pressable>}
        </View>)
        : canRequest && <Pressable accessibilityRole="button" onPress={() => edit(kind)} style={s.action}>
          <Text style={s.link}>{punch ? '수정 요청' : '추가 요청'}</Text>
        </Pressable>}
    </View>;
  }
  const work = props.dailyWork && props.dailyWork.status !== 'rejected' ? props.dailyWork : null;
  if (open && editing) {
    return <WorkSheet visible={!!cell} title={correctionTitle(editing.target, editing.draft.mode)} onClose={close} onBack={back}>
      <CorrectionForm target={editing.target} draft={editing.draft} nowMs={nowMs} isManager={props.isManager} outcome={correctionOutcome}
        onChange={draft => { const next = { ...editing, draft }; kept.current = next; setEditing(next); }}
        onSubmit={args => { sentHere.current = true; props.onSubmitCorrection(args); }} onShowRequests={() => { setOpen(false); props.onClose(); props.onShowRequests(); }} />
    </WorkSheet>;
  }
  if (cell && coverFlow.confirming) {
    return <WorkSheet visible title={coverConfirmTitle(cell)} onClose={close}>
      <CoverConfirmBody flow={coverFlow} saving={!!props.cover?.saving} />
    </WorkSheet>;
  }
  const coverOff = cell?.cover?.side === 'out';
  return <WorkSheet visible={!!cell} title={title} onClose={close}>
    {cell && <View>
      <View style={s.row}>
        <Text style={s.label}>근무표</Text>
        <NumericText style={[s.value, !cell.planned && s.valueMuted]}>{cell.planned ? plannedText(cell.planned) : coverOff ? COVER_OFF_TEXT : '없음'}</NumericText>
      </View>
      <CoverDayRow cell={cell} record={record} nowMs={nowMs} cover={props.cover} flow={coverFlow} previewing={props.previewing} onClose={close} />
      {!future && <>{line('clock_in')}{line('clock_out')}</>}
      {!future && props.isPartTime && (props.dailyWorkError
        ? <View style={s.row}><Text style={s.label}>급여</Text><Text style={[s.value, s.valueMuted]}>급여를 불러오지 못했어요</Text></View>
        : work && <View style={s.row}>
          <Text style={s.label}>급여</Text>
          <View style={s.payBox}>
            <NumericText style={s.value}>{won(Number(work.gross))}</NumericText>
            <NumericText style={s.sub}>{durationText(Number(work.worked_minutes))} · 세전 예상</NumericText>
          </View>
        </View>)}
      {!future && !props.previewing && props.correctionsState === 'error' && <View style={s.inline}>
        <Text style={s.note}>요청한 기록을 불러오지 못했어요</Text>
        <Pressable accessibilityRole="button" onPress={props.onRetryCorrections} style={s.action}><Text style={s.link}>다시 불러오기</Text></Pressable>
      </View>}
      {!!confirming && <Text style={s.note}>요청을 취소해도 기존 출퇴근 기록은 바뀌지 않아요</Text>}
      {sent && <Text style={s.sent} accessibilityLiveRegion="polite">정정을 요청했어요</Text>}
      {!future && !props.previewing && <Text style={s.note}>{props.isManager ? '사장님이 확인하면 기록이 바뀌어요' : '사장님이나 점장님이 확인하면 기록이 바뀌어요'}</Text>}
    </View>}
  </WorkSheet>;
}

const s = StyleSheet.create({
  inline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.homeBorder },
  label: { width: 52, fontFamily: Fonts.wantedRegular, fontSize: Type.md, color: Colors.gray600 },
  value: { flex: 1, fontSize: Type.lg, fontWeight: '700', color: Colors.black },
  valueMuted: { fontSize: Type.md, fontWeight: '500', color: Colors.gray400 },
  working: { color: Colors.positive },
  payBox: { flex: 1, paddingVertical: 8 },
  sub: { fontSize: Type.sm, color: Colors.gray500, marginTop: 2 },
  action: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' },
  link: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.action },
  danger: { color: Colors.danger },
  pendingWrap: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  pending: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.action, backgroundColor: Colors.tinted, borderRadius: Radius.sm, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  sent: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.action, textAlign: 'center', marginTop: 14 },
  note: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray500, marginTop: 14 },
});
