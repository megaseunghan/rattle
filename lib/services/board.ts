/**
 * 매장 게시판 — 모든 읽기·쓰기는 서버 RPC로만 한다(20261205150000_store_board.sql).
 * 권한 판정(누가 보고·쓰고·숨기고·지우나)은 서버가 하고, 여기서는 인자만 맞춘다.
 */
import { supabase } from '../supabase';
import type {
  BoardFilter, BoardMentionCandidate, BoardMentionInput, BoardPage, BoardPostDetail, BoardPostInput, BoardReader, BoardReportReason, BoardSummary,
  BoardWriteBlock,
} from '../types/board';

export const BOARD_PAGE_SIZE = 30;

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data as T;
}

/** 목록 한 쪽. before를 주면 그 시각보다 앞선 글을 이어 받는다(고정 공지는 첫 쪽에만 온다). */
export function listBoardPosts(storeId: string, filter: BoardFilter, before: string | null = null): Promise<BoardPage> {
  return call<BoardPage>('list_board_posts', {
    p_store_id: storeId, p_kind: filter === 'all' ? null : filter, p_before: before, p_limit: BOARD_PAGE_SIZE,
  });
}

/** 안 읽은 새 글 수와 아직 확인하지 않은 꼭 확인 공지(더보기 배지·홈 카드). */
export function getBoardSummary(storeId: string): Promise<BoardSummary> {
  return call<BoardSummary>('get_board_summary', { p_store_id: storeId });
}

/** 글 한 건(본문·사진·댓글). 열면 서버가 읽음으로 적고, 이 글에서 온 내 알림도 읽음으로 바꾼다. */
export function getBoardPost(postId: string, markRead = true): Promise<BoardPostDetail> {
  return call<BoardPostDetail>('get_board_post', { p_post_id: postId, p_mark_read: markRead });
}

/** 공지를 누가 읽고 확인했는지(사장·점장만). */
export function getBoardPostReaders(postId: string): Promise<BoardReader[]> {
  return call<BoardReader[]>('get_board_post_readers', { p_post_id: postId });
}

/** '확인했어요'. 여러 번 눌러도 처음 누른 시각이 남는다. */
export function confirmBoardPost(postId: string): Promise<string> {
  return call<string>('confirm_board_post', { p_post_id: postId });
}

export interface BoardPhotoReservation { set_id: string; photos: { id: string; path: string }[] }

/** 사진 올릴 자리를 잡는다. 경로는 서버가 정한다. */
export function reserveBoardPhotos(storeId: string, count: number): Promise<BoardPhotoReservation> {
  return call<BoardPhotoReservation>('reserve_board_photos', { p_store_id: storeId, p_count: count });
}

export interface CreateBoardPostsResult { post_ids: string[]; reused: boolean }

/**
 * 글 올리기. 공지는 매장 여러 곳에 한 번에 올릴 수 있다(매장마다 따로 한 건씩 생긴다).
 * requestId가 같으면 다시 보내도 같은 글이 돌아온다(응답을 못 받았을 때 그대로 다시 보낸다).
 */
export function createBoardPosts(
  requestId: string, storeIds: readonly string[], input: BoardPostInput, photoSetId: string | null,
): Promise<CreateBoardPostsResult> {
  return call<CreateBoardPostsResult>('create_board_posts', {
    p_request_id: requestId, p_store_ids: [...storeIds], p_kind: input.kind, p_title: input.title, p_body: input.body,
    p_audience: input.audience, p_is_pinned: input.isPinned, p_must_confirm: input.mustConfirm, p_admin_only: input.adminOnly,
    p_allow_comments: input.allowComments, p_photo_set_id: photoSetId,
  });
}

/** 글 고치기(글쓴이 본인만). 종류와 사진은 바꾸지 않는다. */
export async function updateBoardPost(postId: string, input: Omit<BoardPostInput, 'kind'>): Promise<void> {
  await call<null>('update_board_post', {
    p_post_id: postId, p_title: input.title, p_body: input.body, p_audience: input.audience, p_is_pinned: input.isPinned,
    p_must_confirm: input.mustConfirm, p_admin_only: input.adminOnly, p_allow_comments: input.allowComments,
  });
}

