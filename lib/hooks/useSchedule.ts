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
    if (!store || !employeeId) return;
    setSubmitting(true);
    try {
      const request = await submitScheduleRequest(store.id, employeeId, days);
      setPendingRequest(request);
    } finally {
      setSubmitting(false);
    }
  }, [store, employeeId]);

  return { schedule, pendingRequest, lastReviewed, loading, submitting, refetch, submit };
}
