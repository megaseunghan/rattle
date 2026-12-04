import { useEffect, useRef } from 'react';
import { logPersonalInfoAccess, type PersonalInfoTargetKind } from '../services/personalInfoAccessLog';

interface ContactViewTarget {
  storeId: string | null | undefined;
  targetKind: Exclude<PersonalInfoTargetKind, 'payroll'>;
  targetId?: string | null;
  targetCount?: number | null;
  /** 연락처가 실제로 화면에 보일 때만 true */
  enabled: boolean;
}

/**
 * 연락처가 보이는 화면을 열면 접근 기록을 한 번 남긴다(같은 대상은 화면이 살아 있는 동안 한 번).
 * 기록 실패는 화면을 막지 않는다(fail open): 연락처는 이미 표 조회로 받았고, 막아도 정보 보호에 보탬이 없어
 * 업무만 멈추기 때문이다. 내보내기(CSV)는 반대로 기록이 없으면 파일을 만들지 않는다(payrollExport.ts).
 */
export function useContactViewLog({ storeId, targetKind, targetId = null, targetCount = null, enabled }: ContactViewTarget): void {
  const logged = useRef<string | null>(null);
  const key = enabled && storeId ? `${storeId}:${targetKind}:${targetId ?? ''}:${targetCount ?? ''}` : null;
  useEffect(() => {
    if (!key || !storeId || logged.current === key) return;
    logged.current = key;
    logPersonalInfoAccess({ storeId, action: 'staff_contact_view', targetKind, targetId, targetCount })
      .catch(() => { logged.current = null; /* fail open: 다음에 화면을 다시 열면 다시 남긴다 */ });
  }, [key, storeId, targetKind, targetId, targetCount]);
}
