/** @jest-environment node */
import { createBoardPushHandler, type PushRow } from '../../supabase/functions/board-push/handler';

const authorize = jest.fn();
const claim = jest.fn();
const send = jest.fn();
const prune = jest.fn();
const handler = createBoardPushHandler({ authorize, claim, send, prune });

const POST_A = '11111111-1111-4111-8111-111111111111';
const POST_B = '22222222-2222-4222-8222-222222222222';
const COMMENT = '33333333-3333-4333-8333-333333333333';

function request(body: unknown, init: { method?: string; authorization?: string | null } = {}): Request {
  const authorization = init.authorization === undefined ? 'Bearer user-jwt' : init.authorization;
  return new Request('https://example.test/board-push', {
    method: init.method ?? 'POST',
    headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) },
    body: init.method === 'OPTIONS' || init.method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}
function row(index: number, overrides: Partial<PushRow> = {}): PushRow {
  return {
    notification_id: `n${index}`, token: `ExponentPushToken[t${index}]`, title: '새 공지가 올라왔어요', body: '영업시간 변경',
    store_id: 'store-1', store_name: '본점', post_id: POST_A, comment_id: null, kind: 'board_notice', ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  authorize.mockResolvedValue('actor-1');
  claim.mockResolvedValue([]);
  send.mockImplementation(async (messages: unknown[]) => messages.map(() => ({ status: 'ok' })));
  prune.mockResolvedValue(undefined);
});

test('로그인 정보가 없으면 아무것도 하지 않고 거절한다', async () => {
  const response = await handler(request({ postIds: [POST_A] }, { authorization: null }));
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ code: 'AUTH_REQUIRED' });
  expect(authorize).not.toHaveBeenCalled();
  expect(claim).not.toHaveBeenCalled();
});

test('토큰이 유효하지 않으면 거절한다', async () => {
  authorize.mockResolvedValue(null);
  const response = await handler(request({ postIds: [POST_A] }));
  expect(response.status).toBe(401);
  expect(claim).not.toHaveBeenCalled();
});

test.each([
  ['본문이 JSON이 아님', 'not-json'],
  ['대상 없음', {}],
  ['글 ID가 UUID가 아님', { postIds: ['abc'] }],
  ['글 ID가 빈 배열', { postIds: [] }],
  ['글이 21건', { postIds: Array.from({ length: 21 }, () => POST_A) }],
  ['글과 댓글을 같이 보냄', { postIds: [POST_A], commentId: COMMENT }],
  ['댓글 ID가 UUID가 아님', { commentId: 'abc' }],
])('잘못된 요청은 거절한다: %s', async (_label, body) => {
  const response = await handler(request(body));
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ code: 'INVALID_REQUEST' });
  expect(claim).not.toHaveBeenCalled();
});

test('POST가 아니면 거절하고, 사전 요청(OPTIONS)에는 빈 응답을 준다', async () => {
  expect((await handler(request(null, { method: 'GET' }))).status).toBe(405);
  expect((await handler(request(null, { method: 'OPTIONS' }))).status).toBe(204);
});

test('받는 사람과 문구는 서버가 정한 것만 쓴다(요청에 섞어 보내도 무시)', async () => {
  claim.mockResolvedValue([row(1), row(2, { post_id: POST_B, store_id: 'store-2', store_name: '2호점' })]);
  const response = await handler(request({ postIds: [POST_A, POST_B, POST_A], to: 'ExponentPushToken[attacker]', title: '가짜' }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ sent: 2, failed: 0 });
  expect(claim).toHaveBeenCalledWith('actor-1', [POST_A, POST_B], null);
  expect(send).toHaveBeenCalledWith([
    { to: 'ExponentPushToken[t1]', title: '새 공지가 올라왔어요', body: '영업시간 변경', subtitle: '본점', sound: 'default', channelId: 'board',
      data: { type: 'board', storeId: 'store-1', postId: POST_A, commentId: null } },
    { to: 'ExponentPushToken[t2]', title: '새 공지가 올라왔어요', body: '영업시간 변경', subtitle: '2호점', sound: 'default', channelId: 'board',
      data: { type: 'board', storeId: 'store-2', postId: POST_B, commentId: null } },
  ]);
});

test('댓글 한 건의 알림을 보낸다', async () => {
  claim.mockResolvedValue([row(1, { comment_id: COMMENT, kind: 'board_comment', title: '직원님이 댓글을 남겼어요', body: '확인했어요' })]);
  const response = await handler(request({ commentId: COMMENT }));
  expect(await response.json()).toEqual({ sent: 1, failed: 0 });
  expect(claim).toHaveBeenCalledWith('actor-1', [], COMMENT);
  expect(send.mock.calls[0][0][0].data).toEqual({ type: 'board', storeId: 'store-1', postId: POST_A, commentId: COMMENT });
});

test('보낼 것이 없으면 Expo를 부르지 않는다', async () => {
  const response = await handler(request({ postIds: [POST_A] }));
  expect(await response.json()).toEqual({ sent: 0, failed: 0 });
  expect(send).not.toHaveBeenCalled();
  expect(prune).not.toHaveBeenCalled();
});

test('더는 받지 못하는 기기의 토큰만 정리한다', async () => {
  claim.mockResolvedValue([row(1), row(2), row(3)]);
  send.mockResolvedValue([
    { status: 'ok' },
    { status: 'error', details: { error: 'DeviceNotRegistered' } },
    { status: 'error', details: { error: 'MessageRateExceeded' } },
  ]);
  const response = await handler(request({ postIds: [POST_A] }));
  expect(await response.json()).toEqual({ sent: 1, failed: 2 });
  expect(prune).toHaveBeenCalledWith(['ExponentPushToken[t2]']);
});

test('100건씩 나눠 보내고, 한 묶음이 실패해도 나머지는 보낸다', async () => {
  claim.mockResolvedValue(Array.from({ length: 230 }, (_, index) => row(index)));
  send.mockImplementationOnce(async (messages: unknown[]) => messages.map(() => ({ status: 'ok' })))
    .mockRejectedValueOnce(new Error('network'))
    .mockImplementationOnce(async (messages: unknown[]) => messages.map(() => ({ status: 'ok' })));
  const response = await handler(request({ postIds: [POST_A] }));
  expect(send.mock.calls.map(call => call[0].length)).toEqual([100, 100, 30]);
  expect(await response.json()).toEqual({ sent: 130, failed: 100 });
});

test('Expo가 결과를 덜 돌려주면 빠진 건은 실패로 센다', async () => {
  claim.mockResolvedValue([row(1), row(2)]);
  send.mockResolvedValue([{ status: 'ok' }]);
  expect(await (await handler(request({ postIds: [POST_A] }))).json()).toEqual({ sent: 1, failed: 1 });
});

test('토큰 정리가 실패해도 발송 결과는 그대로 돌려준다', async () => {
  claim.mockResolvedValue([row(1)]);
  send.mockResolvedValue([{ status: 'error', details: { error: 'DeviceNotRegistered' } }]);
  prune.mockRejectedValue(new Error('db'));
  const response = await handler(request({ postIds: [POST_A] }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ sent: 0, failed: 1 });
});

test('알림을 가져오지 못하면 고정 코드만 돌려준다(내부 오류 문구 없음)', async () => {
  claim.mockRejectedValue(new Error('relation "notifications" does not exist'));
  const response = await handler(request({ postIds: [POST_A] }));
  expect(response.status).toBe(503);
  expect(await response.text()).toBe(JSON.stringify({ code: 'PUSH_UNAVAILABLE' }));
  expect(send).not.toHaveBeenCalled();
});
