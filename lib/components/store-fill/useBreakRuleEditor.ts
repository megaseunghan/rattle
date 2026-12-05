/* design-system: DESIGN.md — 휴게 시간 묶음(O6)의 화면 상태. 조회·저장은 useBreakRules가 하고 여기서는 시트 열기·결과 안내만 맡는다. */
import { useCallback, useMemo, useRef, useState } from 'react';
import type { BreakPayType } from '../../../types';
import { useBreakRules } from '../../hooks/useBreakRules';
import { getErrorMessage } from '../../utils/error';
import { koreanDate } from '../../utils/regularWages';
import { breakRuleInput, currentBreakRule, type BreakDraft } from './breakRuleValues';

/**
 * isManager: 관리자(사장·점장)면 값을 불러온다. canEdit: 사장님만 시트를 열고 저장한다(점장은 보기만).
 * 저장은 됐는데 다시 불러오지 못하면 시트를 닫고 '저장했어요, 다시 불러오기'를 남긴다(다시 저장하게 하지 않는다).
 */
export function useBreakRuleEditor(isManager: boolean, canEdit: boolean, onSaved: (message: string) => void) {
  const breakRules = useBreakRules(isManager);
  const [payType, setPayType] = useState<BreakPayType | null>(null);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const lock = useRef(false);
  const { refetch, setRule, saving } = breakRules;

  const open = useCallback((type: BreakPayType) => {
    if (!canEdit || needsRefresh) return;
    setError(null); setPayType(type); setVisible(true);
  }, [canEdit, needsRefresh]);
  const close = useCallback(() => { if (!lock.current) setVisible(false); }, []);
  const retry = useCallback(async () => {
    const result = await refetch();
    if (!result.error) setNeedsRefresh(false);
  }, [refetch]);

  const save = useCallback(async (draft: BreakDraft) => {
    if (!canEdit || !payType || lock.current) return;
    lock.current = true; setError(null);
    try {
      const result = await setRule(breakRuleInput(payType, draft));
      setVisible(false);
      if (result.refreshRequired) setNeedsRefresh(true);
      else onSaved('저장했어요');
    } catch (e) {
      setError(getErrorMessage(e, '저장하지 못했어요. 다시 시도해 주세요.'));
    } finally {
      lock.current = false;
    }
  }, [canEdit, payType, setRule, onSaved]);

  const rules = breakRules.rules;
  const group = useMemo(() => (isManager ? {
    rules, failed: !!breakRules.error, needsRefresh,
    onRetry: () => { void retry(); },
  } : undefined), [isManager, rules, breakRules.error, needsRefresh, retry]);

  return {
    group, payType, visible, error, saving, open, close, save,
    rule: payType ? currentBreakRule(rules, payType) : null,
    today: koreanDate(),
  };
}
