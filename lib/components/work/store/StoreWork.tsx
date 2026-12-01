/**
 * 사장·점장 '내 근무'(시안 WORK E안 · '오늘 | 이번 주' 글자 탭).
 * 점장만 맨 위 한 줄 '내 출퇴근 · 근무표 · 상태' + 작은 출근/퇴근하기(44pt 이상). 사장은 QR 줄 없음.
 * 정정 요청이 있으면 회색 안내 카드 → 정정 요청 시트. 맨 아래 회색 '근무표 편집'(관리 권한만) → 근무표 편집 화면(SCHED).
 */
import { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { CardStyle, Radius, Type } from '../../../../constants/designTokens';
import { AppIcon } from '../../../icons/AppIcon';
import { NumericText } from '../../ui/NumericText';
import { Skeleton, SkeletonGroup } from '../../skeleton';
import { useAuth } from '../../../contexts/AuthContext';
import { useEmployees } from '../../../hooks/useEmployees';
import { useAttendanceToday } from '../../../hooks/useAttendanceToday';
import { useNowTick, useTracksAttendance } from '../../../hooks/useMyWork';
import { useCorrectionReview, useStoreWork } from '../../../hooks/useStoreWork';
import { attendanceTime } from '../../../hooks/attendanceTime';
import { addDays, dotDateText, kstDate, kstMinutes, longDateText, mondayOf, weekDates } from '../../../work/dates';
import { groupRecords } from '../../../work/records';
import { buildBoard, Person, todayCrew } from '../../../work/storeBoard';
import { shiftRangeText } from '../../../utils/overnightShift';
import type { Employee, EmployeeSchedule } from '../../../../types';
import { CorrectionNotice, CorrectionSheet } from './CorrectionSheet';
import { MyLinks } from '../MyLinks';
import { PersonDay, PersonDaySheet, TodayList, WeekBoard } from './StoreBoardViews';

const WEEKS_BACK = 26;
const WEEKS_AHEAD = 4;

function MyClockLine({ employeeId, active }: { employeeId: string; active: boolean }) {
  const today = useAttendanceToday(employeeId, active);
  const working = !!today.start && !today.end;
  const done = !!today.start && !!today.end;
  const planned = today.schedule?.start_time && today.schedule.end_time ? ` · ${shiftRangeText(today.schedule.start_time, today.schedule.end_time, '–')}` : '';
  const status = today.error ? '기록을 불러오지 못했어요' : today.start ? `${attendanceTime(today.start.punched_at)} 출근 · ${working ? '근무 중' : `${today.end ? attendanceTime(today.end.punched_at) : ''} 퇴근`}` : '아직 출근 전이에요';
  return <View style={[s.card, s.clock]} testID="my-work-clock">
    <View style={s.flex}>
      <NumericText style={s.clockLabel} numberOfLines={1}>내 출퇴근{planned}</NumericText>
      {today.loading || today.scheduleLoading ? <SkeletonGroup label="내 출퇴근 불러오는 중"><Skeleton width={140} height={18} /></SkeletonGroup>
        : <NumericText style={s.clockStatus} numberOfLines={1}>{status}</NumericText>}
    </View>
    <Pressable accessibilityRole="button" accessibilityHint="내 출퇴근 QR을 열어요" onPress={() => router.push('/attendance/my-qr')} style={({ pressed }) => [s.clockButton, pressed && s.pressed]}>
      <Text style={s.clockButtonText}>{today.error ? 'QR 열기' : working ? '퇴근하기' : done ? '다시 출근하기' : '출근하기'}</Text>
    </Pressable>
  </View>;
}

function toPeople(employees: readonly Employee[], schedules: readonly EmployeeSchedule[], managerEmployeeId: string | null): Person[] {
  const byEmployee = new Map<string, EmployeeSchedule[]>();
  for (const row of schedules) byEmployee.set(row.employee_id, [...(byEmployee.get(row.employee_id) ?? []), row]);
  return employees.filter(employee => employee.is_active).map(employee => ({
    employeeId: employee.id, name: employee.name, joinedAt: employee.joined_at,
    roleLabel: employee.id === managerEmployeeId ? '점장' : employee.employment_type === 'part_time' ? '파트타이머' : '정규직',
    schedules: byEmployee.get(employee.id) ?? [],
  }));
}

export function StoreWork({ active }: { active: boolean }) {
  const { access, storeRole, canManageStore } = useAuth();
  const isOwner = storeRole === 'owner';
  const nowMs = useNowTick(active);
  const today = kstDate(nowMs);
  const thisMonday = mondayOf(today);
  const [tab, setTab] = useState<'today' | 'week'>('today');
  const [monday, setMonday] = useState(thisMonday);
  const dates = useMemo(() => weekDates(monday), [monday]);
  // 오늘 탭은 어제(익일 근무가 이어지는지)~오늘, 이번 주 탭은 그 주 월~일 기록만 받는다.
  const from = tab === 'week' ? monday : addDays(today, -1);
  const to = tab === 'week' ? addDays(monday, 6) : today;
  const employees = useEmployees(false, active);
  const work = useStoreWork(active, from, to, today);
  const [sheet, setSheet] = useState(false);
  const [personDay, setPersonDay] = useState<PersonDay | null>(null);
  const { refetch: refetchCorrections } = work.corrections;
  const { refetch: refetchPunches } = work.punches;
  const refreshAfterReview = useCallback(() => Promise.all([refetchCorrections(), refetchPunches()]), [refetchCorrections, refetchPunches]);
  const review = useCorrectionReview(refreshAfterReview);
  useFocusEffect(useCallback(() => { if (active) void refetchCorrections(); }, [active, refetchCorrections]));

  const people = useMemo(() => toPeople(employees.employees, work.schedules.data ?? [], access.manager_employee_id), [employees.employees, work.schedules.data, access.manager_employee_id]);
  const records = useMemo(() => groupRecords(work.punches.data ?? [], nowMs), [work.punches.data, nowMs]);
  const tracking = useTracksAttendance(null, active, today);
  const crew = useMemo(() => todayCrew(people, today, kstMinutes(nowMs), records, tracking.tracks), [people, today, nowMs, records, tracking.tracks]);
  const board = useMemo(() => buildBoard(people, dates, today, records, tracking.tracks).filter(row => row.cells.some(cell => cell.state !== 'off')), [people, dates, today, records, tracking.tracks]);
  // 점장 본인 요청은 사장님만 승인한다(서버 ATTENDANCE_OWNER_REQUIRED) — 점장 화면 목록에서 뺀다.
  const pending = useMemo(() => (work.corrections.data ?? []).filter(row => isOwner || row.employee_id !== access.employee_id), [work.corrections.data, isOwner, access.employee_id]);
  const pendingNames = useMemo(() => [...new Set(pending.map(row => row.employee?.name ?? '').filter(Boolean))], [pending]);

  const loading = employees.loading || work.schedules.isPending || work.punches.isPending || work.punches.isPlaceholderData || tracking.loading;
  const failed = !!employees.error || work.schedules.isError || (work.punches.isError && !work.punches.data);
  const retry = () => { void employees.refetch(true); void work.schedules.refetch(); void work.punches.refetch(); };
  const isManagerWithRecord = storeRole === 'manager' && !!access.employee_id;
  return <View style={s.stack}>
    {isManagerWithRecord && <MyClockLine employeeId={access.employee_id!} active={active} />}
    {work.corrections.isError ? <View style={[s.card, s.inline]}>
      <Text style={s.muted}>정정 요청을 불러오지 못했어요</Text>
      <Pressable accessibilityRole="button" onPress={() => { void refetchCorrections(); }} style={s.retry}><Text style={s.link}>다시 불러오기</Text></Pressable>
    </View> : pending.length > 0 && <CorrectionNotice names={pendingNames} count={pending.length} onOpen={() => { review.reset(); setSheet(true); }} />}
    <View style={s.card} testID="my-work-store">
      <View style={s.head}>
        {tab === 'today' ? <Text style={s.title} accessibilityRole="header">{longDateText(today)}</Text> : <View style={s.weekNav}>
          <Pressable accessibilityRole="button" accessibilityLabel="지난주" disabled={monday <= addDays(thisMonday, -7 * WEEKS_BACK)} onPress={() => setMonday(value => addDays(value, -7))} style={s.navButton}>
            <AppIcon name="chevron-back" size={20} color={Colors.black} />
          </Pressable>
          <NumericText style={s.weekText}>{dotDateText(dates[0])}–{dotDateText(dates[6])}</NumericText>
          <Pressable accessibilityRole="button" accessibilityLabel="다음 주" disabled={monday >= addDays(thisMonday, 7 * WEEKS_AHEAD)} onPress={() => setMonday(value => addDays(value, 7))} style={s.navButton}>
            <AppIcon name="chevron-forward" size={20} color={Colors.black} />
          </Pressable>
        </View>}
        <View style={s.tabs} accessibilityRole="tablist">
          {(['today', 'week'] as const).map(key => <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: tab === key }} onPress={() => setTab(key)} style={s.tab}>
            <Text style={[s.tabText, tab === key && s.tabTextOn]}>{key === 'today' ? '오늘' : '이번 주'}</Text>
          </Pressable>)}
        </View>
      </View>
      {failed ? <View style={s.inline}>
        <Text style={s.muted}>근무 현황을 불러오지 못했어요</Text>
        <Pressable accessibilityRole="button" onPress={retry} style={s.retry}><Text style={s.link}>다시 불러오기</Text></Pressable>
      </View> : loading ? <SkeletonGroup label="근무 현황 불러오는 중" style={s.skeleton}>
        {[0, 1, 2, 3].map(index => <View key={index} style={s.skeletonRow}><Skeleton width={40} height={40} radius={20} /><View style={s.flex}><Skeleton width="40%" height={14} /><Skeleton width="70%" height={12} radius={6} /></View></View>)}
      </SkeletonGroup> : tab === 'today'
        ? <TodayList rows={crew} onSelect={row => setPersonDay({ person: row.person, date: row.carry ? addDays(today, -1) : today, planned: row.planned, record: row.record, minutes: row.planned?.minutes ?? null })} />
        : <WeekBoard dates={dates} today={today} rows={board} onSelect={(row, cell) => setPersonDay({ person: row.person, date: cell.date, planned: cell.planned, record: cell.record, minutes: cell.minutes })} />}
      {tab === 'week' && canManageStore && <Pressable accessibilityRole="button" accessibilityHint="직원 근무표를 고치고 스케줄 변경 신청을 확인해요" onPress={() => router.push('/schedule-edit')} style={s.edit}>
        <Text style={s.editText}>근무표 편집</Text>
      </Pressable>}
    </View>
    {!!access.employee_id && <MyLinks />}
    <CorrectionSheet visible={sheet} rows={pending} managerEmployeeId={access.manager_employee_id} isOwner={isOwner}
      outcome={review} onReview={(id, approve, note) => { void review.review(id, approve, note); }} onClose={() => setSheet(false)} />
    <PersonDaySheet value={personDay} today={today} onClose={() => setPersonDay(null)} />
  </View>;
}

