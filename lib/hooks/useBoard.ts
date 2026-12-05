/**
 * 매장 게시판 조회·쓰기 훅(S57 목록·S58 글 보기·S59 글쓰기, 홈 카드·더보기 배지).
 * 쓰기 뒤에는 이 매장의 게시판·알림 캐시를 버리고 다시 받는다(cancel → invalidate).
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useAuth } from '../contexts/AuthContext';
import { usePreviewWriteGuard } from './usePreviewWriteGuard';
import { invalidateStoreData, queryClient, queryKeys, useQueryScope } from '../query';
import {
  confirmBoardPost, createBoardComment, deleteBoardComment, deleteBoardPost, getBoardPost, getBoardPostReaders, getBoardSummary,
  listBoardPosts, requestBoardPush, setBoardCommentHidden, setBoardPostHidden, updateBoardComment,
} from '../services/board';
import { getBoardPhotoUrls, removeBoardPhotos } from '../services/boardPhotos';
import type { BoardFilter, BoardPage, BoardPostDetail, BoardReader, BoardSummary } from '../types/board';

const BOARD_DOMAIN = 'board';
/** 사진 서명 주소는 글·댓글을 쓸 때마다 다시 받지 않게 따로 둔다(주소가 바뀌면 사진을 다시 내려받는다). */
const BOARD_PHOTO_DOMAIN = 'board-photo';
/** 화면에 다시 들어올 때 이 시간 안이면 다시 받지 않는다. */
const BOARD_STALE_MS = 30_000;
/** 서명 주소(1시간)보다 짧게. */
const PHOTO_URL_STALE_MS = 30 * 60_000;

/** 첫 쪽을 새로 받을 때마다 바뀌는 표식. 늦게 온 '더 보기' 응답을 새 목록에 붙이지 않는다. */
type ListData = BoardPage & { generation: number };
let listGeneration = 0;

function useBoardScope() {
  const { store, user } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id ?? '';
  return { scope, storeId, ready: !!storeId && !!user?.id };
}

