import { usePreviewWriteGuard } from './usePreviewWriteGuard';
import { useCallback, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import {
  getEmployeeSchedule, getMyLastReviewedScheduleRequest, getMyPendingScheduleRequest, submitScheduleRequest,
} from '../services/schedule';
import { EmployeeSchedule, ScheduleDayInput, ScheduleRequest } from '../../types';
import { UserFacingError } from '../utils/error';

const dayKey = (d: ScheduleDayInput) => `${d.day_of_week}|${d.is_working}|${d.start_time?.slice(0, 5) ?? ''}|${d.end_time?.slice(0, 5) ?? ''}`;
/** 서버 대기 요청이 방금 보낸 요일 값과 같은지(응답 유실 복구 판단용). */
function sameDays(a: readonly ScheduleDayInput[], b: readonly ScheduleDayInput[]): boolean {
  const x = a.map(dayKey).sort(), y = b.map(dayKey).sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

export function useSchedule(employeeId: string | undefined) {
  const { assertCanWrite } = usePreviewWriteGuard();
  const { store } = useAuth();
  const [schedule, setSchedule] = useState<EmployeeSchedule[]>([]);
  const [pendingRequest, setPendingRequest] = useState<ScheduleRequest | null>(null);
  const [lastReviewed, setLastReviewed] = useState<ScheduleRequest | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // 요청을 보낼 때마다 올린다. 그 전에 시작한 조회 응답이 늦게 와서 대기 상태를 지우지 않게 한다.
  const generation = useRef(0);
  // 조회가 겹치면 마지막에 시작한 조회만 반영한다.
  const latestFetch = useRef(0);

  const refetch = useCallback(async () => {
    if (!employeeId) return;
    setLoading(true);
    const started = generation.current;
    const fetchId = ++latestFetch.current;
    try {
      const [sched, pending, reviewed] = await Promise.all([
        getEmployeeSchedule(employeeId),
        getMyPendingScheduleRequest(employeeId),
        // 반려 사유는 보조 안내라 못 받아도 근무표는 보인다(안내만 빠진다).
        getMyLastReviewedScheduleRequest(employeeId).catch(() => null),
      ]);
      if (started !== generation.current || fetchId !== latestFetch.current) return;
      setSchedule(sched);
      setPendingRequest(pending);
      setLastReviewed(reviewed);
    } finally {
      if (fetchId === latestFetch.current) setLoading(false);
    }
  }, [employeeId]);

  const submit = useCallback(async (days: ScheduleDayInput[]) => {
    assertCanWrite();
    if (!store || !employeeId) throw new UserFacingError('매장이나 직원 정보를 확인하지 못했어요. 화면을 다시 열어주세요.');
    setSubmitting(true);
    try {
      const request = await submitScheduleRequest(store.id, employeeId, days);
      generation.current += 1;
      setPendingRequest(request);
    } catch (reason) {
      // 응답만 끊기고 서버엔 저장됐을 수 있다. 같은 내용의 대기 요청이 생겼을 때만 보낸 것으로 본다.
      const pending = await getMyPendingScheduleRequest(employeeId).catch(() => null);
      if (!pending) throw reason;
      generation.current += 1;
      setPendingRequest(pending);
      if (!sameDays(pending.days ?? [], days)) throw new UserFacingError('이미 승인 대기 중인 요청이 있어요. 처리된 뒤 다시 보내주세요.');
    } finally {
      setSubmitting(false);
    }
  }, [store, employeeId]);

  return { schedule, pendingRequest, lastReviewed, loading, submitting, refetch, submit };
}
