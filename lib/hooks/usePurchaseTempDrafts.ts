import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { listPurchaseTempDrafts, removePurchaseTempDraft, savePurchaseTempDraft } from '../services/purchaseTempDrafts';
import { findExistingIngredientIds } from '../services/ingredients';
import type { PurchaseTempDraft } from '../types/purchaseTempDrafts';

/**
 * 지금 사용자·매장의 매입 임시 저장(기기 안). 사용자·매장이 바뀌면 이전 목록을 바로 숨기고 새로 읽는다.
 * 읽기 실패는 빈 목록으로 둔다(임시 저장은 보조 기능이라 화면을 막지 않는다).
 */
export function usePurchaseTempDrafts() {
  const { user, store } = useAuth();
  const userId = user?.id ?? '';
  const storeId = store?.id ?? '';
  const identity = `${userId}:${storeId}`;
  const scope = useRef(identity);
  scope.current = identity;
  const [state, setState] = useState<{ identity: string; drafts: PurchaseTempDraft[]; loaded: boolean }>({ identity, drafts: [], loaded: false });

  const reload = useCallback(async () => {
    const requested = identity;
    const drafts = await listPurchaseTempDrafts(userId, storeId).catch(() => [] as PurchaseTempDraft[]);
    if (scope.current === requested) setState({ identity: requested, drafts, loaded: true });
  }, [identity, userId, storeId]);
  useEffect(() => { void reload(); }, [reload]);

  /** 남긴 뒤 목록을 바꾼다. 실패는 호출한 화면이 알린다. */
  const save = useCallback(async (draft: PurchaseTempDraft) => {
    const requested = identity;
    const drafts = await savePurchaseTempDraft(userId, storeId, draft);
    if (scope.current === requested) setState({ identity: requested, drafts, loaded: true });
  }, [identity, userId, storeId]);

  const remove = useCallback(async (id: string) => {
    const requested = identity;
    const drafts = await removePurchaseTempDraft(userId, storeId, id);
    if (scope.current === requested) setState({ identity: requested, drafts, loaded: true });
  }, [identity, userId, storeId]);

  /** 이어서 적는 매입의 재고 품목이 이 매장에 아직 있는지 ID로 확인한다(재고 목록을 다 받지 않아도 된다). 실패는 던진다. */
  const checkIngredients = useCallback((ids: readonly string[]) => findExistingIngredientIds(storeId, ids), [storeId]);

  const current = state.identity === identity;
  return { drafts: current ? state.drafts : [], loaded: current && state.loaded, reload, save, remove, checkIngredients };
}
