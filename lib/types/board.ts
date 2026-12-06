/**
 * 매장 게시판(S57~S59) 타입. 서버 RPC(20261205150000_store_board.sql)가 돌려주는 JSON 모양 그대로다.
 * 통합 계획: 게시판이 자리 잡으면 types/index.ts로 옮긴다(지금은 types/index.ts 소유자가 따로 있어 여기 둔다).
 */
export type BoardKind = 'notice' | 'change' | 'suggest' | 'free';
export type BoardRole = 'owner' | 'manager' | 'employee' | 'part_timer';
export type BoardAudience = 'all' | 'staff' | 'part_timer';
/** 목록 탭. 'all'은 종류로 거르지 않는다. */
export type BoardFilter = 'all' | BoardKind;

export interface BoardPostSummary {
  id: string;
  store_id: string;
  kind: BoardKind;
  title: string;
  author_id: string | null;
  author_name: string;
  author_role: BoardRole;
  audience: BoardAudience;
  is_pinned: boolean;
  must_confirm: boolean;
  admin_only: boolean;
  allow_comments: boolean;
  hidden: boolean;
  created_at: string;
  edited_at: string | null;
  is_mine: boolean;
  is_read: boolean;
  confirmed_at: string | null;
  /** 내가 '확인했어요'를 눌러야 하는 공지인지(받는 사람이고 아직 안 누름). */
  needs_confirm: boolean;
  photo_count: number;
  first_photo_path: string | null;
  comment_count: number;
}

export interface BoardPage {
  /** 맨 위 고정 공지(첫 쪽에만 온다). */
  pinned: BoardPostSummary[];
  posts: BoardPostSummary[];
  has_more: boolean;
  role: BoardRole;
}

export interface BoardSummary {
  /** 최근 30일 안에 올라온, 내가 아직 안 읽은 글 수(내 글·숨긴 글 제외). */
  unread_count: number;
  /** 내가 아직 '확인했어요'를 안 누른 꼭 확인 공지. */
  must_confirm: { id: string; title: string; created_at: string }[];
}

export interface BoardPhoto { id: string; path: string }

interface BoardCommentBase {
  id: string;
  created_at: string;
}
/** 댓글 본문 안 '@이름' 태그. start는 본문에서 '@'의 0부터 세는 글자(코드 포인트) 위치다. 탈퇴한 사람은 user_id null. */
export interface BoardCommentMention {
  user_id: string | null;
  name: string;
  start: number;
}
export interface BoardVisibleComment extends BoardCommentBase {
  state: 'visible';
  author_id: string | null;
  author_name: string;
  author_role: BoardRole;
  body: string;
  /** 답글의 답글이면 답한 사람 이름('@이름'으로 보인다). */
  mention_name: string | null;
  edited_at: string | null;
  /** 숨긴 댓글(글쓴이·사장·점장에게만 온다). */
  hidden: boolean;
  is_mine: boolean;
  can_edit: boolean;
  can_delete: boolean;
  can_hide: boolean;
  /** 본문 안 태그(start 오름차순). 태그 기능 전 서버 응답에는 없다. */
  mentions?: BoardCommentMention[];
}
/** 맨 위 댓글. 지웠거나 남이 숨긴 댓글은 답글이 있을 때만 자리(state)만 온다. */
export type BoardThread =
  | (BoardVisibleComment & { replies: BoardVisibleComment[] })
  | (BoardCommentBase & { state: 'deleted' | 'hidden'; replies: BoardVisibleComment[] });

export interface BoardReadersCount { total: number; read: number; confirmed: number }

export interface BoardPostDetail extends BoardPostSummary {
  body: string;
  photos: BoardPhoto[];
  comments: BoardThread[];
  can_edit: boolean;
  can_delete: boolean;
  can_hide: boolean;
  can_comment: boolean;
  /** 공지를 보는 사장·점장에게만 온다. */
  readers: BoardReadersCount | null;
  role: BoardRole;
}

export interface BoardReader {
  user_id: string;
  name: string;
  role: BoardRole;
  read_at: string | null;
  confirmed_at: string | null;
}

/** 글쓰기·고치기 입력. 공지·건의가 아닌 글의 공지·건의 옵션은 서버가 무시한다. */
export interface BoardPostInput {
  kind: BoardKind;
  title: string;
  body: string;
  audience: BoardAudience;
  isPinned: boolean;
  mustConfirm: boolean;
  adminOnly: boolean;
  allowComments: boolean;
}

/** 댓글에서 부를 수 있는 사람(그 글을 볼 수 있는 지금 매장 사람, 나 제외). */
export interface BoardMentionCandidate {
  user_id: string;
  name: string;
  role: BoardRole;
}

/** 서버로 보내는 태그: 사람과 본문 안 '@' 글자(코드 포인트) 위치. 이름은 서버가 다시 찾는다. */
export interface BoardMentionInput {
  user_id: string;
  start: number;
}

export type BoardReportReason = 'abuse' | 'privacy' | 'spam' | 'other';

/** 운영자가 막은 계정인지(게시판 글·댓글 쓰기). until이 없으면 풀 때까지다. */
export interface BoardWriteBlock {
  blocked: boolean;
  until: string | null;
}

export const BOARD_KIND_LABELS: Record<BoardKind, string> = { notice: '공지', change: '매장 변경', suggest: '건의', free: '자유' };
export const BOARD_ROLE_LABELS: Record<BoardRole, string> = { owner: '사장', manager: '점장', employee: '직원', part_timer: '파트타이머' };
export const BOARD_AUDIENCE_LABELS: Record<BoardAudience, string> = { all: '모두', staff: '직원만', part_timer: '파트타이머만' };

export const BOARD_TITLE_MAX = 60;
export const BOARD_BODY_MAX = 4000;
export const BOARD_COMMENT_MAX = 1000;
export const BOARD_PHOTO_MAX = 10;
/** 한 댓글에서 부를 수 있는 사람 수. */
export const BOARD_MENTION_MAX = 10;
export const BOARD_REPORT_REASON_LABELS: Record<BoardReportReason, string> = {
  abuse: '욕설·괴롭힘', privacy: '개인정보 노출', spam: '스팸·광고', other: '기타',
};
export const BOARD_REPORT_DETAIL_MAX = 300;
