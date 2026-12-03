/**
 * 직원·파트타이머 '내 근무'(시안 WORK A안 · 한 장 내려보기): 오늘 칸 → 이번 달 달력 → 급여 요약.
 * 점장도 본인 직원 기록이 있으면 같은 자료(하루 시트·달력)를 쓰지만 화면은 StoreWork가 그린다.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useAuth } from '../../../contexts/AuthContext';
import { useAttendanceToday } from '../../../hooks/useAttendanceToday';
import { useAttendanceCorrections } from '../../../hooks/useAttendanceCorrections';
import { useMyWorkMonth, useNowTick, useTracksAttendance, todayMonth } from '../../../hooks/useMyWork';
import { probationFactor } from '../../../services/payroll';
import { kstDate, shiftMonth } from '../../../work/dates';
import { groupRecords, recordKey } from '../../../work/records';
import { monthGrid, MonthCell, pendingDates, requestWorkDate } from '../../../work/monthCalendar';
import { estimatePartTime, estimateRegular, PayEstimate } from '../../../work/payEstimate';
import type { Employee } from '../../../../types';
import { TodayCard } from './TodayCard';
import { MonthCalendarCard } from './MonthCalendarCard';
import { DaySheet } from './DaySheet';
import type { CorrectionOutcome } from '../../attendance/CorrectionForm';
import { PayCard } from './PayCard';
import { MyLinks } from '../MyLinks';

const MONTHS_BACK = 12;

export function roleLabelFor(employee: Employee, isManager: boolean): string {
  if (isManager) return '점장';
  return employee.employment_type === 'part_time' ? '파트타이머' : '정규직';
}

export function StaffWork({ employee, active, previewing }: { employee: Employee; active: boolean; previewing: boolean }) {
  const { storeRole } = useAuth();
  const nowMs = useNowTick(active);
  const today = kstDate(nowMs);
  const currentMonth = todayMonth(nowMs);
  const [month, setMonth] = useState(currentMonth);
  useEffect(() => { setMonth(currentMonth); }, [currentMonth]);
  const [selected, setSelected] = useState<MonthCell | null>(null);

  const todayRecord = useAttendanceToday(employee.id, active);
  const { punches, schedules, dailyWork, isPartTime } = useMyWorkMonth(employee, month, active);
  const payMonth = useMyWorkMonth(employee, currentMonth, active && month !== currentMonth, false);
  const corrections = useAttendanceCorrections(employee.id, active);
  const tracking = useTracksAttendance(employee.id, active, today);
  const { refetch: refetchCorrections } = corrections;
  useFocusEffect(useCallback(() => { if (active) void refetchCorrections(); }, [active, refetchCorrections]));

  const context = useMemo(() => ({ today, joinedAt: employee.joined_at }), [today, employee.joined_at]);
  const records = useMemo(() => groupRecords(punches.data ?? [], nowMs), [punches.data, nowMs]);
  const dateInput = useMemo(() => ({ employeeId: employee.id, records, schedules: schedules.data, context }), [employee.id, records, schedules.data, context]);
  const pending = useMemo(() => pendingDates(corrections.rows, dateInput), [corrections.rows, dateInput]);
  const requestDate = useCallback((request: Parameters<typeof requestWorkDate>[0]) => requestWorkDate(request, dateInput), [dateInput]);
  const grid = useMemo(() => monthGrid({ month, employeeId: employee.id, records, schedules: schedules.data, context, pending, tracksAttendance: tracking.tracks }),
    [month, employee.id, records, schedules.data, context, pending, tracking.tracks]);

  // 급여 요약은 늘 이번 달 기준이다(달력을 넘겨도 바뀌지 않는다).
  const payDaily = month === currentMonth ? dailyWork : payMonth.dailyWork;
  const paySchedules = schedules;
  const regularEstimate = useMemo(() => isPartTime ? null : estimateRegular({
    month: currentMonth, today, joinedAt: employee.joined_at, wageSince: employee.wage_effective_date,
    monthlyGross: Math.floor(Number(employee.base_salary) * probationFactor(employee, currentMonth)),
  }), [isPartTime, currentMonth, today, employee]);
  const payUnavailable: 'error' | 'no_wage' | 'changed' | null = isPartTime && (payDaily.isError || paySchedules.isError) ? 'error'
    : employee.wage_history_missing ? 'no_wage' : !isPartTime && !regularEstimate ? 'changed' : null;
  const payLoading = !payUnavailable && isPartTime && (paySchedules.isPending || payDaily.isPending);
  const estimate: PayEstimate | null = useMemo(() => {
    if (payUnavailable || payLoading) return null;
    if (isPartTime) {
      return estimatePartTime({ month: currentMonth, dailyRows: payDaily.data ?? [], schedules: paySchedules.data, context, hourlyWage: employee.hourly_wage });
    }
    return regularEstimate;
  }, [payUnavailable, payLoading, isPartTime, currentMonth, payDaily.data, paySchedules.data, context, employee, regularEstimate]);

  const selectedRecord = selected ? records.get(recordKey(employee.id, selected.date)) ?? null : null;
  const selectedDaily = selected ? (dailyWork.data ?? []).find(row => row.work_date === selected.date) ?? null : null;
  const isManager = storeRole === 'manager';
  const earliest = shiftMonth(currentMonth, -MONTHS_BACK);
  return <View style={{ gap: 14 }}>
    <TodayCard today={today} roleLabel={roleLabelFor(employee, isManager)} loading={todayRecord.loading || todayRecord.scheduleLoading} error={!!todayRecord.error}
      start={todayRecord.start} end={todayRecord.end} schedule={todayRecord.schedule} scheduleError={todayRecord.scheduleError}
      onRetry={() => { void todayRecord.refetch(); }} />
    <MonthCalendarCard month={month} grid={grid} loading={punches.isPending || schedules.isPending || tracking.loading} error={punches.isError || schedules.isError}
      canPrev={month > earliest} canNext={month < shiftMonth(currentMonth, 1)}
      onPrev={() => setMonth(value => shiftMonth(value, -1))} onNext={() => setMonth(value => shiftMonth(value, 1))}
      onRetry={() => { void punches.refetch(); void schedules.refetch(); }}
      onSelect={cell => { if (cell.date <= today || cell.planned) setSelected(cell); }} />
    <PayCard employee={employee} month={currentMonth} estimate={estimate} loading={payLoading} unavailable={payUnavailable}
      onRetry={() => { void payDaily.refetch(); void paySchedules.refetch(); }} />
    <MyLinks />
    <DaySheet cell={selected} record={selectedRecord} today={today} nowMs={nowMs} isPartTime={isPartTime}
      dailyWork={selectedDaily} dailyWorkError={dailyWork.isError} corrections={corrections.rows} requestDate={requestDate}
      correctionsState={corrections.error ? 'error' : corrections.loading ? 'loading' : 'ready'} onRetryCorrections={() => { void refetchCorrections(); }} isManager={isManager}
      previewing={previewing} cancelBusy={['saving', 'unknown'].includes(corrections.outcome)}
      onCancel={id => { void corrections.cancel(id); }} onClose={() => setSelected(null)}
      correctionOutcome={corrections.outcome as CorrectionOutcome} onResetCorrection={corrections.resetOutcome}
      onSubmitCorrection={args => { void corrections.submit(args); }} onShowRequests={() => router.push('/attendance/corrections')} />
  </View>;
}
