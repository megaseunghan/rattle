/** @jest-environment node */
import { createHmac } from 'node:crypto';
import { createPhotoCleanupHandler, verifyCleanupSignature } from '../../supabase/functions/photo-cleanup/handler';

const claim = jest.fn();
const remove = jest.fn();
const finish = jest.fn();
const handler = createPhotoCleanupHandler({ token: 'qa-token', claim, remove, finish });

const SET = '11111111-1111-4111-8111-111111111111';
const photo = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const board = (n: number) => ({ bucket_id: 'board-photos', path: `${SET}/${photo(n)}.jpg` });
const faq = (n: number) => ({ bucket_id: 'faq-photos', path: `${photo(n)}.jpg` });
const avatar = (n: number) => ({ bucket_id: 'avatars', path: `${photo(n)}.jpg` });

function request(init: { method?: string; token?: string | null } = {}): Request {
  const token = init.token === undefined ? 'qa-token' : init.token;
  return new Request('https://example.test/photo-cleanup', {
    method: init.method ?? 'POST',
    headers: token ? { 'x-photo-cleanup-token': token } : {},
    body: (init.method ?? 'POST') === 'POST' ? '{}' : undefined,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  claim.mockResolvedValue([]);
  remove.mockImplementation(async (_bucket: string, paths: string[]) => paths.length);
  finish.mockResolvedValue(undefined);
});

describe('verifyCleanupSignature', () => {
  const SECRET = 'qa-secret';
  const NOW = 1_800_000_000_000;
  const sign = (issued: number, prefix = 'photo-cleanup:', secret = SECRET) =>
    `${issued}.${createHmac('sha256', secret).update(prefix + issued).digest('hex')}`;
  const nowSeconds = NOW / 1000;

  test('지금 만든 서명은 통과한다', async () => {
    expect(await verifyCleanupSignature(sign(nowSeconds), SECRET, NOW)).toBe(true);
  });
  test('60초까지는 통과하고 61초 지나면 거절한다', async () => {
    expect(await verifyCleanupSignature(sign(nowSeconds - 60), SECRET, NOW)).toBe(true);
    expect(await verifyCleanupSignature(sign(nowSeconds - 61), SECRET, NOW)).toBe(false);
  });
  test('미래 5초까지는 통과하고 6초면 거절한다', async () => {
    expect(await verifyCleanupSignature(sign(nowSeconds + 5), SECRET, NOW)).toBe(true);
    expect(await verifyCleanupSignature(sign(nowSeconds + 6), SECRET, NOW)).toBe(false);
  });
  test('증빙 파기 앞말로 만든 서명은 거절한다', async () => {
    expect(await verifyCleanupSignature(sign(nowSeconds, 'evidence-purge:'), SECRET, NOW)).toBe(false);
  });
  test('다른 키로 만든 서명은 거절한다', async () => {
    expect(await verifyCleanupSignature(sign(nowSeconds, 'photo-cleanup:', 'other'), SECRET, NOW)).toBe(false);
  });
  test.each([
    ['빈 값', ''],
    ['점 없음', 'abc'],
    ['초가 9자리', `180000000.${'a'.repeat(64)}`],
    ['서명이 63자리', `${nowSeconds}.${'a'.repeat(63)}`],
    ['서명에 대문자', `${nowSeconds}.${'A'.repeat(64)}`],
    ['뒤에 군더더기', `${sign(nowSeconds)}x`],
  ])('형식이 틀리면 거절한다: %s', async (_label, token) => {
    expect(await verifyCleanupSignature(token, SECRET, NOW)).toBe(false);
  });
  test('서명 키가 없으면 거절한다', async () => {
    expect(await verifyCleanupSignature(sign(nowSeconds), undefined, NOW)).toBe(false);
    expect(await verifyCleanupSignature(sign(nowSeconds), '', NOW)).toBe(false);
  });
});

test('POST가 아니면 405', async () => {
  const response = await handler(request({ method: 'GET' }));
  expect(response.status).toBe(405);
  expect(await response.json()).toEqual({ code: 'METHOD_NOT_ALLOWED' });
  expect(claim).not.toHaveBeenCalled();
});

test.each([
  ['헤더 없음', null],
  ['틀린 토큰', 'wrong'],
])('인증 실패면 아무것도 하지 않고 401: %s', async (_label, token) => {
  const response = await handler(request({ token }));
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ code: 'AUTH_REQUIRED' });
  expect(claim).not.toHaveBeenCalled();
  expect(finish).not.toHaveBeenCalled();
});