/** 글 지우기. 더는 쓰는 글이 없는 사진의 경로를 돌려준다(호출자가 저장소에서 치운다). */
export async function deleteBoardPost(postId: string): Promise<string[]> {
  const result = await call<{ photo_paths: string[] }>('delete_board_post', { p_post_id: postId });
  return result?.photo_paths ?? [];
}

/** 숨기기·되돌리기(사장·점장). */
export async function setBoardPostHidden(postId: string, hidden: boolean): Promise<void> {
  await call<null>('set_board_post_hidden', { p_post_id: postId, p_hidden: hidden });
}

/** 서버에는 사람과 '@' 위치(코드 포인트)만 보낸다. 이름은 서버가 그 매장 표시 이름으로 다시 찾아 맞춰 본다. */
function mentionArgs(mentions: readonly BoardMentionInput[]): BoardMentionInput[] {
  return mentions.map(({ user_id, start }) => ({ user_id, start }));
}

/**
 * 댓글·답글. commentId는 앱이 만든다: 응답을 못 받아 다시 보내도 한 번만 남는다.
 * 태그가 없으면 p_mentions 칸을 보내지 않는다(태그 기능 전 서버에서도 그대로 된다).
 */
export async function createBoardComment(
  commentId: string, postId: string, body: string, replyTo: string | null, mentions: readonly BoardMentionInput[] = [],
): Promise<void> {
  await call<{ id: string; reused: boolean }>('create_board_comment', {
    p_id: commentId, p_post_id: postId, p_body: body, p_reply_to: replyTo,
    ...(mentions.length ? { p_mentions: mentionArgs(mentions) } : {}),
  });
}

/**
 * 댓글 고치기. 태그가 없으면 p_mentions 칸을 보내지 않는다(태그 기능 전 서버에서도 그대로 된다).
 * 그때 서버는 본문에서 '@이름' 자리가 사라진 태그만 뗀다 — 고칠 때 남은 사람 태그는 늘 mentions에 들어 있으므로 알림은 같다
 * (다른 태그 없이 '@탈퇴한 사용자'만 남은 댓글은 그 색 표시가 그대로 남는다).
 */
export async function updateBoardComment(commentId: string, body: string, mentions: readonly BoardMentionInput[] = []): Promise<void> {
  await call<null>('update_board_comment', {
    p_comment_id: commentId, p_body: body, ...(mentions.length ? { p_mentions: mentionArgs(mentions) } : {}),
  });
}

/** 댓글에서 부를 수 있는 사람(그 글을 볼 수 있는 지금 매장 사람, 나 제외, 이름순). */
export async function listBoardMentionCandidates(postId: string): Promise<BoardMentionCandidate[]> {
  return (await call<BoardMentionCandidate[] | null>('list_board_mention_candidates', { p_post_id: postId })) ?? [];
}

/** 글(commentId null)·댓글 신고. 같은 대상을 이미 신고했으면 reused가 true다(서버는 아무것도 바꾸지 않는다). */
export function reportBoardContent(
  postId: string, commentId: string | null, reason: BoardReportReason, detail: string,
): Promise<{ reused: boolean }> {
  return call<{ reused: boolean }>('report_board_content', {
    p_post_id: postId, p_comment_id: commentId, p_reason: reason, p_detail: detail.trim() || null,
  });
}

/** 운영자가 내 계정의 게시판 쓰기를 막았는지. */
export function getBoardWriteBlock(): Promise<BoardWriteBlock> {
  return call<BoardWriteBlock>('get_board_write_block', {});
}

export async function deleteBoardComment(commentId: string): Promise<void> {
  await call<null>('delete_board_comment', { p_comment_id: commentId });
}

export async function setBoardCommentHidden(commentId: string, hidden: boolean): Promise<void> {
  await call<null>('set_board_comment_hidden', { p_comment_id: commentId, p_hidden: hidden });
}

/**
 * 방금 올린 글·댓글의 알림을 휴대폰 푸시로 내보내 달라고 서버에 알린다(Edge Function board-push).
 * 누구에게 무엇을 보낼지는 서버가 정한다. 실패해도 글·댓글은 이미 저장됐으므로 던지지 않는다.
 */
export async function requestBoardPush(target: { postIds: readonly string[] } | { commentId: string }): Promise<void> {
  try {
    const body = 'commentId' in target ? { commentId: target.commentId } : { postIds: [...target.postIds] };
    await supabase.functions.invoke('board-push', { body });
  } catch { /* 앱 안 알림과 배지는 그대로 남는다. */ }
}
