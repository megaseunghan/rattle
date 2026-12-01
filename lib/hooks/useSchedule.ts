import { usePreviewWriteGuard } from './usePreviewWriteGuard';
import { useCallback, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import {
  getEmployeeSchedule, getMyLastReviewedScheduleRequest, getMyPendingScheduleRequest, submitScheduleRequest,
} from '../services/schedule';
import { EmployeeSchedule, ScheduleDayInput, ScheduleRequest } from '../../types';

export function useSchedule(employeeId: string | undefined) {
  const { assertCanWrite } = usePreviewWriteGuard();
  const { store } = useAuth();
  const [schedule, setSchedule] = useState<EmployeeSchedule[]>([]);
  const [pendingRequest, setPendingRequest] = useState<ScheduleRequest | null>(null);
  const [lastReviewed, setLastReviewed] = useState<ScheduleRequest | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const refetch = useCallback(async () => {
    if (!employeeId) return;
    setLoading(true);
    try {
      const [sched, pending, reviewed] = await Promise.all([
        getEmployeeSchedule(employeeId),
        getMyPendingScheduleRequest(employeeId),
        // 반려 사유는 보조 안내라 못 받아도 근무표는 보인다(안내만 빠진다).
        getMyLastReviewedScheduleRequest(employeeId).catch(() => null),
      ]);
      setSchedule(sched);
      setPendingRequest(pending);
      setLastReviewed(reviewed);
    } finally {
      setLoading(false);
    }
  }, [employeeId]);

  const submit = useCallback(async (days: ScheduleDayInput[]) => {
    assertCanWrite();
    if (!store || !employeeId) throw new Error('매장이나 직원 정보를 확인하지 못했어요');
    setSubmitting(true);
    try {
      const request = await submitScheduleRequest(store.id, employeeId, days);
      setPendingRequest(request);
    } catch (reason) {
      // 응답만 끊기고 서버엔 저장됐을 수 있다. 대기 중 요청이 생겼으면 보낸 것으로 보고 다시 보내지 않게 한다.
      const pending = await getMyPendingScheduleRequest(employeeId).catch(() => null);
      if (!pending) throw reason;
      setPendingRequest(pending);
    } finally {
      setSubmitting(false);
    }
  }, [store, employeeId]);

  return { schedule, pendingRequest, lastReviewed, loading, submitting, refetch, submit };
}
