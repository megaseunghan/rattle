/** @jest-environment node */
import { createHmac } from 'node:crypto';
import { MAX_ROUNDS, createPhotoCleanupHandler, verifyCleanupSignature } from '../../supabase/functions/photo-cleanup/handler';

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
  jest.resetAllMocks();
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
  claim.mockResolvedValueOnce([avatar(1), board(2), board(3), faq(4)]);
  const response = await handler(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ claimed: 4, removed: 4, failed: 0, rounds: 2 });
  expect(remove.mock.calls).toEqual([
    ['avatars', [avatar(1).path]],
    ['board-photos', [board(2).path, board(3).path]],
    ['faq-photos', [faq(4).path]],
  ]);
  expect(finish).toHaveBeenCalledWith(4, 4, 0);
});

test('허용하지 않은 버킷·모양이 다른 경로는 지우지 않고 실패로 센다', async () => {
  claim.mockResolvedValueOnce([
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
  expect(await response.json()).toEqual({ claimed: 8, removed: 1, failed: 7, rounds: 2 });
  expect(remove.mock.calls).toEqual([['board-photos', [board(6).path]]]);
  expect(finish).toHaveBeenCalledWith(8, 1, 7);
});

test('한 버킷이 100개를 넘으면 100개씩 나눠 지운다', async () => {
  const rows = Array.from({ length: 250 }, (_, i) => board(i + 1));
  claim.mockResolvedValueOnce(rows);
  const response = await handler(request());
  expect(await response.json()).toEqual({ claimed: 250, removed: 250, failed: 0, rounds: 2 });
  expect(remove.mock.calls.map(([bucket, paths]) => [bucket, paths.length])).toEqual([
    ['board-photos', 100], ['board-photos', 100], ['board-photos', 50],
  ]);
  expect(remove.mock.calls[1][1][0]).toBe(rows[100].path);
});

test('한 묶음이 실패해도 나머지 묶음과 다른 버킷은 계속 지운다', async () => {
  claim.mockResolvedValueOnce([...Array.from({ length: 150 }, (_, i) => board(i + 1)), faq(900)]);
  remove.mockImplementation(async (bucket: string, paths: string[]) => {
    if (bucket === 'board-photos' && paths.length === 100) throw Error('storage down');
    return paths.length;
  });
  const response = await handler(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ claimed: 151, removed: 51, failed: 100, rounds: 2 });
  expect(remove).toHaveBeenCalledTimes(3);
  expect(finish).toHaveBeenCalledWith(151, 51, 100);
});

test('Storage가 일부만 지웠다고 하면 나머지는 실패로 센다', async () => {
  claim.mockResolvedValueOnce([board(1), board(2), board(3)]);
  remove.mockResolvedValue(1);
  expect(await (await handler(request())).json()).toEqual({ claimed: 3, removed: 1, failed: 2, rounds: 2 });
});

test('finish가 실패해도 200으로 답한다', async () => {
  claim.mockResolvedValueOnce([avatar(1)]);
  finish.mockRejectedValue(Error('db down'));
  const response = await handler(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ claimed: 1, removed: 1, failed: 0, rounds: 2 });
});

test('지울 것이 없어도 finish를 부른다', async () => {
  const response = await handler(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ claimed: 0, removed: 0, failed: 0, rounds: 1 });
  expect(remove).not.toHaveBeenCalled();
  expect(finish).toHaveBeenCalledWith(0, 0, 0);
});

describe('여러 묶음', () => {
  const many = (from: number, count: number) => Array.from({ length: count }, (_, i) => board(from + i));

  test('묶음마다 지우고 합계로 한 번만 finish를 부른다', async () => {
    claim.mockResolvedValueOnce(many(1, 200)).mockResolvedValueOnce([avatar(500), faq(501)]).mockResolvedValueOnce([]);
    const response = await handler(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ claimed: 202, removed: 202, failed: 0, rounds: 3 });
    expect(claim).toHaveBeenCalledTimes(3);
    expect(finish).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith(202, 202, 0);
  });

  test('가져온 것이 0개면 그 자리에서 멈춘다', async () => {
    claim.mockResolvedValueOnce([board(1)]).mockResolvedValueOnce([]).mockResolvedValueOnce([board(2)]);
    expect(await (await handler(request())).json()).toEqual({ claimed: 1, removed: 1, failed: 0, rounds: 2 });
    expect(claim).toHaveBeenCalledTimes(2);
  });

  test('한 묶음에서 하나도 못 지우면 같은 실패 파일을 다시 집지 않게 멈춘다', async () => {
    claim.mockResolvedValue([board(1), board(2)]);
    remove.mockResolvedValue(0);
    expect(await (await handler(request())).json()).toEqual({ claimed: 2, removed: 0, failed: 2, rounds: 1 });
    expect(claim).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith(2, 0, 2);
  });

  test('묶음 전체가 던져도(전부 실패) 멈춘다', async () => {
    claim.mockResolvedValue([board(1)]);
    remove.mockRejectedValue(Error('storage down'));
    expect(await (await handler(request())).json()).toEqual({ claimed: 1, removed: 0, failed: 1, rounds: 1 });
    expect(claim).toHaveBeenCalledTimes(1);
  });

  test(`최대 ${MAX_ROUNDS}번까지만 돈다`, async () => {
    expect(MAX_ROUNDS).toBe(5);
    let next = 0;
    claim.mockImplementation(async () => many((next += 10), 3));
    const body = await (await handler(request())).json();
    expect(body).toEqual({ claimed: 15, removed: 15, failed: 0, rounds: 5 });
    expect(claim).toHaveBeenCalledTimes(5);
    expect(remove).toHaveBeenCalledTimes(5);
    expect(finish).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith(15, 15, 0);
  });

  test('일부만 실패한 파일이 다음 묶음에 다시 나오면 claimed·failed는 겹쳐 센다', async () => {
    claim.mockResolvedValueOnce([board(1), board(2)]).mockResolvedValueOnce([board(2), board(3)]).mockResolvedValueOnce([]);
    remove.mockImplementation(async (_bucket: string, paths: string[]) => paths.filter(path => path !== board(2).path).length);
    expect(await (await handler(request())).json()).toEqual({ claimed: 4, removed: 2, failed: 2, rounds: 3 });
  });

  test('둘째 묶음 claim이 실패하면 그때까지 한 것으로 200', async () => {
    claim.mockResolvedValueOnce([board(1), avatar(2)]).mockRejectedValueOnce(Error('db down'));
    const response = await handler(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ claimed: 2, removed: 2, failed: 0, rounds: 1 });
    expect(finish).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith(2, 2, 0);
  });

  test('둘째 묶음이 배열이 아니어도 그때까지 한 것으로 200', async () => {
    claim.mockResolvedValueOnce([board(1)]).mockResolvedValueOnce(null);
    const response = await handler(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ claimed: 1, removed: 1, failed: 0, rounds: 1 });
  });

  test('첫 묶음 claim이 실패하면 finish 없이 503', async () => {
    claim.mockRejectedValueOnce(Error('db down'));
    expect((await handler(request())).status).toBe(503);
    expect(finish).not.toHaveBeenCalled();
  });
});
