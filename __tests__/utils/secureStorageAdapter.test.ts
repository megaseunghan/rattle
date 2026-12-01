// 키체인을 메모리로 흉내 낸다. mockCrashAfter를 정하면 그 횟수만큼 쓰기·지우기 뒤 앱이 꺼진 것처럼 이후 쓰기·지우기를 실패시킨다.
const mockStore = new Map<string, string>();
let mockOps = 0;
let mockCrashAfter: number | null = null;
function mockTick() {
  if (mockCrashAfter != null && mockOps >= mockCrashAfter) throw new Error('app killed');
  mockOps += 1;
}
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => { mockTick(); mockStore.set(key, value); }),
  deleteItemAsync: jest.fn(async (key: string) => { mockTick(); mockStore.delete(key); }),
}));
import { secureStorageAdapter as storage } from '../../lib/utils/secureStorageAdapter';

const KEY = 'sb-test-auth-token';
const big = (seed: string, length = 9000) => seed.repeat(length).slice(0, length); // 여러 조각으로 나뉘는 세션 크기
const SIZES = [0, 1, 1799, 1800, 1801, 3600, 3601, 9000];
function reset() { mockStore.clear(); mockOps = 0; mockCrashAfter = null; }
/** fn을 crashAt번째 쓰기에서 꺼지게 돌린다. 꺼지지 않고 끝나면 true. */
async function runCrashing(crashAt: number, fn: () => Promise<void>): Promise<boolean> {
  mockOps = 0; mockCrashAfter = crashAt;
  try { await fn(); return true; } catch { return false; } finally { mockCrashAfter = null; }
}
/** 꺼지는 시점을 0부터 끝까지 모두 돌린다. */
async function everyCrashPoint(prepare: () => Promise<void>, act: () => Promise<void>, verify: (finished: boolean) => Promise<void>) {
  for (let crashAt = 0; crashAt < 400; crashAt += 1) {
    reset(); await prepare();
    const finished = await runCrashing(crashAt, act);
    await verify(finished);
    if (finished) return;
  }
  throw new Error('did not finish');
}

// 업데이트 전 코드(main 2026-11-30)가 쓰던 방식 그대로: 롤백된 번들의 동작.
async function legacyWrite(value: string) {
  await legacyRemove();
  if (value.length <= 1800) { mockStore.set(KEY, value); return; }
  const parts = value.match(/[\s\S]{1,1800}/g)!;
  parts.forEach((part, index) => mockStore.set(`${KEY}_${index}`, part));
  mockStore.set(`${KEY}_chunks`, String(parts.length));
}
async function legacyRemove() {
  const count = Number(mockStore.get(`${KEY}_chunks`) ?? 0);
  for (let i = 0; i < count; i++) mockStore.delete(`${KEY}_${i}`);
  mockStore.delete(`${KEY}_chunks`); mockStore.delete(KEY);
}

beforeEach(reset);

it('크기 경계값(빈 값, 1800·1801자 등)을 저장하고 그대로 읽는다', async () => {
  for (const size of SIZES) {
    await storage.setItem(KEY, big('a', size));
    await expect(storage.getItem(KEY)).resolves.toBe(big('a', size));
  }
});

it('없는 값은 null이고, 지우면 null이며 남는 조각이 없다', async () => {
  await expect(storage.getItem(KEY)).resolves.toBeNull();
  await storage.setItem(KEY, big('a'));
  await storage.setItem(KEY, big('b', 100));
  await storage.removeItem(KEY);
  await expect(storage.getItem(KEY)).resolves.toBeNull();
  expect([...mockStore.keys()]).toEqual([]);
});

it('값을 바꿔 쓸수록 키체인에는 지금 값 한 벌만 남는다', async () => {
  await storage.setItem(KEY, big('a'));
  const oneCopy = mockStore.size;
  for (const seed of ['b', 'c', 'd']) await storage.setItem(KEY, big(seed));
  expect(mockStore.size).toBe(oneCopy);
  await expect(storage.getItem(KEY)).resolves.toBe(big('d'));
});

it('새 토큰을 쓰는 도중 어느 순간에 꺼져도 예전 값이나 새 값 하나가 남고, 다음 저장 뒤 남는 조각이 없다', async () => {
  for (const [from, to] of [[9000, 9000], [9000, 100], [100, 9000], [3601, 1801]]) {
    await everyCrashPoint(() => storage.setItem(KEY, big('a', from)), () => storage.setItem(KEY, big('b', to)), async () => {
      expect([big('a', from), big('b', to)]).toContain(await storage.getItem(KEY));
      await storage.setItem(KEY, big('c', 100));
      await expect(storage.getItem(KEY)).resolves.toBe(big('c', 100));
      await storage.removeItem(KEY);
      expect([...mockStore.keys()]).toEqual([]);
    });
  }
});

