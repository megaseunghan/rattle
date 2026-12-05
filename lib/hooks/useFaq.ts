/**
 * 매장 FAQ 조회·쓰기 훅(S60 목록·S61 질문 보기·S62 쓰기·S63 주제·순서·S64 가져오기).
 * 서버가 매장 FAQ 전체를 한 번에 주고, 화면들은 그 캐시를 나눠 쓴다. 쓰기 뒤에는 이 매장 FAQ 캐시를 버리고 다시 받는다(cancel → invalidate).
 */
import { useCallback, useMemo, useRef } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { useAuth } from '../contexts/AuthContext';
import { usePreviewWriteGuard } from './usePreviewWriteGuard';
import { invalidateStoreData, queryClient, queryKeys, useQueryScope } from '../query';
import {
  deleteFaqItem, deleteFaqTopic, importFaqItems, listFaq, listFaqImportSources, renameFaqTopic, reorderFaqItems, reorderFaqTopics,
} from '../services/faq';
import { getFaqPhotoUrls, removeFaqPhotos } from '../services/faqPhotos';
import { newFaqSubmitSession, submitFaq, type FaqDraftPhoto } from '../faq/submitFaq';
import { UserFacingError } from '../utils/error';
import type { FaqImportSource, FaqInput, FaqList, FaqTopic } from '../types/faq';

const FAQ_DOMAIN = 'faq';
/** 사진 서명 주소는 질문을 고칠 때마다 다시 받지 않게 따로 둔다. */
const FAQ_PHOTO_DOMAIN = 'faq-photo';
/** 화면에 다시 들어올 때 이 시간 안이면 다시 받지 않는다. */
const FAQ_STALE_MS = 60_000;
/** 서명 주소(1시간)보다 짧게. */
const PHOTO_URL_STALE_MS = 30 * 60_000;
const EMPTY_URLS: Record<string, string> = {};

function useFaqScope() {
  const { store, user } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id ?? '';
  return { scope, storeId, ready: !!storeId && !!user?.id };
}

function listKey(scope: string, storeId: string) {
  return queryKeys.store(scope, storeId, FAQ_DOMAIN, 'list');
}

/** 이 매장의 FAQ 화면들을 다시 받게 한다. */
export async function invalidateFaq(storeId: string): Promise<void> {
  await invalidateStoreData(storeId, [FAQ_DOMAIN]);
}

/** 사진 파일 정리는 덤이다. 실패해도 그 파일은 아무도 읽을 수 없다. */
function cleanupPhotos(paths: readonly string[]): void {
  if (paths.length) void removeFaqPhotos(paths);
}

/** 화면에 들어올 때와 앱이 다시 앞으로 올 때 부른다. */
function useRefreshOnFocus(enabled: boolean, load: () => void) {
  useFocusEffect(useCallback(() => {
    if (!enabled) return;
    load();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') load(); });
    return () => subscription.remove();
  }, [enabled, load]));
}

/**
 * 매장 FAQ 전체. storeId를 주면 그 매장(가져오기 화면에서 고른 매장), 없으면 지금 매장.
 * active가 false면 받지 않는다.
 */
export function useFaqList(otherStoreId?: string, active = true) {
  const { scope, storeId: current, ready: signedIn } = useFaqScope();
  const storeId = otherStoreId ?? current;
  const ready = signedIn && !!storeId && active;
  const key = useMemo(() => listKey(scope, storeId), [scope, storeId]);
  const fetchList = useCallback(() => listFaq(storeId), [storeId]);
  const query = useQuery({ queryKey: key, queryFn: fetchList, enabled: ready, staleTime: FAQ_STALE_MS }, queryClient);
  const load = useCallback(() => {
    void queryClient.fetchQuery({ queryKey: key, queryFn: fetchList, staleTime: FAQ_STALE_MS }).catch(() => undefined);
  }, [key, fetchList]);
  useRefreshOnFocus(ready, load);
  const { refetch: refetchQuery } = query;
  const refetch = useCallback(async () => { if (ready) await refetchQuery(); }, [ready, refetchQuery]);
  return {
    list: ready ? query.data ?? null : null,
    loading: ready && query.isPending,
    failed: ready && query.isError && !query.data,
    refetch,
  };
}

