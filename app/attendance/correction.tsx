/**
 * S50 출퇴근 정정 요청(시안 ATT v1). 평소에는 내 근무 하루 시트 안에서 고치고, 이 화면은 바깥에서 들어올 때 쓴다:
 * - 퇴근 누락 알림: punchId로 그 기록을 바로 고친다.
 * - 예전 링크(addAt·addKind): 빠진 기록 추가.
 * - 내 출퇴근 QR의 '정정 요청하기'(값 없음): 오늘 출근·퇴근 줄에서 고른다. 다른 날은 내 근무 달력에서 고친다.
 */
import { useEffect, useMemo, useState } from 'react';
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
import { kstDate, kstDateOf, kstTime, longDateText } from '../../lib/work/dates';

type TodayPunch = { id: string; punched_at: string; work_date?: string } | undefined;

function todayTarget(kind: PunchKind, start: TodayPunch, end: TodayPunch, today: string): CorrectionTarget {
  const punch = kind === 'clock_in' ? start : end;
  const partner = kind === 'clock_in' ? end : start;
  // 퇴근은 짝 출근의 근무일(익일 퇴근도 전날 근무)을 따른다.
  const anchor = kind === 'clock_out' && start ? start : punch;
  const workDate = anchor ? anchor.work_date ?? kstDateOf(anchor.punched_at) : today;
  return { workDate, kind, punch: punch ? { id: punch.id, punched_at: punch.punched_at } : null, partnerAt: partner?.punched_at ?? null };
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
  const nowMs = Date.now();
  const todayDate = kstDate(nowMs);

  const target: CorrectionTarget | null = useMemo(() => {
    if (punchId) {
      const row = reminder.row;
      return row ? { workDate: row.work_date, kind: row.kind, punch: { id: row.id, punched_at: row.punched_at }, partnerAt: null } : null;
    }
    if (addAt) return { workDate: kstDateOf(addAt), kind: addKind, punch: null, defaultAt: addAt };
    return picked ? todayTarget(picked, today.start, today.end, todayDate) : null;
  }, [punchId, reminder.row, addAt, addKind, picked, today.start, today.end, todayDate]);
  const targetKey = target ? `${target.workDate}:${target.kind}:${target.punch?.id ?? 'add'}` : '';
  // 대상이 바뀔 때만 처음 값으로 되돌린다(같은 대상이면 고른 값을 지킨다).
  useEffect(() => { setDraft(target ? initialDraft(target) : null); }, [targetKey]);

  const outcome = requests.outcome as CorrectionOutcome;
  const saved = outcome === 'saved';
  useConfirmLeave(!!draft?.reason.trim() && !saved || outcome === 'saving', { blockLeave: outcome === 'saving' });
  const previewing = devPreviewMode !== 'self';
  const picking = !punchId && !addAt;
  const title = saved ? '정정 요청' : target && draft ? correctionTitle(target, draft.mode) : '출퇴근 기록 고치기';
  function goBack() {
    if (outcome === 'saving') return;
    if (picking && picked && !saved) { setPicked(null); requests.resetOutcome(); return; }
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
    if (picking && !picked) return <TodayPick loading={today.loading} error={!!today.error} start={today.start} end={today.end} today={todayDate}
      onRetry={() => { void today.refetch(); }} onPick={kind => { requests.resetOutcome(); setPicked(kind); }} />;
    if (!target || !draft) return <Loading />;
    return <View style={s.card}>
      <CorrectionForm target={target} draft={draft} onChange={setDraft} nowMs={nowMs} isManager={storeRole === 'manager'} outcome={outcome}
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

function TodayPick({ loading, error, start, end, today, onRetry, onPick }: {
  loading: boolean; error: boolean; start: TodayPunch; end: TodayPunch; today: string; onRetry: () => void; onPick: (kind: PunchKind) => void;
}) {
  if (loading) return <Loading />;
  if (error) return <ErrorMessage message="오늘 출퇴근 기록을 불러오지 못했어요" onRetry={onRetry} />;
  const working = !!start && !end;
  const line = (kind: PunchKind) => {
    const punch = kind === 'clock_in' ? start : end;
    const busy = kind === 'clock_out' && working;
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
    <Text style={s.cardTitle}>오늘 · {longDateText(today)}</Text>
    {line('clock_in')}{line('clock_out')}
    <Text style={s.note}>다른 날 기록은 내 근무 달력에서 날짜를 눌러 고쳐요</Text>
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
  link: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.action },
  note: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 20, color: Colors.gray500, marginTop: 6 },
  doneTitle: { fontFamily: Fonts.wantedBold, fontSize: Type.lg, color: Colors.black },
  button: { minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  buttonGray: { backgroundColor: Colors.gray100 },
  buttonText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16 },
  buttonGrayText: { color: Colors.gray700 },
});
