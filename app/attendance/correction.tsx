/**
 * S50 출퇴근 정정 요청(시안 ATT v1). 평소에는 내 근무 하루 시트 안에서 고치고, 이 화면은 바깥에서 들어올 때 쓴다:
 * - 알림(punchId): 퇴근 누락 알림은 짝 없는 출근 기록을 가리키므로, 그날 출근·퇴근 줄에서 고른다(빠진 퇴근 추가). 퇴근 기록이면 바로 고친다.
 * - 예전 링크(addAt·addKind): 빠진 기록 추가.
 * - 내 출퇴근 QR의 '정정 요청하기'(값 없음): 오늘 출근·퇴근 줄에서 고른다. 다른 날은 내 근무 달력에서 고친다.
 * 확인을 기다리는 요청이 있는 줄은 '확인 대기'로 보이고 다시 보내지 않는다. 뒤로 갔다 와도 적던 값은 남는다.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing, Type } from '../../constants/designTokens';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useEmployees } from '../../lib/hooks/useEmployees';
import { useAttendanceToday } from '../../lib/hooks/useAttendanceToday';
import { useAttendanceCorrections } from '../../lib/hooks/useAttendanceCorrections';
import { useAttendanceCorrectionTarget } from '../../lib/hooks/useAttendanceCorrectionTarget';
import { useConfirmLeave } from '../../lib/hooks/useConfirmLeave';
import { resolveSelfEmployee } from '../../lib/utils/resolveSelfEmployee';
import { AppBar } from '../../lib/components/ui';
import { NumericText } from '../../lib/components/ui/NumericText';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { CorrectionForm, type CorrectionOutcome } from '../../lib/components/attendance/CorrectionForm';
import { correctionTitle, initialDraft, KIND_LABEL, type CorrectionDraft, type CorrectionTarget, type PunchKind } from '../../lib/work/correctionDraft';
import { addDays, kstDate, kstDateOf, kstTime, longDateText } from '../../lib/work/dates';
import type { AttendanceCorrectionWithHistory } from '../../types';

type DayPunch = { id: string; punched_at: string; work_date?: string } | undefined;
/** 빠진 퇴근 기본값: 출근 뒤 8시간(지금보다 늦으면 지금) */
const DEFAULT_SHIFT_MS = 8 * 60 * 60 * 1000;

/** 그날 출근·퇴근 한 줄을 고치기 대상으로. 빠진 기록의 기본 시각은 지금을 넘지 않는다 */
export function dayTarget(kind: PunchKind, start: DayPunch, end: DayPunch, fallbackDate: string, nowMs: number): CorrectionTarget {
  const punch = kind === 'clock_in' ? start : end;
  const partner = kind === 'clock_in' ? end : start;
  // 퇴근은 짝 출근의 근무일(익일 퇴근도 전날 근무)을 따른다.
  const anchor = kind === 'clock_out' && start ? start : punch;
  const workDate = anchor ? anchor.work_date ?? kstDateOf(anchor.punched_at) : fallbackDate;
  let defaultAt: string | null = null;
  if (!punch) {
    const planned = kind === 'clock_out' && start ? Date.parse(start.punched_at) + DEFAULT_SHIFT_MS
      : Date.parse(`${workDate}T${kind === 'clock_in' ? '09:00' : '18:00'}:00+09:00`);
    defaultAt = new Date(Math.min(planned, nowMs)).toISOString();
  }
  return { workDate, kind, punch: punch ? { id: punch.id, punched_at: punch.punched_at } : null, partnerAt: partner?.punched_at ?? null, defaultAt };
}

