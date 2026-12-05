/**
 * 결원·대타·주휴 저장 훅의 공통 부분(docs/intent/결원-대타-주휴-인건비.md).
 * - 개발 미리보기(다른 역할로 보기)에서는 저장하지 않는다.
 * - 저장이 끝나면 이 매장의 관련 캐시를 cancel → invalidate 한다(invalidateCachedStore).
 * - 저장은 됐는데 새로고침만 실패하면 refreshRequired=true로 돌려준다(다시 저장하게 하지 않는다).
 * - 저장 결과를 모르면(응답 유실) 캐시를 새로 받게 한 뒤 그대로 던진다. 화면은 '새로고침해서 확인해 주세요'를 보여 준다.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { usePreviewWriteGuard } from './usePreviewWriteGuard';
import { useQueryScope } from '../query';
import { invalidateCachedStore } from '../services/cacheInvalidation';
import { isOutcomeUnknown } from '../services/absenceRpc';
import type { AbsenceSaveResult } from '../types/payrollAbsence';
import { getErrorMessage, UserFacingError } from '../utils/error';

/** 저장 뒤 캐시를 새로 받게 한다. 실패하면 false(던지지 않는다). */
export async function refreshAbsenceCache(storeId: string, domains: readonly string[]): Promise<boolean> {
  try {
    await invalidateCachedStore(storeId, [...domains]);
    return true;
  } catch {
    return false;
  }
}

/** 이 매장·신원·권한 범위에서 쓰는 조회 공통값. */
export function useAbsenceScope() {
  const { store, user } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id ?? '';
  return { scope, storeId, ready: !!storeId && !!user?.id };
}

export interface AbsenceSaver {
  /** 저장 중이면 true. 같은 버튼을 두 번 누르지 않게 화면이 막는다. */
  saving: boolean;
  /** write를 실행하고 domains를 무효화한다. */
  run: <T>(write: () => Promise<T>, domains: readonly string[]) => Promise<AbsenceSaveResult<T>>;
}

export function useAbsenceSave(): AbsenceSaver {
  const { storeId } = useAbsenceScope();
  const { assertCanWrite } = usePreviewWriteGuard();
  const [saving, setSaving] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const run = useCallback(async <T,>(write: () => Promise<T>, domains: readonly string[]): Promise<AbsenceSaveResult<T>> => {
    assertCanWrite();
    // 매장이 정해지지 않았으면 모든 매장 캐시를 건드리지 않게 저장 전에 멈춘다.
    if (!storeId) throw new UserFacingError(getErrorMessage(null));
    setSaving(true);
    try {
      const data = await write();
      const refreshed = await refreshAbsenceCache(storeId, domains);
      return { data, refreshRequired: !refreshed };
    } catch (error) {
      if (isOutcomeUnknown(error)) await refreshAbsenceCache(storeId, domains);
      throw error;
    } finally {
      if (mounted.current) setSaving(false);
    }
  }, [assertCanWrite, storeId]);

  return { saving, run };
}
