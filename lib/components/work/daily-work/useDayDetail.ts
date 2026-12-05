/** 하루 근무 시트(O8)의 근무표·출퇴근 줄. 이미 있는 매장 근무 조회(useStoreWork)를 그날 하루로만 연다. */
import { useMemo } from 'react';
import { useStoreWork } from '../../../hooks/useStoreWork';
import { kstDate } from '../../../work/dates';
import { dayDetailOf } from './dayDetail';
import type { DayDetailState } from './DailyWorkSheet';

export function useDayDetail(date: string | null, employeeId: string, joinedAt: string | null | undefined): DayDetailState {
  const day = date ?? kstDate();
  const { schedules, punches } = useStoreWork(!!date, day, day);
  const detail = useMemo(() => (date && punches.data ? dayDetailOf({
    date, employeeId, joinedAt, today: kstDate(), nowMs: Date.now(), schedules: schedules.data, punches: punches.data,
  }) : null), [date, employeeId, joinedAt, schedules.data, punches.data]);
  return {
    detail,
    loading: !!date && punches.isPending,
    failed: !!date && punches.isError && !punches.data,
    onRetry: () => { void punches.refetch(); void schedules.refetch(); },
  };
}
