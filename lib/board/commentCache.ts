/**
 * 댓글을 저장한 뒤, 서버에서 글을 다시 받기 전에 화면(글 보기 캐시)에 먼저 반영하는 순수 함수들.
 * 다시 받은 글이 오면 그 값으로 덮인다(서버 값이 기준). 모양은 board_comments_json(20261205150000_store_board.sql)을 따른다.
 */
import type { BoardCommentMention, BoardPostDetail, BoardRole, BoardThread, BoardVisibleComment } from '../types/board';

export interface NewBoardComment {
  id: string;
  body: string;
  replyTo: string | null;
  authorId: string;
  createdAt: string;
  /** 보낼 때 계산한 태그(없으면 빈 목록). 다시 받으면 서버 값으로 바뀐다. */
  mentions?: BoardCommentMention[];
}

/** 댓글 묶음이 없는 값(모양이 다른 응답)은 건드리지 않고 다시 받은 값을 기다린다. */
function hasComments(post: BoardPostDetail): boolean {
  return Array.isArray(post.comments);
}

function isAdmin(role: BoardRole): boolean {
  return role === 'owner' || role === 'manager';
}

function visibleComments(post: BoardPostDetail): BoardVisibleComment[] {
  return post.comments.flatMap(thread => [...(thread.state === 'visible' ? [thread] : []), ...thread.replies]);
}

/** 내 이름: 내가 쓴 글·댓글에서 빌려 온다. 없으면 '나'(다시 받으면 서버 이름으로 바뀐다). */
function myName(post: BoardPostDetail): string {
  if (post.is_mine) return post.author_name;
  return visibleComments(post).find(comment => comment.is_mine)?.author_name ?? '나';
}

/** 새 댓글·답글을 붙인다. 답글의 답글이면 같은 묶음 끝에 붙고 '@이름'이 붙는다(서버와 같다). 이미 있으면 그대로 둔다. */
export function withNewComment(post: BoardPostDetail, input: NewBoardComment): BoardPostDetail {
  if (!hasComments(post)) return post;
  if (visibleComments(post).some(comment => comment.id === input.id)) return post;
  const base = {
    id: input.id, state: 'visible' as const, author_id: input.authorId, author_name: myName(post), author_role: post.role,
    body: input.body, created_at: input.createdAt, edited_at: null, hidden: false, is_mine: true,
    can_edit: true, can_delete: true, can_hide: isAdmin(post.role), mentions: input.mentions ?? [],
  };
  if (!input.replyTo) {
    return { ...post, comment_count: post.comment_count + 1, comments: [...post.comments, { ...base, mention_name: null, replies: [] }] };
  }
  const threadIndex = post.comments.findIndex(thread => thread.id === input.replyTo || thread.replies.some(reply => reply.id === input.replyTo));
  // 답할 댓글이 화면에 없으면(그사이 지워짐 등) 붙이지 않고 다시 받은 값을 기다린다.
  if (threadIndex < 0) return post;
  const thread = post.comments[threadIndex];
  const target = thread.replies.find(reply => reply.id === input.replyTo);
  const reply: BoardVisibleComment = { ...base, mention_name: target ? target.author_name : null };
  const comments = post.comments.map((item, index) => index === threadIndex ? { ...item, replies: [...item.replies, reply] } : item);
  return { ...post, comment_count: post.comment_count + 1, comments };
}

function mapComment(post: BoardPostDetail, id: string, change: (comment: BoardVisibleComment) => BoardVisibleComment): BoardPostDetail {
  const comments = post.comments.map((thread): BoardThread => {
    const replies = thread.replies.map(reply => reply.id === id ? change(reply) : reply);
    if (thread.state === 'visible' && thread.id === id) return { ...change(thread), replies };
    return { ...thread, replies };
  });
  return { ...post, comments };
}

function findComment(post: BoardPostDetail, id: string): BoardVisibleComment | undefined {
  return visibleComments(post).find(comment => comment.id === id);
}

/** 고친 본문과 태그를 넣는다. mentions를 넘기지 않으면 예전 태그를 두고(본문과 안 맞는 태그는 그릴 때 무시된다). */
export function withEditedComment(
  post: BoardPostDetail, id: string, body: string, editedAt: string, mentions?: BoardCommentMention[],
): BoardPostDetail {
  if (!hasComments(post)) return post;
  return mapComment(post, id, comment => ({ ...comment, body, edited_at: editedAt, ...(mentions ? { mentions } : {}) }));
}

/** 숨기기·되돌리기(사장·점장). 숨긴 댓글은 댓글 수에서 빠진다. */
export function withCommentHidden(post: BoardPostDetail, id: string, hidden: boolean): BoardPostDetail {
  if (!hasComments(post)) return post;
  const current = findComment(post, id);
  if (!current || current.hidden === hidden) return post;
  const next = mapComment(post, id, comment => ({ ...comment, hidden }));
  return { ...next, comment_count: Math.max(0, post.comment_count + (hidden ? -1 : 1)) };
}

/** 지우기: 답글은 빠지고, 답글이 달린 맨 위 댓글은 '지운 댓글' 자리만 남는다. */
export function withCommentRemoved(post: BoardPostDetail, id: string): BoardPostDetail {
  if (!hasComments(post)) return post;
  const current = findComment(post, id);
  if (!current) return post;
  const comments = post.comments.flatMap((thread): BoardThread[] => {
    if (thread.id === id) return thread.replies.length ? [{ id: thread.id, state: 'deleted', created_at: thread.created_at, replies: thread.replies }] : [];
    if (!thread.replies.some(reply => reply.id === id)) return [thread];
    const replies = thread.replies.filter(reply => reply.id !== id);
    // 자리만 남은 맨 위 댓글은 답글이 없어지면 서버도 보내지 않는다.
    return thread.state !== 'visible' && !replies.length ? [] : [{ ...thread, replies }];
  });
  return { ...post, comments, comment_count: Math.max(0, post.comment_count - (current.hidden ? 0 : 1)) };
}