it('두 번 연속 꺼져도 예전 값이나 새 값 하나가 남는다', async () => {
  for (let first = 0; first < 12; first += 1) {
    for (let second = 0; second < 12; second += 1) {
      reset(); await storage.setItem(KEY, big('a'));
      await runCrashing(first, () => storage.setItem(KEY, big('b')));
      await runCrashing(second, () => storage.setItem(KEY, big('c', 4000)));
      expect([big('a'), big('b'), big('c', 4000)]).toContain(await storage.getItem(KEY));
    }
  }
});

it('로그아웃 도중 어느 순간에 꺼져도 지운 세션보다 오래된 세션이 되살아나지 않는다', async () => {
  await everyCrashPoint(async () => { await storage.setItem(KEY, big('a')); await storage.setItem(KEY, big('b')); },
    () => storage.removeItem(KEY), async finished => {
      const value = await storage.getItem(KEY);
      expect([big('b'), null]).toContain(value); // 끝나지 않았으면 지금 세션이 남을 수는 있다
      if (finished) expect(value).toBeNull();
      await storage.removeItem(KEY);
      expect([...mockStore.keys()]).toEqual([]);
    });
});

describe('업데이트 전 형식(예전 설치본)', () => {
  it('조각 방식과 한 칸 방식 모두 읽어서 업데이트해도 로그인이 유지된다', async () => {
    await legacyWrite(big('old'));
    await expect(storage.getItem(KEY)).resolves.toBe(big('old'));
    reset(); await legacyWrite('old-single');
    await expect(storage.getItem(KEY)).resolves.toBe('old-single');
  });

  it('새 방식으로 처음 저장하는 도중 어디서 꺼져도 예전 값이나 새 값이 남고, 그 뒤 로그아웃하면 예전 세션도 남지 않는다', async () => {
    for (const legacy of [big('old'), 'old-single']) {
      await everyCrashPoint(() => legacyWrite(legacy), () => storage.setItem(KEY, big('new')), async () => {
        expect([legacy, big('new')]).toContain(await storage.getItem(KEY));
        // 정리 중 꺼져 예전 형식이 남았어도, 로그아웃이 어디서 꺼지든 예전 세션이 되살아나지 않는다.
        const snapshot = new Map(mockStore);
        await everyCrashPoint(async () => { mockStore.clear(); snapshot.forEach((v, k) => mockStore.set(k, v)); }, () => storage.removeItem(KEY), async finished => {
          if (finished) await expect(storage.getItem(KEY)).resolves.toBeNull();
        });
        expect([...mockStore.keys()]).toEqual([]);
      });
    }
  });

  it('새 방식으로 한 번 저장하면 예전 형식 키가 남지 않는다', async () => {
    await legacyWrite(big('old'));
    await storage.setItem(KEY, 'new');
    const legacyKeys = [KEY, `${KEY}_chunks`, ...Array.from({ length: 10 }, (_, index) => `${KEY}_${index}`)];
    expect(legacyKeys.filter(key => mockStore.has(key))).toEqual([]);
  });

  it('롤백된 예전 번들이 다른 계정으로 새로 쓴 세션을, 다시 올라온 새 번들이 그대로 읽는다(오래된 세션 부활 없음)', async () => {
    await storage.setItem(KEY, big('n-old')); // 새 번들: 계정 A
    await expect(legacyWrite(big('r-new'))).resolves.toBeUndefined(); // 롤백된 번들: 계정 B로 로그인
    await expect(storage.getItem(KEY)).resolves.toBe(big('r-new')); // 다시 새 번들
    await storage.setItem(KEY, big('r-next'));
    await expect(storage.getItem(KEY)).resolves.toBe(big('r-next'));
    await storage.removeItem(KEY);
    expect([...mockStore.keys()]).toEqual([]);
  });

  it('롤백 뒤 다시 올라와 첫 토큰 갱신 전에 로그아웃하다 끊겨도 롤백 전 세션이 되살아나지 않는다', async () => {
    await everyCrashPoint(async () => { await storage.setItem(KEY, big('a-old')); await legacyWrite(big('r-new')); },
      async () => { await storage.getItem(KEY); await storage.removeItem(KEY); }, async () => {
        expect([big('r-new'), null]).toContain(await storage.getItem(KEY));
      });
  });

  it('예전 구현이 남긴 중간이 빈 조각(_1·_3만 남음)도 로그아웃하면 지운다', async () => {
    mockStore.set(`${KEY}_1`, 'x'); mockStore.set(`${KEY}_3`, 'y'); mockStore.set(`${KEY}_40`, 'z');
    await storage.setItem(KEY, 'new');
    await storage.removeItem(KEY);
    expect([...mockStore.keys()]).toEqual([]);
  });

  it('예전 형식 지우기가 키체인 오류로 한 번 실패하면 다시 시도해, 저장 뒤 새 값이 읽힌다', async () => {
    await legacyWrite(big('old'));
    const SecureStore = jest.requireMock('expo-secure-store');
    SecureStore.deleteItemAsync.mockImplementationOnce(async () => { throw new Error('keychain busy'); });
    await storage.setItem(KEY, 'new');
    await expect(storage.getItem(KEY)).resolves.toBe('new');
  });
});