const s = StyleSheet.create({
  stack: { gap: 14 },
  flex: { flex: 1, minWidth: 0 },
  card: { ...CardStyle, padding: 18 },
  clock: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  clockLabel: { fontSize: Type.sm, color: Colors.gray500 },
  clockStatus: { fontSize: Type.md, fontWeight: '700', color: Colors.black, marginTop: 3 },
  clockButton: { minHeight: 44, paddingHorizontal: 16, borderRadius: Radius.field, backgroundColor: Colors.action, alignItems: 'center', justifyContent: 'center' },
  clockButtonText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.white },
  pressed: { opacity: 0.85 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10, minHeight: 44 },
  title: { flexShrink: 1, fontFamily: Fonts.wantedBold, fontSize: Type.lg, color: Colors.black },
  weekNav: { flexDirection: 'row', alignItems: 'center', marginLeft: -12 },
  navButton: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  weekText: { fontSize: Type.md, fontWeight: '700', color: Colors.black },
  tabs: { flexDirection: 'row' },
  tab: { minHeight: 44, minWidth: 44, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  tabText: { fontFamily: Fonts.wantedMedium, fontSize: Type.md, color: Colors.gray400 },
  tabTextOn: { fontFamily: Fonts.wantedBold, color: Colors.black },
  inline: { paddingVertical: 12, gap: 2 },
  muted: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500 },
  retry: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  link: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.action },
  skeleton: { gap: 14, paddingVertical: 6 },
  skeletonRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  edit: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  editText: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.gray500 },
});
