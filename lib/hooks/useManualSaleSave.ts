import { useCallback, useEffect, useRef, useState } from 'react';
import { saveManualSale } from '../services/manualSales';
import { getErrorMessage } from '../utils/error';
import { usePreviewWriteGuard } from './usePreviewWriteGuard';
import type { ManualSale } from '../../types';

export interface ManualSaleSaveInput {
  storeId: string;
  date: string;
  cardAmount: number;
  cashAmount: number;
  discountAmount: number;
  memo: string | null;
  /** 시트를 열 때 본 저장 값. 있으면 그 값 그대로일 때만 고친다(조건부 update). 없으면 새로 넣는다. */
  expected: ManualSale | null;
}

export type ManualSaleSaveResult =
  | { kind: 'saved'; refreshFailed: boolean }
  | { kind: 'error'; message: string }
  | { kind: 'skipped' };

/**
 * 하루 시트의 매출 저장. 연타는 잠금으로 막고, 충돌·실패는 화면이 안내하도록 문구로 돌려준다(작성 내용은 시트가 유지).
 * DB 접근은 서비스(`saveManualSale`)가 맡는다.
 */
export function useManualSaleSave() {
  const { canWrite, assertCanWrite } = usePreviewWriteGuard();
  const lock = useRef(false);
  const mounted = useRef(true);
  const [saving, setSaving] = useState(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const save = useCallback(async (input: ManualSaleSaveInput): Promise<ManualSaleSaveResult> => {
    if (lock.current) return { kind: 'skipped' };
    try { assertCanWrite(); } catch (error) { return { kind: 'error', message: getErrorMessage(error) }; }
    lock.current = true;
    setSaving(true);
    try {
      const saved = await saveManualSale(input);
      return { kind: 'saved', refreshFailed: !!saved.cacheRefreshFailed };
    } catch (error) {
      return { kind: 'error', message: getErrorMessage(error, '매출을 저장하지 못했어요. 저장됐는지 목록에서 확인해 주세요.') };
    } finally {
      lock.current = false;
      if (mounted.current) setSaving(false);
    }
  }, [assertCanWrite]);

  return { save, saving, canWrite };
}