/** 그 줄에 확인을 기다리는 요청이 있는지(기록이 있으면 대상 기록, 없으면 같은 날 같은 종류 추가 요청) */
export function pendingForLine(rows: readonly AttendanceCorrectionWithHistory[], date: string, kind: PunchKind, punchId?: string) {
  return rows.find(row => {
    if (row.status !== 'pending') return false;
    if (punchId) return row.target_punch_id === punchId;
    if (row.action !== 'add' || row.kind !== kind || !row.requested_time) return false;
    const requested = kstDateOf(row.requested_time);
    // 다음 날 퇴근 추가는 새벽(정오 전)만 이 근무일로 본다. 다음 날 근무의 퇴근 추가와 섞지 않는다.
    return requested === date || kind === 'clock_out' && requested === addDays(date, 1) && Number(kstTime(row.requested_time).slice(0, 2)) < 12;
  });
}

export default function AttendanceCorrectionScreen() {
  const { user, devPreviewMode, devPreviewEmployeeId, storeRole } = useAuth();
  const params = useLocalSearchParams<{ punchId?: string; addAt?: string; addKind?: string }>();
  const punchId = typeof params.punchId === 'string' && params.punchId ? params.punchId : undefined;
  const addAt = !punchId && typeof params.addAt === 'string' && Number.isFinite(Date.parse(params.addAt)) ? params.addAt : undefined;
  const addKind: PunchKind = params.addKind === 'clock_out' ? 'clock_out' : 'clock_in';
  const employees = useEmployees();
  const employee = resolveSelfEmployee(employees.employees, user?.id, devPreviewEmployeeId);
  const today = useAttendanceToday(employee?.id, !punchId && !addAt);
  const requests = useAttendanceCorrections(employee?.id);
  const reminder = useAttendanceCorrectionTarget(employee?.id, punchId);
  const [picked, setPicked] = useState<PunchKind | null>(null);
  const [draft, setDraft] = useState<CorrectionDraft | null>(null);
  /** 대상별로 적던 값(뒤로 갔다 와도 남는다) */
  const drafts = useRef(new Map<string, CorrectionDraft>());
  const nowMs = Date.now();
  const todayDate = kstDate(nowMs);
  const reminderRow = reminder.row;
  // 짝 없는 출근(퇴근 누락 알림)은 그날 줄에서 고른다. 퇴근 기록은 바로 고친다.
  const reminderDay = !!reminderRow && reminderRow.kind === 'clock_in';
  const picking = !addAt && (!punchId || reminderDay);
  const dayStart: DayPunch = reminderDay ? reminderRow ?? undefined : today.start;
  const dayEnd: DayPunch = reminderDay ? undefined : today.end;
  const dayDate = reminderDay && reminderRow ? reminderRow.work_date : todayDate;

  const target: CorrectionTarget | null = useMemo(() => {
    if (punchId && reminderRow && !reminderDay) {
      return { workDate: reminderRow.work_date, kind: reminderRow.kind, punch: { id: reminderRow.id, punched_at: reminderRow.punched_at }, partnerAt: null };
    }
    if (addAt) return { workDate: kstDateOf(addAt), kind: addKind, punch: null, defaultAt: addAt };
    return picked ? dayTarget(picked, dayStart, dayEnd, dayDate, nowMs) : null;
  // nowMs는 대상이 정해질 때만 쓴다(매 렌더 새로 만들지 않는다).
  }, [punchId, reminderRow, reminderDay, addAt, addKind, picked, dayStart, dayEnd, dayDate]);
  const targetKey = target ? `${target.workDate}:${target.kind}:${target.punch?.id ?? 'add'}` : '';
  // 대상이 바뀔 때만 그 대상의 값으로 바꾼다(처음이면 처음 값).
  useEffect(() => { setDraft(target ? drafts.current.get(targetKey) ?? initialDraft(target) : null); }, [targetKey]);
  function changeDraft(next: CorrectionDraft) { drafts.current.set(targetKey, next); setDraft(next); }

  const outcome = requests.outcome as CorrectionOutcome;
  const saved = outcome === 'saved';
  useConfirmLeave(!!draft?.reason.trim() && !saved || outcome === 'saving', { blockLeave: outcome === 'saving' });
  const previewing = devPreviewMode !== 'self';
  const title = saved ? '정정 요청' : target && draft ? correctionTitle(target, draft.mode) : '출퇴근 기록 고치기';
  function goBack() {
    if (outcome === 'saving') return;
    if (picking && picked && !saved) { setPicked(null); return; }
    router.back();
  }

  function body() {
    if (employees.loading) return <Loading />;
    if (!employee) return <ErrorMessage message="직원 등록 상태를 확인하지 못했어요. 사장님에게 확인해 주세요" />;
    if (previewing) return <View style={s.card}><Text style={s.note}>미리보기에서는 정정 요청을 보낼 수 없어요</Text></View>;
    if (saved) return <View style={s.card}>
      <Text style={s.doneTitle} accessibilityLiveRegion="polite">정정을 요청했어요</Text>
      <Text style={s.note}>{storeRole === 'manager' ? '사장님이 확인하면 기록이 바뀌어요' : '사장님이나 점장님이 확인하면 기록이 바뀌어요'}</Text>
      <Pressable accessibilityRole="button" style={[s.button, s.buttonGray]} onPress={() => router.replace('/attendance/corrections')}>
        <Text style={[s.buttonText, s.buttonGrayText]}>요청 기록 보기</Text>
      </Pressable>
    </View>;
    if (punchId && reminder.loading) return <Loading />;
    if (punchId && (reminder.error || !reminder.row)) return <ErrorMessage message={reminder.error || '기록을 확인하지 못했어요. 내 근무 달력에서 다시 골라 주세요'} />;
    // 확인 대기 요청을 모른 채 고르면 같은 추가 요청을 두 번 보낼 수 있으므로, 요청 목록까지 받아야 고를 수 있다.
    if (picking && !picked) return <DayPick loading={requests.loading || !reminderDay && today.loading}
      error={!!requests.error || !reminderDay && !!today.error}
      start={dayStart} end={dayEnd} date={dayDate} working={!reminderDay && dayDate === todayDate && !!dayStart && !dayEnd}
      isToday={dayDate === todayDate} rows={requests.rows}
      onRetry={() => { void requests.refetch(); if (!reminderDay) void today.refetch(); }} onPick={kind => { requests.resetOutcome(); setPicked(kind); }} />;
    if (!target || !draft) return <Loading />;
    // 예전 추가 링크(addAt)도 확인 대기 요청을 모른 채 보내지 않도록 요청 목록까지 받아야 고칠 수 있다.
    if (requests.loading) return <Loading />;
    if (requests.error) return <ErrorMessage message="요청한 기록을 불러오지 못했어요" onRetry={() => { void requests.refetch(); }} />;
    // 이 기록에 확인을 기다리는 요청이 있으면(결과를 몰랐던 요청이 늦게 확인된 경우 포함) 다시 보내지 않는다.
    if (outcome !== 'saving' && pendingForLine(requests.rows, target.workDate, target.kind, target.punch?.id)) return <View style={s.card}>
      <Text style={s.doneTitle}>확인을 기다리는 요청이 있어요</Text>
      <Text style={s.note}>이 기록은 이미 정정을 요청했어요. 바꾸려면 요청을 취소한 뒤 다시 요청해 주세요</Text>
      <Pressable accessibilityRole="button" style={[s.button, s.buttonGray]} onPress={() => router.replace('/attendance/corrections')}>
        <Text style={[s.buttonText, s.buttonGrayText]}>요청 기록 보기</Text>
      </Pressable>
    </View>;
    return <View style={s.card}>
      <CorrectionForm target={target} draft={draft} onChange={changeDraft} nowMs={nowMs} isManager={storeRole === 'manager'} outcome={outcome}
        onSubmit={args => { void requests.submit(args); }} onShowRequests={() => router.replace('/attendance/corrections')} />
    </View>;
  }

  return <SafeAreaView style={s.root} edges={['top', 'left', 'right']}>
    <AppBar title={title} onBack={goBack} />
    <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>{body()}</ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

function Loading() {
  return <SkeletonGroup label="출퇴근 기록 불러오는 중" style={s.card}>
    <Skeleton width="50%" height={16} /><Skeleton width="100%" height={56} radius={12} /><Skeleton width="100%" height={56} radius={12} />
  </SkeletonGroup>;
}

function DayPick({ loading, error, start, end, date, working, isToday, rows, onRetry, onPick }: {
  loading: boolean; error: boolean; start: DayPunch; end: DayPunch; date: string;
  /** 오늘 출근만 있으면 근무 중이라 퇴근을 고르지 않는다. 퇴근 누락 알림은 같은 날이어도 퇴근을 추가할 수 있다 */
  working: boolean; isToday: boolean;
  rows: readonly AttendanceCorrectionWithHistory[]; onRetry: () => void; onPick: (kind: PunchKind) => void;
}) {
  if (loading) return <Loading />;
  if (error) return <ErrorMessage message="출퇴근 기록을 불러오지 못했어요" onRetry={onRetry} />;
  const line = (kind: PunchKind) => {
    const punch = kind === 'clock_in' ? start : end;
    const busy = kind === 'clock_out' && working;
    const pending = pendingForLine(rows, date, kind, punch?.id);
    if (pending) return <View key={kind} style={s.row}>
      <Text style={s.rowLabel}>{KIND_LABEL[kind]}</Text>
      {punch ? <NumericText style={s.rowValue}>{kstTime(punch.punched_at)}</NumericText> : <Text style={[s.rowValue, s.rowMuted]}>기록 없음</Text>}
      <View style={s.chip}><Text style={s.chipText}>확인 대기</Text></View>
    </View>;
    return <View key={kind} style={s.row}>
      <Text style={s.rowLabel}>{KIND_LABEL[kind]}</Text>
      {punch ? <NumericText style={s.rowValue}>{kstTime(punch.punched_at)}</NumericText>
        : <Text style={[s.rowValue, s.rowMuted, busy && s.rowWorking]}>{busy ? '근무 중' : '기록 없음'}</Text>}
      {!busy && <Pressable accessibilityRole="button" accessibilityLabel={`${KIND_LABEL[kind]} ${punch ? '수정 요청' : '추가 요청'}`} style={s.action} onPress={() => onPick(kind)}>
        <Text style={s.link}>{punch ? '수정 요청' : '추가 요청'}</Text>
      </Pressable>}
    </View>;
  };
  return <View style={s.card}>
    <Text style={s.cardTitle}>{isToday ? `오늘 · ${longDateText(date)}` : longDateText(date)}</Text>
    {line('clock_in')}{line('clock_out')}
    <Text style={s.note}>{isToday ? '다른 날 기록은 내 근무 달력에서 날짜를 눌러 고쳐요' : '확인을 기다리는 요청은 정정 요청 내역에서 취소할 수 있어요'}</Text>
  </View>;
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.homeCanvas },
  flex: { flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 40, gap: 12 },
  card: { backgroundColor: Colors.white, borderRadius: 20, paddingHorizontal: Spacing.screenX, paddingVertical: 18, gap: 8 },
  cardTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.black, marginBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.homeBorder },
  rowLabel: { width: 46, fontFamily: Fonts.wantedRegular, fontSize: Type.md, color: Colors.gray600 },
  rowValue: { flex: 1, fontSize: Type.lg, fontWeight: '600', color: Colors.black },
  rowMuted: { fontFamily: Fonts.wantedMedium, fontSize: Type.md, fontWeight: '500', color: Colors.gray400 },
  rowWorking: { color: Colors.positive },
  action: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' },
  chip: { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, backgroundColor: Colors.bg },
  chipText: { fontFamily: Fonts.wantedSemiBold, fontSize: 12, color: Colors.action },
  link: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.action },
  note: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 20, color: Colors.gray500, marginTop: 6 },
  doneTitle: { fontFamily: Fonts.wantedBold, fontSize: Type.lg, color: Colors.black },
  button: { minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  buttonGray: { backgroundColor: Colors.gray100 },
  buttonText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16 },
  buttonGrayText: { color: Colors.gray700 },
});
