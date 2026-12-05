// 게시판 글·댓글에서 생긴 알림을 휴대폰 푸시로 내보낸다.
// 앱이 글·댓글을 저장한 직후에 부른다. 발송에 실패해도 글 저장은 이미 끝난 일이라 되돌리지 않는다.
// 무엇을 누구에게 보낼지는 서버(claim_board_push)가 정한다: 호출한 본인이 쓴 글·댓글의 알림만, 한 번만.

export interface PushRow {
  notification_id: string;
  token: string;
  title: string;
  body: string;
  store_id: string;
  store_name: string;
  post_id: string | null;
  comment_id: string | null;
  kind: string;
}

export interface ExpoMessage {
  to: string;
  title: string;
  body: string;
  subtitle: string;
  sound: 'default';
  channelId: string;
  data: { type: 'board'; storeId: string; postId: string | null; commentId: string | null };
}

export interface ExpoTicket {
  status: 'ok' | 'error';
  details?: { error?: string };
}

interface Dependencies {
  /** 호출자의 사용자 ID. 로그인하지 않았으면 null. */
  authorize(authorization: string): Promise<string | null>;
  claim(actor: string, postIds: string[], commentId: string | null): Promise<PushRow[]>;
  /** Expo 푸시 서버에 한 묶음(최대 100건)을 보내고, 보낸 순서대로 결과를 돌려준다. */
  send(messages: ExpoMessage[]): Promise<ExpoTicket[]>;
  /** 더는 받지 못하는 기기의 토큰을 지운다. */
  prune(tokens: string[]): Promise<void>;
}

export const BOARD_PUSH_CHANNEL = 'board';
const CHUNK = 100;
const MAX_POSTS = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Cache-Control': 'no-store',
};
const reply = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers });

type Target = { postIds: string[]; commentId: string | null };

/** 글 여러 건 또는 댓글 한 건 중 하나만 받는다. 그 밖의 값(받는 사람·문구 등)은 받지 않는다. */
function parseTarget(input: unknown): Target | null {
  if (typeof input !== 'object' || input === null) return null;
  const { postIds, commentId } = input as { postIds?: unknown; commentId?: unknown };
  if (commentId !== undefined) {
    if (postIds !== undefined || typeof commentId !== 'string' || !UUID.test(commentId)) return null;
    return { postIds: [], commentId };
  }
  if (!Array.isArray(postIds) || postIds.length < 1 || postIds.length > MAX_POSTS) return null;
  if (!postIds.every((id): id is string => typeof id === 'string' && UUID.test(id))) return null;
  return { postIds: [...new Set(postIds)], commentId: null };
}

function toMessage(row: PushRow): ExpoMessage {
  return {
    to: row.token, title: row.title, body: row.body, subtitle: row.store_name, sound: 'default', channelId: BOARD_PUSH_CHANNEL,
    data: { type: 'board', storeId: row.store_id, postId: row.post_id, commentId: row.comment_id },
  };
}

export function createBoardPushHandler(deps: Dependencies) {
  return async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (req.method !== 'POST') return reply(405, { code: 'METHOD_NOT_ALLOWED' });
    const authorization = req.headers.get('Authorization');
    if (!authorization?.startsWith('Bearer ')) return reply(401, { code: 'AUTH_REQUIRED' });

    let input: unknown;
    try { input = await req.json(); } catch { return reply(400, { code: 'INVALID_REQUEST' }); }
    const target = parseTarget(input);
    if (!target) return reply(400, { code: 'INVALID_REQUEST' });

    let rows: PushRow[];
    try {
      const actor = await deps.authorize(authorization);
      if (!actor) return reply(401, { code: 'AUTH_REQUIRED' });
      rows = await deps.claim(actor, target.postIds, target.commentId);
    } catch { return reply(503, { code: 'PUSH_UNAVAILABLE' }); }

    let sent = 0;
    let failed = 0;
    const dead: string[] = [];
    for (let start = 0; start < rows.length; start += CHUNK) {
      const chunk = rows.slice(start, start + CHUNK);
      try {
        const tickets = await deps.send(chunk.map(toMessage));
        chunk.forEach((row, index) => {
          const ticket = tickets[index];
          if (ticket?.status === 'ok') { sent += 1; return; }
          failed += 1;
          if (ticket?.details?.error === 'DeviceNotRegistered') dead.push(row.token);
        });
      } catch { failed += chunk.length; }
    }
    // 토큰 정리는 덤이다. 실패해도 다음 발송 때 다시 걸러진다.
    if (dead.length) { try { await deps.prune(dead); } catch { /* 다음 발송 때 다시 정리한다 */ } }
    return reply(200, { sent, failed });
  };
}