test('서명 확인이 던지면 401', async () => {
  const verifying = createPhotoCleanupHandler({ verify: jest.fn().mockRejectedValue(Error('boom')), claim, remove, finish });
  expect((await verifying(request())).status).toBe(401);
  expect(claim).not.toHaveBeenCalled();
});

test('claim이 실패하면 503이고 오류 원문을 내보내지 않는다', async () => {
  claim.mockRejectedValue(Error('secret detail'));
  const response = await handler(request());
  expect(response.status).toBe(503);
  const text = await response.text();
  expect(JSON.parse(text)).toEqual({ code: 'CLEANUP_UNAVAILABLE' });
  expect(text).not.toContain('secret detail');
  expect(remove).not.toHaveBeenCalled();
  expect(finish).not.toHaveBeenCalled();
});

test('claim이 배열이 아니면 503', async () => {
  claim.mockResolvedValue(null);
  expect((await handler(request())).status).toBe(503);
});

test('버킷별로 지우고 개수를 모아 200으로 답한다', async () => {
  claim.mockResolvedValue([avatar(1), board(2), board(3), faq(4)]);
  const response = await handler(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ claimed: 4, removed: 4, failed: 0 });
  expect(remove.mock.calls).toEqual([
    ['avatars', [avatar(1).path]],
    ['board-photos', [board(2).path, board(3).path]],
    ['faq-photos', [faq(4).path]],
  ]);
  expect(finish).toHaveBeenCalledWith(4, 4, 0);
});

test('허용하지 않은 버킷·모양이 다른 경로는 지우지 않고 실패로 센다', async () => {
  claim.mockResolvedValue([
    { bucket_id: 'transaction-evidence', path: `${SET}/${photo(1)}/image.jpg` },
    { bucket_id: 'recipe-photos', path: `${photo(2)}.jpg` },
    { bucket_id: 'board-photos', path: `${photo(3)}.jpg` },
    { bucket_id: 'avatars', path: `${SET}/${photo(4)}.jpg` },
    { bucket_id: 'avatars', path: '' },
    { bucket_id: 'toString', path: `${photo(5)}.jpg` },
    null,
    board(6),
  ]);
  const response = await handler(request());
  expect(await response.json()).toEqual({ claimed: 8, removed: 1, failed: 7 });
  expect(remove.mock.calls).toEqual([['board-photos', [board(6).path]]]);
  expect(finish).toHaveBeenCalledWith(8, 1, 7);
});

test('한 버킷이 100개를 넘으면 100개씩 나눠 지운다', async () => {
  const rows = Array.from({ length: 250 }, (_, i) => board(i + 1));
  claim.mockResolvedValue(rows);
  const response = await handler(request());
  expect(await response.json()).toEqual({ claimed: 250, removed: 250, failed: 0 });
  expect(remove.mock.calls.map(([bucket, paths]) => [bucket, paths.length])).toEqual([
    ['board-photos', 100], ['board-photos', 100], ['board-photos', 50],
  ]);
  expect(remove.mock.calls[1][1][0]).toBe(rows[100].path);
});

test('한 묶음이 실패해도 나머지 묶음과 다른 버킷은 계속 지운다', async () => {
  claim.mockResolvedValue([...Array.from({ length: 150 }, (_, i) => board(i + 1)), faq(900)]);
  remove.mockImplementation(async (bucket: string, paths: string[]) => {
    if (bucket === 'board-photos' && paths.length === 100) throw Error('storage down');
    return paths.length;
  });
  const response = await handler(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ claimed: 151, removed: 51, failed: 100 });
  expect(remove).toHaveBeenCalledTimes(3);
  expect(finish).toHaveBeenCalledWith(151, 51, 100);
});

test('Storage가 일부만 지웠다고 하면 나머지는 실패로 센다', async () => {
  claim.mockResolvedValue([board(1), board(2), board(3)]);
  remove.mockResolvedValue(1);
  expect(await (await handler(request())).json()).toEqual({ claimed: 3, removed: 1, failed: 2 });
});

test('finish가 실패해도 200으로 답한다', async () => {
  claim.mockResolvedValue([avatar(1)]);
  finish.mockRejectedValue(Error('db down'));
  const response = await handler(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ claimed: 1, removed: 1, failed: 0 });
});

test('지울 것이 없어도 finish를 부른다', async () => {
  const response = await handler(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ claimed: 0, removed: 0, failed: 0 });
  expect(remove).not.toHaveBeenCalled();
  expect(finish).toHaveBeenCalledWith(0, 0, 0);
});
