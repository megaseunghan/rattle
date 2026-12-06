/**
 * 매장 게시판 조회·쓰기 훅(S57 목록·S58 글 보기·S59 글쓰기, 홈 카드·더보기 배지).
 * 쓰기 뒤에는 이 매장의 게시판·알림 캐시를 버리고 다시 받는다(cancel → invalidate).
 * 저장이 끝나면 화면은 바로 풀고(글 보기 캐시에 먼저 반영), 다시 받기는 기다리지 않고 뒤에서 한다.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useAuth } from '../contexts/AuthContext';
import { usePreviewWriteGuard } from './usePreviewWriteGuard';
import { invalidateStoreData, queryClient, queryKeys, useQueryScope } from '../query';
import { withCommentHidden, withCommentRemoved, withEditedComment, withNewComment } from '../board/commentCache';
import type { ResolvedMention } from '../board/mentions';
import {
  confirmBoardPost, createBoardComment, deleteBoardComment, deleteBoardPost, getBoardPost, getBoardPostReaders, getBoardSummary,
  getBoardWriteBlock, listBoardMentionCandidates, listBoardPosts, reportBoardContent, requestBoardPush, setBoardCommentHidden,
  setBoardPostHidden, updateBoardComment,
} from '../services/board';
import { getBoardPhotoUrls, removeBoardPhotos } from '../services/boardPhotos';
import type {
  BoardFilter, BoardMentionCandidate, BoardPage, BoardPostDetail, BoardPostInput, BoardReader, BoardReportReason, BoardSummary, BoardWriteBlock,
} from '../types/board';

const BOARD_DOMAIN = 'board';
/** 사진 서명 주소는 글·댓글을 쓸 때마다 다시 받지 않게 따로 둔다(주소가 바뀌면 사진을 다시 내려받는다). */
const BOARD_PHOTO_DOMAIN = 'board-photo';
/** 화면에 다시 들어올 때 이 시간 안이면 다시 받지 않는다. */
const BOARD_STALE_MS = 30_000;
/** 부를 사람 목록·쓰기 제한은 자주 바뀌지 않는다. */
const BOARD_SLOW_STALE_MS = 5 * 60_000;
/** 서명 주소(1시간)보다 짧게. */
export const PHOTO_URL_STALE_MS = 30 * 60_000;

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

/**
 * 저장 뒤 다시 받기를 기다리지 않는다. 저장은 이미 끝났으므로 다시 받기에 실패해도 화면은 저장된 대로 두고,
 * 캐시는 '오래됨'으로 남아 다음에 화면을 열거나 당겨서 새로고침할 때 다시 받는다.
 */
export function refreshBoardInBackground(storeIds: readonly string[]): void {
  for (const storeId of new Set(storeIds)) {
    if (storeId) void invalidateBoard(storeId).catch(() => undefined);
  }
}