/** 사진 경로 → 서명 주소. 못 받은 사진은 빠진다. */
export function useFaqPhotoUrls(paths: readonly string[]): Record<string, string> {
  const { scope, storeId, ready } = useFaqScope();
  const sorted = useMemo(() => [...new Set(paths.filter(Boolean))].sort(), [paths]);
  const key = useMemo(() => queryKeys.store(scope, storeId, FAQ_PHOTO_DOMAIN, 'urls', sorted.join(',')), [scope, storeId, sorted]);
  const query = useQuery({
    queryKey: key, queryFn: () => getFaqPhotoUrls(sorted), enabled: ready && sorted.length > 0, staleTime: PHOTO_URL_STALE_MS,
    placeholderData: keepPreviousData,
  }, queryClient);
  return query.data ?? EMPTY_URLS;
}

export interface FaqImportSourcesState {
  sources: FaqImportSource[];
  loading: boolean;
  /** 못 받았다. 목록 화면은 가져오기 줄을 숨기고, 가져오기 화면은 '다시 시도'를 보여 준다. */
  failed: boolean;
  refetch: () => Promise<void>;
}

/** 가져올 수 있는 다른 매장(사장·점장만 부른다). */
export function useFaqImportSources(active: boolean): FaqImportSourcesState {
  const { scope, storeId, ready } = useFaqScope();
  const enabled = ready && active;
  const key = useMemo(() => queryKeys.store(scope, storeId, FAQ_DOMAIN, 'import-sources'), [scope, storeId]);
  const query = useQuery({ queryKey: key, queryFn: () => listFaqImportSources(storeId), enabled, staleTime: FAQ_STALE_MS }, queryClient);
  const { refetch: refetchQuery } = query;
  const refetch = useCallback(async () => { if (enabled) await refetchQuery(); }, [enabled, refetchQuery]);
  return {
    sources: enabled ? query.data ?? [] : [], loading: enabled && query.isPending, failed: enabled && query.isError && !query.data, refetch,
  };
}

/** 목록 캐시를 고쳐 끌기 결과를 바로 보여 주고, 저장이 실패하면 되돌린다. */
async function optimistic(key: readonly unknown[], change: (list: FaqList) => FaqList, save: () => Promise<void>): Promise<void> {
  await queryClient.cancelQueries({ queryKey: key, exact: true });
  const before = queryClient.getQueryData<FaqList>(key);
  if (before) queryClient.setQueryData<FaqList>(key, change(before));
  try {
    await save();
  } catch (error) {
    if (before) queryClient.setQueryData<FaqList>(key, before);
    throw error;
  }
}

function reorder<T extends { id: string }>(items: readonly T[], ids: readonly string[]): T[] {
  const byId = new Map(items.map(item => [item.id, item]));
  return ids.map(id => byId.get(id)).filter((item): item is T => !!item);
}

/** S61·S63 쓰기(사장·점장). 실패하면 던진다(화면이 안내를 띄운다). */
export function useFaqActions() {
  const { scope, storeId } = useFaqScope();
  const { assertCanWrite } = usePreviewWriteGuard();
  const key = useMemo(() => listKey(scope, storeId), [scope, storeId]);
  const settle = useCallback(async () => { if (storeId) await invalidateFaq(storeId); }, [storeId]);

  const removeItem = useCallback(async (itemId: string) => {
    assertCanWrite();
    cleanupPhotos(await deleteFaqItem(itemId));
    await settle();
  }, [assertCanWrite, settle]);

  const reorderTopics = useCallback(async (topicIds: readonly string[]) => {
    assertCanWrite();
    try {
      await optimistic(key, list => ({ ...list, topics: reorder(list.topics, topicIds) }), () => reorderFaqTopics(storeId, topicIds));
    } finally { await settle(); }
  }, [assertCanWrite, key, storeId, settle]);

  const reorderItems = useCallback(async (topicId: string, itemIds: readonly string[]) => {
    assertCanWrite();
    try {
      await optimistic(key, list => ({
        ...list, topics: list.topics.map((topic: FaqTopic) => (topic.id === topicId ? { ...topic, items: reorder(topic.items, itemIds) } : topic)),
      }), () => reorderFaqItems(topicId, itemIds));
    } finally { await settle(); }
  }, [assertCanWrite, key, settle]);

  const renameTopic = useCallback(async (topicId: string, name: string) => {
    assertCanWrite();
    await renameFaqTopic(topicId, name.trim());
    await settle();
  }, [assertCanWrite, settle]);

  const removeTopic = useCallback(async (topicId: string) => {
    assertCanWrite();
    await deleteFaqTopic(topicId);
    await settle();
  }, [assertCanWrite, settle]);

  return { removeItem, reorderTopics, reorderItems, renameTopic, removeTopic };
}