/** 이 매장의 게시판 화면들과 알림 배지를 다시 받게 한다. */
export async function invalidateBoard(storeId: string): Promise<void> {
  await invalidateStoreData(storeId, [BOARD_DOMAIN, 'notifications']);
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

/** S57 목록. */
export function useBoardList(filter: BoardFilter) {
  const { scope, storeId, ready } = useBoardScope();
  const key = useMemo(() => queryKeys.store(scope, storeId, BOARD_DOMAIN, 'list', filter), [scope, storeId, filter]);
  const firstPage = useCallback(async (): Promise<ListData> => ({ ...(await listBoardPosts(storeId, filter)), generation: ++listGeneration }), [storeId, filter]);
  const query = useQuery({ queryKey: key, queryFn: firstPage, enabled: ready, staleTime: BOARD_STALE_MS }, queryClient);
  const [more, setMore] = useState<{ key: string; status: 'loading' | 'failed' } | null>(null);
  const keyId = JSON.stringify(key);
  const keyRef = useRef(keyId);
  keyRef.current = keyId;

  const load = useCallback(() => {
    void queryClient.fetchQuery({ queryKey: key, queryFn: firstPage, staleTime: BOARD_STALE_MS }).catch(() => undefined);
  }, [key, firstPage]);
  useRefreshOnFocus(ready, load);
  const { refetch: refetchQuery } = query;
  const refetch = useCallback(async () => { if (ready) await refetchQuery(); }, [ready, refetchQuery]);

  const loadMore = useCallback(async () => {
    const current = queryClient.getQueryData<ListData>(key);
    const last = current?.posts[current.posts.length - 1];
    if (!ready || !current?.has_more || !last || (more?.key === keyId && more.status === 'loading')) return;
    setMore({ key: keyId, status: 'loading' });
    try {
      const page = await listBoardPosts(storeId, filter, last.created_at);
      if (keyRef.current !== keyId) return;
      queryClient.setQueryData<ListData>(key, previous => {
        // 그사이 첫 쪽을 다시 받았으면 붙이지 않는다(다음 '더 보기'가 새 위치에서 시작한다).
        if (!previous || previous.generation !== current.generation || previous.posts.length !== current.posts.length) return previous;
        const seen = new Set(previous.posts.map(post => post.id));
        return { ...previous, posts: [...previous.posts, ...page.posts.filter(post => !seen.has(post.id))], has_more: page.has_more };
      });
      setMore(null);
    } catch {
      if (keyRef.current === keyId) setMore({ key: keyId, status: 'failed' });
    }
  }, [key, keyId, ready, more, storeId, filter]);

  const mine = more?.key === keyId ? more.status : null;
  return {
    page: ready ? query.data ?? null : null,
    loading: ready && query.isPending,
    failed: ready && query.isError && !query.data,
    refetch, loadMore, loadingMore: mine === 'loading', moreFailed: mine === 'failed',
  };
}

/** 더보기 '새 글 n'·홈 '꼭 확인할 공지' 카드. 못 받으면 null(없는 것으로 꾸미지 않는다). */
export function useBoardSummary(active = true): { summary: BoardSummary | null; refetch: () => Promise<void> } {
  const { scope, storeId, ready } = useBoardScope();
  const key = useMemo(() => queryKeys.store(scope, storeId, BOARD_DOMAIN, 'summary'), [scope, storeId]);
  const enabled = ready && active;
  const query = useQuery({ queryKey: key, queryFn: () => getBoardSummary(storeId), enabled, staleTime: BOARD_STALE_MS }, queryClient);
  const load = useCallback(() => {
    void queryClient.fetchQuery({ queryKey: key, queryFn: () => getBoardSummary(storeId), staleTime: BOARD_STALE_MS }).catch(() => undefined);
  }, [key, storeId]);
  useRefreshOnFocus(enabled, load);
  const { refetch: refetchQuery } = query;
  const refetch = useCallback(async () => { if (enabled) await refetchQuery(); }, [enabled, refetchQuery]);
  return { summary: enabled && !query.isError ? query.data ?? null : null, refetch };
}

/** 사진 경로 → 서명 주소. 못 받은 사진은 빠진다. */
export function useBoardPhotoUrls(paths: readonly string[]): Record<string, string> {
  const { scope, storeId, ready } = useBoardScope();
  const sorted = useMemo(() => [...new Set(paths.filter(Boolean))].sort(), [paths]);
  const key = useMemo(() => queryKeys.store(scope, storeId, BOARD_PHOTO_DOMAIN, 'urls', sorted.join(',')), [scope, storeId, sorted]);
  const query = useQuery({
    queryKey: key, queryFn: () => getBoardPhotoUrls(sorted), enabled: ready && sorted.length > 0, staleTime: PHOTO_URL_STALE_MS,
    // 목록을 더 받아 사진이 늘어도 이미 보이던 사진이 비지 않게 한다.
    placeholderData: keepPreviousData,
  }, queryClient);
  return query.data ?? EMPTY_URLS;
}
const EMPTY_URLS: Record<string, string> = {};

/** S58 글 보기. 쓰기 함수는 실패하면 던진다(화면이 안내를 띄운다). */
export function useBoardPost(postId: string) {
  const { scope, storeId, ready } = useBoardScope();
  const enabled = ready && !!postId;
  const key = useMemo(() => queryKeys.store(scope, storeId, BOARD_DOMAIN, 'post', postId), [scope, storeId, postId]);
  // 화면에 머무는 동안은 자동으로 다시 받지 않는다(댓글을 쓰는 중에 목록이 바뀌지 않게). 쓰기 뒤와 당겨서 새로고침에서만 받는다.
  const loadPost = useCallback(async () => {
    const post = await getBoardPost(postId);
    // 글을 열면 서버가 읽음으로 적는다. 목록의 새 글 점·더보기 '새 글 n'은 그 화면으로 돌아갈 때, 알림 배지는 바로 다시 받게 한다.
    for (const part of ['list', 'summary'] as const) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.store(scope, storeId, BOARD_DOMAIN, part), refetchType: 'none' });
    }
    void invalidateStoreData(storeId, ['notifications']);
    return post;
  }, [postId, scope, storeId]);
  const query = useQuery({ queryKey: key, queryFn: loadPost, enabled, staleTime: BOARD_STALE_MS, refetchOnWindowFocus: false }, queryClient);
  const { refetch: refetchQuery } = query;
  const refetch = useCallback(async () => { if (enabled) await refetchQuery(); }, [enabled, refetchQuery]);

  // 역할 미리보기 중에는 남의 화면을 보는 것이라 쓰지 않는다(실제 내 이름으로 글·댓글·확인이 나간다).
  const { assertCanWrite } = usePreviewWriteGuard();
  /** 쓰기 뒤: 목록·요약·알림 배지를 버리고, 이 글은 바로 다시 받는다. */
  const settle = useCallback(async () => {
    await invalidateBoard(storeId);
  }, [storeId]);

  const confirm = useCallback(async () => {
    assertCanWrite();
    const confirmedAt = await confirmBoardPost(postId);
    await queryClient.cancelQueries({ queryKey: key, exact: true });
    queryClient.setQueryData<BoardPostDetail>(key, post => post && { ...post, confirmed_at: confirmedAt, needs_confirm: false });
    await settle();
  }, [postId, key, settle, assertCanWrite]);
  const setHidden = useCallback(async (hidden: boolean) => { assertCanWrite(); await setBoardPostHidden(postId, hidden); await settle(); }, [postId, settle, assertCanWrite]);
  /** 글을 지운다. 이 글의 캐시는 지우고(다시 받으면 '없는 글'이 된다) 목록만 다시 받는다. */
  const remove = useCallback(async () => {
    assertCanWrite();
    const paths = await deleteBoardPost(postId);
    // 사진 파일 정리는 덤이다. 실패해도 그 파일은 아무도 읽을 수 없다.
    void removeBoardPhotos(paths);
    await queryClient.cancelQueries({ queryKey: key, exact: true });
    queryClient.removeQueries({ queryKey: key, exact: true });
    await settle();
  }, [postId, key, settle, assertCanWrite]);

  const addComment = useCallback(async (commentId: string, body: string, replyTo: string | null) => {
    assertCanWrite();
    await createBoardComment(commentId, postId, body, replyTo);
    void requestBoardPush({ commentId });
    await settle();
  }, [postId, settle, assertCanWrite]);
  const editComment = useCallback(async (commentId: string, body: string) => { assertCanWrite(); await updateBoardComment(commentId, body); await settle(); }, [settle, assertCanWrite]);
  const removeComment = useCallback(async (commentId: string) => { assertCanWrite(); await deleteBoardComment(commentId); await settle(); }, [settle, assertCanWrite]);
  const setCommentHidden = useCallback(async (commentId: string, hidden: boolean) => { assertCanWrite(); await setBoardCommentHidden(commentId, hidden); await settle(); }, [settle, assertCanWrite]);

  return {
    post: enabled ? query.data ?? null : null,
    loading: enabled && query.isPending,
    error: enabled && query.isError && !query.data ? query.error : null,
    refetch, confirm, setHidden, remove, addComment, editComment, removeComment, setCommentHidden,
  };
}

/** 확인 현황 시트(사장·점장). 시트를 열 때만 받는다. */
export function useBoardReaders(postId: string, open: boolean) {
  const { scope, storeId, ready } = useBoardScope();
  const key = useMemo(() => queryKeys.store(scope, storeId, BOARD_DOMAIN, 'readers', postId), [scope, storeId, postId]);
  const query = useQuery({ queryKey: key, queryFn: () => getBoardPostReaders(postId), enabled: ready && open && !!postId, staleTime: 0 }, queryClient);
  const readers: BoardReader[] | null = query.data ?? null;
  return { readers, loading: query.isPending && open, failed: query.isError, refetch: query.refetch };
}
