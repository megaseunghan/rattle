/**
 * 직원 하루 시트(시안 WORK A안): 맨 위 '근무표' 줄 → 출근·퇴근 줄(수정 요청/추가 요청/요청 취소) →
 * 파트타이머는 그날 '급여 · 세전 예상'. 앞으로 올 날은 근무표만.
 * 요청은 기존 정정 요청 화면에서 보낸다(바꾸기는 punchId, 빠진 기록은 addAt).
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Radius, Type } from '../../../../constants/designTokens';
import { NumericText } from '../../ui/NumericText';
import { WorkSheet } from '../WorkSheet';
import { addDays, kstDateOf, kstTime, longDateText } from '../../../work/dates';
import { MonthCell } from '../../../work/monthCalendar';
import { DayRecord } from '../../../work/records';
import { plannedText } from '../../../work/schedule';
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

export function DaySheet(props: DaySheetProps) {
  const { cell, record, today, nowMs } = props;
  const [confirming, setConfirming] = useState<string | null>(null);
  useEffect(() => { setConfirming(null); }, [cell?.date]);
  const title = cell ? longDateText(cell.date) : '';
  const future = !!cell && cell.date > today;
  function open(kind: Kind) {
    if (!cell) return;
    const punch = kind === 'clock_in' ? record?.clockIn : record?.clockOut;
    props.onClose();
    if (punch) router.push({ pathname: '/attendance/correction', params: { punchId: punch.id } });
    else router.push({ pathname: '/attendance/correction', params: { addAt: defaultAddAt(cell, kind, nowMs), addKind: kind } });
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
        : canRequest && <Pressable accessibilityRole="button" onPress={() => open(kind)} style={s.action}>
          <Text style={s.link}>{punch ? '수정 요청' : '추가 요청'}</Text>
        </Pressable>}
    </View>;
  }
  const work = props.dailyWork && props.dailyWork.status !== 'rejected' ? props.dailyWork : null;
  return <WorkSheet visible={!!cell} title={title} onClose={props.onClose}>
    {cell && <View>
      <View style={s.row}>
        <Text style={s.label}>근무표</Text>
        <NumericText style={[s.value, !cell.planned && s.valueMuted]}>{cell.planned ? plannedText(cell.planned) : '없음'}</NumericText>
      </View>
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
  note: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray500, marginTop: 14 },
});
