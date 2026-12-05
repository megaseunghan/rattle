// 대타 요청·수락과 급여 정정 확인 요청에서 생긴 알림을 휴대폰 푸시로 내보낸다.
// 앱이 대타 신청·수락(또는 정정 확인 요청)을 저장한 직후에 부른다. 발송에 실패해도 저장은 이미 끝난 일이라 되돌리지 않는다.
// 무엇을 누구에게 보낼지는 서버가 정한다(claim_schedule_push / claim_pay_reduction_push):
// 호출한 본인이 행동한 요청의 알림만, 한 번만. 받는 사람·제목·본문은 요청에서 받지 않는다.

export interface PushRow {
  notification_id: string;
  token: string;
  title: string;
  body: string;
  store_id: string;
  store_name: string;
  kind: string;
}

export type SchedulePushTarget =
  | { type: 'cover'; coverRequestId: string }
  | { type: 'pay_reduction'; payReductionId: string };

export interface SchedulePushData {
  type: 'schedule';
  kind: string;
  storeId: string;
  coverRequestId: string | null;
  payReductionId: string | null;
}

export interface ExpoMessage {
  to: string;
  title: string;
  body: string;
  subtitle: string;
  sound: 'default';
  channelId: string;
  data: SchedulePushData;
}

export interface ExpoTicket {
  status: 'ok' | 'error';
  details?: { error?: string };
}

/** 서버 함수가 '이 요청에 대해 보낼 권한이 없다'(42501)고 답했을 때 claim이 던진다. */
export class PushForbiddenError extends Error {
  constructor() { super('push_forbidden'); this.name = 'PushForbiddenError'; }
}

interface Dependencies {
  /** 호출자의 사용자 ID. 로그인하지 않았으면 null. */
  authorize(authorization: string): Promise<string | null>;
  /** 보낼 알림 줄을 한 번만 가져간다. 권한이 없으면 PushForbiddenError를 던진다. */
  claim(actor: string, target: SchedulePushTarget): Promise<PushRow[]>;
  /** Expo 푸시 서버에 한 묶음(최대 100건)을 보내고, 보낸 순서대로 결과를 돌려준다. */
  send(messages: ExpoMessage[]): Promise<ExpoTicket[]>;
  /** 더는 받지 못하는 기기의 토큰을 지운다. */
  prune(tokens: string[]): Promise<void>;
}

/** Android 알림 채널 ID. 앱(lib/push)이 같은 ID의 채널을 만들어야 Android에서 보인다. */
export const SCHEDULE_PUSH_CHANNEL = 'schedule';
const CHUNK = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Cache-Control': 'no-store',
};
const reply = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers });

/** 대타 요청 id 또는 급여 정정 확인 id 중 정확히 하나만 받는다. 그 밖의 칸(받는 사람·문구 등)이 있으면 거절한다. */
export function parseTarget(input: unknown): SchedulePushTarget | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  const keys = Object.keys(input);
  if (keys.length !== 1) return null;
  const { coverRequestId, payReductionId } = input as { coverRequestId?: unknown; payReductionId?: unknown };
  if (keys[0] === 'coverRequestId' && typeof coverRequestId === 'string' && UUID.test(coverRequestId)) {
    return { type: 'cover', coverRequestId: coverRequestId.toLowerCase() };
  }
  if (keys[0] === 'payReductionId' && typeof payReductionId === 'string' && UUID.test(payReductionId)) {
    return { type: 'pay_reduction', payReductionId: payReductionId.toLowerCase() };
  }
  return null;
}

function toMessage(row: PushRow, target: SchedulePushTarget): ExpoMessage {
  return {
    to: row.token, title: row.title, body: row.body, subtitle: row.store_name, sound: 'default', channelId: SCHEDULE_PUSH_CHANNEL,
    data: {
      type: 'schedule', kind: row.kind, storeId: row.store_id,
      coverRequestId: target.type === 'cover' ? target.coverRequestId : null,
      payReductionId: target.type === 'pay_reduction' ? target.payReductionId : null,
    },
  };
}

export function createSchedulePushHandler(deps: Dependencies) {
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
      rows = await deps.claim(actor, target);
    } catch (error) {
      if (error instanceof PushForbiddenError) return reply(403, { code: 'PUSH_FORBIDDEN' });
      return reply(503, { code: 'PUSH_UNAVAILABLE' });
    }

    let sent = 0;
    let failed = 0;
    const dead: string[] = [];
    for (let start = 0; start < rows.length; start += CHUNK) {
      const chunk = rows.slice(start, start + CHUNK);
      try {
        const tickets = await deps.send(chunk.map(row => toMessage(row, target)));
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
