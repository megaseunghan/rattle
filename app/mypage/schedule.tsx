/* design-system: DESIGN.md · S18 내 근무 요일 (시안 WP-v1, 확정 2026-12-03 · docs/intent/근무-급여-세부-화면.md) */
import { remainingScheduledDays } from '../../lib/utils/remainingSchedule';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing, Type } from '../../constants/designTokens';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useEmployees } from '../../lib/hooks/useEmployees';
import { useSchedule } from '../../lib/hooks/useSchedule';
import { useConfirmLeave } from '../../lib/hooks/useConfirmLeave';
import { AppBar, Button } from '../../lib/components/ui';
import { NumericText } from '../../lib/components/ui/NumericText';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { InfoNote } from '../../lib/components/payroll/payrollUi';
import { DayList, PendingCard } from '../../lib/components/work/my-schedule/MyScheduleParts';
import { getErrorMessage } from '../../lib/utils/error';
import { resolveSelfEmployee } from '../../lib/utils/resolveSelfEmployee';
import { isInvalidShift, sameShift, toWeek, WEEK_ORDER, weekTotalText, type Week } from '../../lib/work/scheduleEdit';
import type { ScheduleDayInput } from '../../types';

/** 한 주를 요청 입력(7요일)으로. 쉬는 날·정하지 않은 요일은 근무 안 함으로 보낸다(지금까지와 같은 요청 모양). */
function toRequestDays(week: Week): ScheduleDayInput[] {
  return [0, 1, 2, 3, 4, 5, 6].map(day => {
    const shift = week[day];
    return { day_of_week: day, is_working: !!shift, start_time: shift ? `${shift.start}:00` : null, end_time: shift ? `${shift.end}:00` : null };
  });
}

export default function ScheduleSettingsScreen() {
  const { day: routeDay } = useLocalSearchParams<{ day?: string | string[] }>();
  const requestedDay = typeof routeDay === 'string' && /^[0-6]$/.test(routeDay) ? Number(routeDay) : null;
  const { user, store, realRole, devPreviewMode, devPreviewEmployeeId, canManageStore } = useAuth();
  const { employees, loading, error, refetch } = useEmployees();
  const employee = resolveSelfEmployee(employees, user?.id, devPreviewEmployeeId);
  useEffect(() => { void refetch().catch(() => {}); }, [refetch]);
  const previewing = realRole === 'admin' && devPreviewMode !== 'self';
  const scope = `${user?.id ?? ''}:${store?.id ?? ''}:${employee?.id ?? ''}:${devPreviewMode}:${devPreviewEmployeeId ?? ''}:${requestedDay ?? ''}`;
  return <SafeAreaView style={styles.container}>
    {!employee ? <>
      <AppBar title="내 근무 요일" onBack={() => router.back()} />
      {loading ? <View style={styles.scroll}><ScheduleSkeleton label="직원 정보 불러오는 중" withIntro /></View>
        : <View style={styles.empty}><Text style={styles.note}>{error ?? '연결된 직원 정보가 없어요'}</Text></View>}
    </> : <ScheduleContent key={scope} employeeId={employee.id} employeeName={employee.name}
      previewing={previewing} selfReview={!!canManageStore && !previewing} requestedDay={requestedDay} />}
  </SafeAreaView>;
}

/** 요일별 근무 목록과 같은 높이의 자리 표시. */
function ScheduleSkeleton({ label, withIntro = false }: { label: string; withIntro?: boolean }) {
  return <SkeletonGroup label={label} style={styles.skeleton}>
    {withIntro && <View style={styles.intro}><Skeleton width="70%" height={24} /><Skeleton width="44%" height={12} radius={6} /></View>}
    <View style={styles.skeletonList}>{WEEK_ORDER.map(i => <View key={i} style={styles.skeletonRow}><Skeleton width={28} height={14} /><Skeleton width="46%" height={14} /></View>)}</View>
  </SkeletonGroup>;
}

