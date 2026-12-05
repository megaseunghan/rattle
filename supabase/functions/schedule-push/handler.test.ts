// Deno 전용 단위 검사(deno test). 외부 호출 없음: 인증·집기·발송·정리를 모두 가짜로 주입한다.
import {
  createSchedulePushHandler, parseTarget, PushForbiddenError, SCHEDULE_PUSH_CHANNEL,
  type ExpoMessage, type ExpoTicket, type PushRow, type SchedulePushTarget,
} from './handler.ts';

const COVER = '11111111-1111-4111-8111-111111111111';
const PAY = '22222222-2222-4222-8222-222222222222';
const ACTOR = '33333333-3333-4333-8333-333333333333';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
const same = (a: unknown, b: unknown, message: string) => assert(JSON.stringify(a) === JSON.stringify(b), message);

const row = (n: number, kind = 'cover_requested'): PushRow => ({
  notification_id: `n${n}`, token: `ExponentPushToken[t${n}]`, title: '제목', body: '본문', store_id: 's1', store_name: 'QA 매장', kind,
});

interface Options {
  actor?: string | null;
  rows?: PushRow[];
  claimError?: Error;
  tickets?: (messages: ExpoMessage[]) => ExpoTicket[];
  sendError?: boolean;
}
function fixture(options: Options = {}) {
  const calls = { claims: [] as Array<[string, SchedulePushTarget]>, sent: [] as ExpoMessage[][], pruned: [] as string[][] };
  const handler = createSchedulePushHandler({
    authorize: () => Promise.resolve(options.actor === undefined ? ACTOR : options.actor),
    claim: (actor, target) => {
      calls.claims.push([actor, target]);
      return options.claimError ? Promise.reject(options.claimError) : Promise.resolve(options.rows ?? []);
    },
    send: messages => {
      calls.sent.push(messages);
      if (options.sendError) return Promise.reject(new Error('fixture'));
      return Promise.resolve(options.tickets ? options.tickets(messages) : messages.map(() => ({ status: 'ok' as const })));
    },
    prune: tokens => { calls.pruned.push(tokens); return Promise.resolve(); },
  });
  return { handler, calls };
}
const post = (body: unknown, auth = 'Bearer fixture') => new Request('http://local/schedule-push', {
  method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

Deno.test('입력은 대타 요청 id 또는 정정 id 중 하나만', () => {
  same(parseTarget({ coverRequestId: COVER }), { type: 'cover', coverRequestId: COVER }, 'cover');
  same(parseTarget({ payReductionId: PAY.toUpperCase() }), { type: 'pay_reduction', payReductionId: PAY }, 'pay lowercased');
  for (const bad of [null, [], {}, { coverRequestId: COVER, payReductionId: PAY }, { coverRequestId: 'x' }, { coverRequestId: 1 },
    { coverRequestId: COVER, title: '바꾼 제목' }, { coverRequestId: COVER, recipients: [ACTOR] }, { postIds: [COVER] }]) {
    assert(parseTarget(bad) === null, `rejects ${JSON.stringify(bad)}`);
  }
});

Deno.test('잘못된 요청은 고정 코드로 거절하고 서버를 부르지 않는다', async () => {
  const { handler, calls } = fixture();
  const cases: Array<[Request, number, string]> = [
    [new Request('http://local', { method: 'GET' }), 405, 'METHOD_NOT_ALLOWED'],
    [post({ coverRequestId: COVER }, ''), 401, 'AUTH_REQUIRED'],
    [post('{not json'), 400, 'INVALID_REQUEST'],
    [post({ coverRequestId: COVER, payReductionId: PAY }), 400, 'INVALID_REQUEST'],
    [post({}), 400, 'INVALID_REQUEST'],
  ];
  for (const [req, status, code] of cases) {
    const res = await handler(req);
    assert(res.status === status, `${code} status`);
    same(await res.json(), { code }, `${code} body`);
  }
  assert(calls.claims.length === 0, 'no claim on bad input');
  assert((await handler(new Request('http://local', { method: 'OPTIONS' }))).status === 204, 'preflight');
});

Deno.test('로그인하지 않은 토큰은 401', async () => {
  const { handler, calls } = fixture({ actor: null });
  const res = await handler(post({ coverRequestId: COVER }));
  assert(res.status === 401, 'status');
  same(await res.json(), { code: 'AUTH_REQUIRED' }, 'body');
  assert(calls.claims.length === 0, 'no claim');
});

Deno.test('신청자·수락자가 아니면 403, 서버 오류는 503(원문 없음)', async () => {
  const forbidden = await fixture({ claimError: new PushForbiddenError() }).handler(post({ coverRequestId: COVER }));
  assert(forbidden.status === 403, '403');
  same(await forbidden.json(), { code: 'PUSH_FORBIDDEN' }, 'forbidden body');
  const failed = await fixture({ claimError: new Error('secret detail') }).handler(post({ payReductionId: PAY }));
  assert(failed.status === 503, '503');
  same(await failed.json(), { code: 'PUSH_UNAVAILABLE' }, 'unavailable body has no detail');
});

Deno.test('대타 요청: JWT 사용자로 집고, 서버 문구·채널·자료로 보낸다', async () => {
  const { handler, calls } = fixture({ rows: [row(1), row(2, 'cover_filled')] });
  const res = await handler(post({ coverRequestId: COVER }));
  same(await res.json(), { sent: 2, failed: 0 }, 'result');
  same(calls.claims, [[ACTOR, { type: 'cover', coverRequestId: COVER }]], 'claim with JWT actor');
  const [first, second] = calls.sent[0];
  same(first, { to: 'ExponentPushToken[t1]', title: '제목', body: '본문', subtitle: 'QA 매장', sound: 'default',
    channelId: SCHEDULE_PUSH_CHANNEL, data: { type: 'schedule', kind: 'cover_requested', storeId: 's1', coverRequestId: COVER, payReductionId: null } },
  'message shape');
  assert(second.data.kind === 'cover_filled', 'kind from server row');
});

Deno.test('정정 확인: payReductionId로 집고 자료에 실린다', async () => {
  const { handler, calls } = fixture({ rows: [row(1, 'pay_change_requested')] });
  await handler(post({ payReductionId: PAY }));
  same(calls.claims[0][1], { type: 'pay_reduction', payReductionId: PAY }, 'target');
  same(calls.sent[0][0].data, { type: 'schedule', kind: 'pay_change_requested', storeId: 's1', coverRequestId: null, payReductionId: PAY }, 'data');
});

Deno.test('100건씩 나눠 보내고, 등록 안 된 기기만 정리한다', async () => {
  const rows = Array.from({ length: 150 }, (_, i) => row(i));
  const { handler, calls } = fixture({
    rows,
    tickets: messages => messages.map(m => m.to === 'ExponentPushToken[t3]' ? { status: 'error', details: { error: 'DeviceNotRegistered' } }
      : m.to === 'ExponentPushToken[t4]' ? { status: 'error', details: { error: 'MessageRateExceeded' } } : { status: 'ok' }),
  });
  same(await (await handler(post({ coverRequestId: COVER }))).json(), { sent: 148, failed: 2 }, 'counts');
  same(calls.sent.map(c => c.length), [100, 50], 'chunks');
  same(calls.pruned, [['ExponentPushToken[t3]']], 'prune only dead tokens');
});

Deno.test('발송 실패는 실패로 세고 200으로 끝낸다(저장은 되돌리지 않음)', async () => {
  const { handler } = fixture({ rows: [row(1)], sendError: true });
  const res = await handler(post({ coverRequestId: COVER }));
  assert(res.status === 200, 'status');
  same(await res.json(), { sent: 0, failed: 1 }, 'counts');
});

Deno.test('보낼 줄이 없으면 발송하지 않는다', async () => {
  const { handler, calls } = fixture({ rows: [] });
  same(await (await handler(post({ coverRequestId: COVER }))).json(), { sent: 0, failed: 0 }, 'empty');
  assert(calls.sent.length === 0, 'no send');
});