/**
 * 연 뒤 매장·계정이 바뀌었거나(알림 등으로 다른 매장으로 간 경우) 역할 미리보기 중이면 쓰지 않는다.
 * 적던 질문이 바뀐 매장에 올라가거나, 미리보기 화면에서 실제 내 이름으로 저장되지 않게 한다.
 */
function useSameScopeGuard(message: string) {
  const { user, store } = useAuth();
  const scope = `${user?.id ?? ''}:${store?.id ?? ''}`;
  const opened = useRef(scope);
  const current = useRef(scope);
  current.current = scope;
  const preview = usePreviewWriteGuard();
  return useCallback(() => {
    if (opened.current !== current.current) throw new UserFacingError(message);
    preview.assertCanWrite();
  }, [message, preview.assertCanWrite]);
}

/** S62 쓰기·고치기 저장. */
export function useFaqCompose() {
  const { store } = useAuth();
  const storeId = store?.id ?? '';
  // 화면이 살아 있는 동안 같은 요청 ID를 쓴다: 응답을 못 받아 다시 눌러도 질문이 두 번 생기지 않는다.
  const session = useRef(newFaqSubmitSession(randomUUID().toLowerCase()));
  // 이 화면에서 보낸 적 있는 매장. 응답을 못 받은 뒤 매장을 바꿔 다시 보냈어도 실제로 올라간 매장의 캐시를 버린다.
  const sentStores = useRef(new Set<string>());
  const assertSameScope = useSameScopeGuard('매장이나 계정이 바뀌었어요. 질문 쓰기를 다시 열어 주세요.');
  const { removeItem } = useFaqActions();

  const save = useCallback(async (args: {
    storeIds: readonly string[]; input: FaqInput; photos: readonly FaqDraftPhoto[]; editItemId?: string;
  }): Promise<{ itemIds: string[]; savedEarlierVersion: boolean }> => {
    if (!storeId) throw new UserFacingError('매장을 선택해 주세요.');
    assertSameScope();
    if (!args.editItemId) args.storeIds.forEach(id => sentStores.current.add(id));
    const result = await submitFaq(session.current, { storeId, ...args });
    cleanupPhotos(result.removedPaths);
    const touched = args.editItemId ? [storeId] : [...sentStores.current];
    await Promise.all(touched.map(id => invalidateFaq(id)));
    return { itemIds: result.itemIds, savedEarlierVersion: result.savedEarlierVersion };
  }, [storeId, assertSameScope]);

  /** 고치기 화면의 지우기. 연 뒤 매장·계정이 바뀌었으면 지우지 않는다. */
  const remove = useCallback(async (itemId: string) => {
    assertSameScope();
    await removeItem(itemId);
  }, [assertSameScope, removeItem]);

  return { save, remove };
}

/** S64 다른 매장에서 가져오기. */
export function useFaqImport() {
  const { store } = useAuth();
  const storeId = store?.id ?? '';
  const requestId = useRef(randomUUID().toLowerCase());
  const signature = useRef('');
  const assertSameScope = useSameScopeGuard('매장이나 계정이 바뀌었어요. 가져오기를 다시 열어 주세요.');

  const run = useCallback(async (fromStoreId: string, itemIds: readonly string[]) => {
    if (!storeId) throw new UserFacingError('매장을 선택해 주세요.');
    assertSameScope();
    // 고른 것이 바뀌면 새 요청이다. 같은 것을 다시 누르면(응답 유실 뒤) 같은 요청 ID로 보내 두 번 들어가지 않는다.
    const next = `${fromStoreId}:${[...itemIds].sort().join(',')}`;
    if (signature.current !== next) { signature.current = next; requestId.current = randomUUID().toLowerCase(); }
    const result = await importFaqItems(requestId.current, fromStoreId, storeId, itemIds);
    await invalidateFaq(storeId);
    return result;
  }, [storeId, assertSameScope]);

  return { run };
}