function ScheduleContent({ employeeId, employeeName, previewing, selfReview, requestedDay }: {
  employeeId: string; employeeName: string; previewing: boolean; selfReview: boolean; requestedDay: number | null;
}) {
  const { schedule, pendingRequest, lastReviewed, loading, submitting, refetch, submit } = useSchedule(employeeId);
  const rejectNote = !pendingRequest && lastReviewed?.status === 'rejected' ? lastReviewed.review_note?.trim() || null : null;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const update = () => setNow(previous => {
      const next = new Date();
      return Math.floor(previous.getTime() / 60000) === Math.floor(next.getTime() / 60000) ? previous : next;
    });
    const timer = setInterval(update, 1000);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') update(); });
    return () => { clearInterval(timer); subscription.remove(); };
  }, []);
  const base = useMemo(() => toWeek(schedule), [schedule]);
  const defined = useMemo(() => new Set(schedule.map(row => row.day_of_week)), [schedule]);
  // 고치기 시작하면 받은 근무표가 바뀌어도 고치던 한 주를 덮어쓰지 않는다(null = 고치지 않음).
  const [draft, setDraft] = useState<Week | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const week = draft ?? base;
  const changed = WEEK_ORDER.some(day => !sameShift(week[day], base[day]));
  const dirty = draft !== null && changed;
  const invalid = WEEK_ORDER.some(day => isInvalidShift(week[day]));
  const remaining = remainingScheduledDays(schedule, now);
  const headline = !ready || loading ? '이번 주 근무를 확인하고 있어요'
    : error ? '근무 요일을 불러오지 못했어요'
    : remaining === null ? '이번 주 근무 요일을 확인해 보세요'
    : remaining > 0 ? `이번 주는 ${remaining}일 더 근무해요`
    : '이번 주 근무를 모두 마쳤어요';
  const openedRequestedDay = useRef(false);
  const alive = useRef(true);
  const saving = useRef(false);
  const busyRef = useRef(false);
  busyRef.current = draft !== null || open !== null;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    let current = true;
    setReady(false);
    void refetch().then(() => { if (current) { setReady(true); setError(null); } })
      .catch(reason => { if (current) { setError(getErrorMessage(reason, '근무 요일을 불러오지 못했어요')); setReady(true); } });
    return () => { current = false; };
  }, [refetch]);
  // 확인 기다리는 요청이 있으면 처리될 때까지 새 요청을 만들지 않는다(같은 요청이 여러 건 쌓이지 않게, #167).
  const waiting = !!pendingRequest;
  useEffect(() => {
    if (!ready || error || requestedDay === null || openedRequestedDay.current) return;
    // 기다리는 중이라 열지 못한 경우도 처리한 것으로 본다(나중에 풀려도 갑자기 열리지 않게).
    openedRequestedDay.current = true;
    if (!waiting) setOpen(requestedDay);
  }, [ready, error, requestedDay, waiting]);
  // 고치는 중에 다른 요청이 확인되면 보낼 수 없으니 고치던 내용을 접고 확정 근무표로 되돌린다.
  useEffect(() => {
    if (!waiting) return;
    setDraft(null); setOpen(null);
  }, [waiting]);
  useConfirmLeave(dirty && !previewing, { message: '고친 근무 요일은 아직 보내지 않았어요.', discardLabel: '고친 내용 버리고 나가기', blockLeave: submitting });
  // 화면에 다시 들어오거나 앱이 앞으로 오면 확인 결과를 다시 받는다(고치는 중·보내는 중이면 건너뛴다).
  const readyRef = useRef(false);
  readyRef.current = ready;
  const quietRefresh = useCallback(() => {
    if (!readyRef.current || busyRef.current || saving.current) return;
    void refetch().catch(() => undefined);
  }, [refetch]);
  const focused = useRef(false);
  useFocusEffect(useCallback(() => {
    if (focused.current) quietRefresh();
    focused.current = true;
  }, [quietRefresh]));
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') quietRefresh(); });
    return () => subscription.remove();
  }, [quietRefresh]);
  async function retry() {
    if (loading) return;
    try { await refetch(); if (alive.current) setError(null); }
    catch (reason) { if (alive.current) setError(getErrorMessage(reason, '근무 요일을 불러오지 못했어요')); }
  }
  function toggle(day: number) {
    if (saving.current || waiting) return;
    setNotice(null);
    setOpen(current => current === day ? null : day);
  }
  function change(next: Week) {
    if (saving.current || waiting) return;
    setNotice(null);
    // 원래대로 되돌렸으면 고치지 않은 상태로 돌아가 새로 받은 근무표를 따른다.
    setDraft(WEEK_ORDER.every(day => sameShift(next[day], base[day])) ? null : next);
  }
  async function send() {
    if (previewing || waiting || loading || saving.current || submitting || !ready || error || !dirty || invalid) return;
    saving.current = true; setNotice(null);
    try {
      await submit(toRequestDays(week));
      // 보낸 요청은 기다리는 중으로 남는다. 고치던 상태를 풀고 지금 확정된 근무표를 다시 보인다(같은 요청을 또 보내지 않게).
      if (alive.current) { setDraft(null); setOpen(null); setNotice({ ok: true, text: selfReview ? '요청했어요. 근무표 편집에서 바로 확인할 수 있어요.' : '요청했어요. 사장님이 확인하면 근무표에 들어가요.' }); }
    } catch (reason) {
      if (alive.current) setNotice({ ok: false, text: `요청하지 못했어요. ${getErrorMessage(reason, '잠시 뒤 다시 보내 주세요.')}` });
    } finally { saving.current = false; }
  }
  const showFooter = ready && !error && !waiting && (dirty || previewing);
  return <>
    <AppBar title="내 근무 요일" onBack={() => router.back()} />
    <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
      <View style={styles.intro}>
        <Text style={styles.title} accessibilityRole="header">{headline}</Text>
        {ready && !error && <Text style={styles.note}>한 주 {changed
          ? <><NumericText style={styles.struck}>{weekTotalText(base)}</NumericText> → <NumericText style={styles.strongBlue}>{weekTotalText(week)}</NumericText></>
          : <NumericText style={styles.strong}>{weekTotalText(week)}</NumericText>}</Text>}
      </View>
      {previewing && <InfoNote>{employeeName}님 화면 미리보기예요. 요청은 본인 계정에서만 보낼 수 있어요.</InfoNote>}
      {!ready ? <ScheduleSkeleton label="근무 요일 불러오는 중" />
        : error ? <View style={styles.empty}><Text style={styles.note}>{error}</Text><Button label="다시 불러오기" variant="secondary" onPress={() => { void retry(); }} /></View>
          : <>
            {pendingRequest && <PendingCard base={base} days={pendingRequest.days ?? []} requestedAt={pendingRequest.requested_at} />}
            {rejectNote && <View testID="schedule-reject-note"><InfoNote>지난 요청은 반영되지 않았어요 · 사장님 메모: {rejectNote}</InfoNote></View>}
            {schedule.length === 0 && !dirty && !waiting && <Text style={styles.note}>아직 정한 근무 요일이 없어요. 요일을 눌러 정해 주세요.</Text>}
            <DayList base={base} draft={week} defined={defined} open={open} locked={waiting || submitting} onToggle={toggle} onChange={change} />
            {notice && <Text accessibilityLiveRegion="polite" style={[styles.notice, !notice.ok && styles.noticeBad]} testID="schedule-notice">{notice.text}</Text>}
          </>}
    </ScrollView>
    {showFooter && <View style={styles.footer}>
      <Button label={previewing ? '미리보기에서는 보낼 수 없어요' : '바꾸기 요청 보내기'} variant="primary" onPress={() => { void send(); }}
        loading={submitting} disabled={previewing || loading || submitting || invalid} />
      <Text style={styles.caption}>{invalid ? '시작과 끝이 같은 요일을 먼저 고쳐 주세요'
        : selfReview ? '보낸 요청은 근무표 편집에서 바로 확인할 수 있어요' : '사장님이 확인하면 근무표에 들어가요'}</Text>
    </View>}
  </>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  scroll: { paddingHorizontal: Spacing.screenX, paddingBottom: 32, gap: 12 },
  intro: { paddingTop: 12, paddingBottom: 6, gap: 6 },
  skeleton: { gap: 18 },
  skeletonList: { gap: 22, paddingTop: 8 },
  skeletonRow: { flexDirection: 'row', gap: 16 },
  title: { fontFamily: Fonts.wantedBold, fontSize: 22, lineHeight: 30, color: Colors.black },
  note: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray500 },
  strong: { fontFamily: Fonts.geistSemiBold, color: Colors.gray700 },
  strongBlue: { fontFamily: Fonts.geistSemiBold, color: Colors.action },
  struck: { fontFamily: Fonts.geistMedium, color: Colors.gray400, textDecorationLine: 'line-through' },
  notice: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, lineHeight: 19, color: Colors.action, paddingHorizontal: 4 },
  noticeBad: { color: Colors.danger },
  empty: { flex: 1, padding: 24, alignItems: 'center', justifyContent: 'center', gap: 12 },
  footer: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, gap: 6, backgroundColor: Colors.homeCanvas },
  caption: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, textAlign: 'center' },
});
