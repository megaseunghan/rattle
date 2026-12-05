/* design-system: S22 급여 마감 1단계(시안 O1) '퇴근 시각 넣기'·'일한 날이라면 기록 넣기'가 여는 관리자 출퇴근 기록 시트.
 * 시트는 work/manual-attendance가 만든다. 여기서는 연 줄을 기억하고, 저장 뒤 빠진 것을 새로 받고 명세를 다시 넣게 넘긴다. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Employee } from '../../../types';
import { ManualAttendanceSheet } from '../work/manual-attendance/ManualAttendanceSheet';

/** 퇴근만 없는 날(clock_out) 또는 그날 기록이 아예 없는 날(day). 시각은 'HH:MM', 출근은 ISO. */
export interface RecordTarget {
  employee: Employee;
  workDate: string;
  mode: 'clock_out' | 'day';
  clockInAt?: string | null;
  scheduleStart?: string | null;
  scheduleEnd?: string | null;
}

/**
 * 시트 닫기는 onClose만 한다. onSaved는 바로 반영(닫은 뒤)·확인 요청 보냄(시트가 '보냈어요'를 보이는 중)·일부 저장 뒤 닫기에서
 * 불리므로 시트를 닫지 않고, 연 줄의 직원만 넘긴다.
 */
export function useRecordFill({ scope, onSaved }: { scope: string; onSaved: (employee: Employee) => void }) {
  const [target, setTarget] = useState<RecordTarget | null>(null);
  const opened = useRef<Employee | null>(null);
  useEffect(() => { setTarget(null); opened.current = null; }, [scope]);
  const open = useCallback((next: RecordTarget) => { opened.current = next.employee; setTarget(next); }, []);
  const close = useCallback(() => setTarget(null), []);
  const saved = useCallback(() => { if (opened.current) onSaved(opened.current); }, [onSaved]);
  return { open, sheet: { target, onClose: close, onSaved: saved } };
}

interface RecordFillSheetProps { target: RecordTarget | null; onClose: () => void; onSaved: () => void }

export function RecordFillSheet({ target, onClose, onSaved }: RecordFillSheetProps) {
  if (!target) return null;
  const { employee } = target;
  return (
    <ManualAttendanceSheet key={`${employee.id}:${target.workDate}:${target.mode}`} visible employee={{ id: employee.id, name: employee.name }}
      workDate={target.workDate} mode={target.mode} clockInAt={target.clockInAt ?? null}
      scheduleStart={target.scheduleStart ?? null} scheduleEnd={target.scheduleEnd ?? null} onClose={onClose} onSaved={onSaved} />
  );
}