function isBoardPostGone(error: unknown): boolean {
  const message = (error as { message?: unknown } | null)?.message;
  return message === 'BOARD_POST_NOT_FOUND' || message === 'BOARD_ACCESS_DENIED';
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

/** 서명 주소와 그 주소를 서버에서 받은 시각. 다른 조회에서 빌려 와도 받은 시각은 그대로 둔다(만료를 정확히 따지려고). */
type PhotoUrlEntry = { url: string; fetchedAt: number };
type PhotoUrlData = Record<string, PhotoUrlEntry>;

/**
 * 같은 계정·매장에서 이미 받아 둔, 아직 쓸 만한(받은 지 30분 안 — 유효 1시간) 서명 주소.
 * '더 보기'로 사진이 늘거나 다른 화면이 같은 사진을 보여 줄 때 받은 주소를 다시 받지 않는다.
 */
function knownPhotoUrls(scope: string, storeId: string, now: number): PhotoUrlData {
  const known: PhotoUrlData = {};
  for (const query of queryClient.getQueryCache().findAll({ queryKey: queryKeys.store(scope, storeId, BOARD_PHOTO_DOMAIN, 'urls') })) {
    const data = query.state.data as PhotoUrlData | undefined;
    for (const [path, entry] of Object.entries(data ?? {})) {
      if (now - entry.fetchedAt >= PHOTO_URL_STALE_MS) continue;
      if (!known[path] || known[path].fetchedAt < entry.fetchedAt) known[path] = entry;
    }
  }
  return known;
}

function toUrlMap(data: PhotoUrlData): Record<string, string> {
  const urls: Record<string, string> = {};
  for (const [path, entry] of Object.entries(data)) urls[path] = entry.url;
  return urls;
}

/**
 * 가장 먼저 받은 주소가 30분이 되면 이 조회도 오래된 것으로 본다.
 * staleTime은 '데이터가 들어온 시각(dataUpdatedAt)부터 몇 ms'라서 그 시각을 기준으로 돌려준다.
 */
export function photoUrlsStaleTime(query: { state: { data?: PhotoUrlData; dataUpdatedAt: number } }): number {
  const times = Object.values(query.state.data ?? {}).map(entry => entry.fetchedAt);
  return times.length ? Math.max(0, Math.min(...times) + PHOTO_URL_STALE_MS - query.state.dataUpdatedAt) : 0;
}

/** 사진 경로 → 서명 주소. 못 받은 사진은 빠진다. 이미 받은 주소는 다시 받지 않고 없는 것만 받는다. */
export function useBoardPhotoUrls(paths: readonly string[]): Record<string, string> {
  const { scope, storeId, ready } = useBoardScope();
  const sorted = useMemo(() => [...new Set(paths.filter(Boolean))].sort(), [paths]);
  const key = useMemo(() => queryKeys.store(scope, storeId, BOARD_PHOTO_DOMAIN, 'urls', sorted.join(',')), [scope, storeId, sorted]);
  const loadUrls = useCallback(async (): Promise<PhotoUrlData> => {
    const known = knownPhotoUrls(scope, storeId, Date.now());
    const missing = sorted.filter(path => !known[path]);
    const fetchedAt = Date.now();
    const fetched = missing.length ? await getBoardPhotoUrls(missing) : {};
    const data: PhotoUrlData = {};
    for (const path of sorted) {
      if (fetched[path]) data[path] = { url: fetched[path], fetchedAt };
      else if (known[path]) data[path] = known[path];
    }
    return data;
  }, [scope, storeId, sorted]);
  const query = useQuery({
    queryKey: key, queryFn: loadUrls, enabled: ready && sorted.length > 0, staleTime: photoUrlsStaleTime, select: toUrlMap,
    // 목록을 더 받아 사진이 늘어도 이미 보이던 사진이 비지 않게 한다.
    placeholderData: keepPreviousData,
  }, queryClient);
  return query.data ?? EMPTY_URLS;
}
const EMPTY_URLS: Record<string, string> = {};

/**
 * 글을 고친 뒤: 글 보기 캐시에 고친 값을 먼저 넣는다(돌아갔을 때 고치기 전 글이 보이지 않게).
 * 떠 있는 이 글 받기는 먼저 멈춘다(늦게 온 옛 응답이 덮지 않게). 서버 값은 뒤에서 다시 받아 맞춘다.
 */
export async function applyBoardPostEdit(scope: string, storeId: string, postId: string, input: Omit<BoardPostInput, 'kind'>): Promise<void> {
  const key = queryKeys.store(scope, storeId, BOARD_DOMAIN, 'post', postId);
  await queryClient.cancelQueries({ queryKey: key, exact: true });
  queryClient.setQueryData<BoardPostDetail>(key, post => post && {
    ...post, title: input.title, body: input.body, audience: input.audience, is_pinned: input.isPinned, must_confirm: input.mustConfirm,
    admin_only: input.adminOnly, allow_comments: input.allowComments, edited_at: new Date().toISOString(),
    can_comment: input.allowComments && !post.hidden, needs_confirm: input.mustConfirm && post.needs_confirm,
  });
}

interface BoardPostOptions {
  /** 글을 열 때 읽음으로 적을지. 글 고치기 화면처럼 글을 '여는' 게 아닌 곳은 끈다. */
  markRead?: boolean;
}

/**
 * S58 글 보기. 쓰기 함수는 저장에 실패하면 던진다(화면이 안내를 띄우고 적던 글은 그대로 둔다).
 * 저장에 성공하면 화면 값을 먼저 바꾸고 바로 돌아온다. 목록·요약·알림 배지와 이 글은 뒤에서 다시 받는다.
 */
export function useBoardPost(postId: string, { markRead: markOnOpen = true }: BoardPostOptions = {}) {
  const { scope, storeId, ready } = useBoardScope();
  const { user } = useAuth();
  const userId = user?.id ?? '';
  const enabled = ready && !!postId;
  const key = useMemo(() => queryKeys.store(scope, storeId, BOARD_DOMAIN, 'post', postId), [scope, storeId, postId]);
  const keyId = JSON.stringify(key);
  /** 이 화면에서 읽음으로 적은 글(키). 글을 처음 열 때만 적고, 쓰기 뒤·새로고침 때는 다시 적지 않는다. */
  const markedRead = useRef<string | null>(null);
  // 화면에 머무는 동안은 자동으로 다시 받지 않는다(댓글을 쓰는 중에 목록이 바뀌지 않게). 쓰기 뒤와 당겨서 새로고침에서만 받는다.
  const loadPost = useCallback(async () => {
    const markRead = markOnOpen && markedRead.current !== keyId;
    const post = await getBoardPost(postId, markRead);
    if (markRead) {
      markedRead.current = keyId;
      // 글을 열면 서버가 읽음으로 적는다. 목록의 새 글 점·더보기 '새 글 n'은 그 화면으로 돌아갈 때, 알림 배지는 바로 다시 받게 한다.
      for (const part of ['list', 'summary'] as const) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.store(scope, storeId, BOARD_DOMAIN, part), refetchType: 'none' });
      }
      void invalidateStoreData(storeId, ['notifications']).catch(() => undefined);
    }
    return post;
  }, [postId, scope, storeId, keyId, markOnOpen]);
  const query = useQuery({
    queryKey: key, queryFn: loadPost, enabled, staleTime: BOARD_STALE_MS, refetchOnWindowFocus: false,
    // 쓰기 뒤 뒤에서 다시 받다 실패하면 한 번 더 조용히 받아 본다(화면은 저장된 대로 둔다).
    // 없는 글·볼 수 없는 글은 다시 물어도 같으므로 바로 알린다.
    retry: (failures, error) => failures < 1 && !isBoardPostGone(error), retryDelay: 1500,
  }, queryClient);
  const { refetch: refetchQuery } = query;
  const refetch = useCallback(async () => { if (enabled) await refetchQuery(); }, [enabled, refetchQuery]);

  // 역할 미리보기 중에는 남의 화면을 보는 것이라 쓰지 않는다(실제 내 이름으로 글·댓글·확인이 나간다).
  const { assertCanWrite } = usePreviewWriteGuard();
  /**
   * 쓰기 뒤: 떠 있는 이 글 받기를 멈추고(늦게 온 옛 응답이 방금 바꾼 값을 덮지 않게) 화면 값을 먼저 바꾼 다음,
   * 목록·요약·알림 배지·이 글을 뒤에서 다시 받는다(cancel → invalidate, 기다리지 않는다).
   */
  const settle = useCallback(async (change?: (post: BoardPostDetail) => BoardPostDetail) => {
    if (change) {
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      queryClient.setQueryData<BoardPostDetail>(key, post => post && change(post));
    }
    refreshBoardInBackground([storeId]);
  }, [key, storeId]);

  const confirm = useCallback(async () => {
    assertCanWrite();
    const confirmedAt = await confirmBoardPost(postId);
    await settle(post => ({ ...post, confirmed_at: confirmedAt, needs_confirm: false }));
  }, [postId, settle, assertCanWrite]);
  const setHidden = useCallback(async (hidden: boolean) => {
    assertCanWrite();
    await setBoardPostHidden(postId, hidden);
    // 숨긴 글에는 댓글을 달 수 없다(서버 기준: 댓글 허용이고 숨기지 않은 글). 다시 받은 값으로 맞춰진다.
    await settle(post => ({ ...post, hidden, can_comment: !hidden && post.allow_comments }));
  }, [postId, settle, assertCanWrite]);
  /** 글을 지운다. 이 글의 캐시는 지우고(다시 받으면 '없는 글'이 된다) 목록은 뒤에서 다시 받는다. */
  const remove = useCallback(async () => {
    assertCanWrite();
    const paths = await deleteBoardPost(postId);
    // 사진 파일 정리는 덤이다. 실패해도 그 파일은 아무도 읽을 수 없다.
    void removeBoardPhotos(paths);
    await queryClient.cancelQueries({ queryKey: key, exact: true });
    queryClient.removeQueries({ queryKey: key, exact: true });
    await settle();
  }, [postId, key, settle, assertCanWrite]);

  /** mentions는 보낼 때 한 번 계산한 태그(resolveMentions). 화면에는 먼저 넣고, 다시 받으면 서버가 받아들인 태그로 바뀐다. */
  const addComment = useCallback(async (commentId: string, body: string, replyTo: string | null, mentions: readonly ResolvedMention[] = []) => {
    assertCanWrite();
    await createBoardComment(commentId, postId, body, replyTo, mentions);
    void requestBoardPush({ commentId });
    await settle(post => withNewComment(post, { id: commentId, body, replyTo, authorId: userId, createdAt: new Date().toISOString(), mentions: [...mentions] }));
  }, [postId, userId, settle, assertCanWrite]);
  const editComment = useCallback(async (commentId: string, body: string, mentions: readonly ResolvedMention[] = []) => {
    assertCanWrite();
    await updateBoardComment(commentId, body, mentions);
    // 고치면서 새로 부른 사람에게 휴대폰 알림을 보낸다(서버는 아직 안 보낸 알림만 한 번 가져간다).
    if (mentions.length > 0) void requestBoardPush({ commentId });
    await settle(post => withEditedComment(post, commentId, body, new Date().toISOString(), [...mentions]));
  }, [settle, assertCanWrite]);
  /** 신고(commentId null이면 글). 신고는 화면 값을 바꾸지 않는다. 이미 신고한 대상이면 true. */
  const report = useCallback(async (commentId: string | null, reason: BoardReportReason, detail: string): Promise<boolean> => {
    assertCanWrite();
    const result = await reportBoardContent(postId, commentId, reason, detail);
    return !!result?.reused;
  }, [postId, assertCanWrite]);
  const removeComment = useCallback(async (commentId: string) => {
    assertCanWrite();
    await deleteBoardComment(commentId);
    await settle(post => withCommentRemoved(post, commentId));
  }, [settle, assertCanWrite]);
  const setCommentHidden = useCallback(async (commentId: string, hidden: boolean) => {
    assertCanWrite();
    await setBoardCommentHidden(commentId, hidden);
    await settle(post => withCommentHidden(post, commentId, hidden));
  }, [settle, assertCanWrite]);

  return {
    post: enabled ? query.data ?? null : null,
    loading: enabled && query.isPending,
    error: enabled && query.isError && !query.data ? query.error : null,
    refetch, confirm, setHidden, remove, addComment, editComment, removeComment, setCommentHidden, report,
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

const NO_CANDIDATES: BoardMentionCandidate[] = [];

/**
 * 댓글에서 부를 수 있는 사람. enabled는 입력칸에 처음 '@'를 친 때부터 켠다.
 * 못 받으면(예전 서버 포함) 목록 없이 조용히 둔다 — 댓글 쓰기는 막지 않는다.
 */
export function useBoardMentionCandidates(postId: string, enabled: boolean): BoardMentionCandidate[] {
  const { scope, storeId, ready } = useBoardScope();
  const key = useMemo(() => queryKeys.store(scope, storeId, BOARD_DOMAIN, 'mention-candidates', postId), [scope, storeId, postId]);
  const query = useQuery({
    queryKey: key, queryFn: () => listBoardMentionCandidates(postId), enabled: ready && enabled && !!postId,
    staleTime: BOARD_SLOW_STALE_MS, retry: false, refetchOnWindowFocus: false,
  }, queryClient);
  return ready && enabled && Array.isArray(query.data) ? query.data : NO_CANDIDATES;
}

const NOT_BLOCKED: BoardWriteBlock = { blocked: false, until: null };

/**
 * 운영자가 내 계정의 게시판 쓰기를 막았는지(글쓰기 버튼·댓글 입력칸 안내용).
 * 못 받거나 예전 서버(함수 없음)면 막히지 않은 것으로 본다 — 실제로 막는 쪽은 서버다.
 */
export function useBoardWriteBlock(): BoardWriteBlock {
  const { scope, storeId, ready } = useBoardScope();
  const key = useMemo(() => queryKeys.store(scope, storeId, BOARD_DOMAIN, 'write-block'), [scope, storeId]);
  const query = useQuery({ queryKey: key, queryFn: getBoardWriteBlock, enabled: ready, staleTime: BOARD_SLOW_STALE_MS, retry: false }, queryClient);
  const data = ready && !query.isError ? query.data : undefined;
  return data?.blocked === true ? { blocked: true, until: data.until ?? null } : NOT_BLOCKED;
}
