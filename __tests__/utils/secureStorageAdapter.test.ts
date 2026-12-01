// 키체인을 메모리로 흉내 낸다. crashAfterWrites를 정하면 그 횟수만큼 쓰기·지우기 뒤 앱이 꺼진 것처럼 이후 호출을 실패시킨다.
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
import { secureStorageAdapter } from '../../lib/utils/secureStorageAdapter';

const KEY = 'sb-test-auth-token';
const big = (seed: string) => seed.repeat(5000); // 여러 조각으로 나뉘는 세션 크기
beforeEach(() => { mockStore.clear(); mockOps = 0; mockCrashAfter = null; });

it('작은 값과 큰 값을 저장하고 그대로 읽는다', async () => {
  await secureStorageAdapter.setItem(KEY, 'small');
  await expect(secureStorageAdapter.getItem(KEY)).resolves.toBe('small');
  await secureStorageAdapter.setItem(KEY, big('a'));
  await expect(secureStorageAdapter.getItem(KEY)).resolves.toBe(big('a'));
});

it('없는 값은 null이고, 지우면 다시 null이며 남는 조각이 없다', async () => {
  await expect(secureStorageAdapter.getItem(KEY)).resolves.toBeNull();
  await secureStorageAdapter.setItem(KEY, big('a'));
  await secureStorageAdapter.setItem(KEY, big('b'));
  await secureStorageAdapter.removeItem(KEY);
  await expect(secureStorageAdapter.getItem(KEY)).resolves.toBeNull();
  expect([...mockStore.keys()]).toEqual([]);
});

it('새 값으로 바꾼 뒤에는 예전 칸 조각을 지워 키체인에 한 벌만 남긴다', async () => {
  await secureStorageAdapter.setItem(KEY, big('a'));
  const firstKeys = mockStore.size;
  await secureStorageAdapter.setItem(KEY, big('b'));
  await secureStorageAdapter.setItem(KEY, big('c'));
  expect(mockStore.size).toBe(firstKeys);
  await expect(secureStorageAdapter.getItem(KEY)).resolves.toBe(big('c'));
});

it('새 토큰을 쓰는 도중 어느 순간에 앱이 꺼져도 예전 값이나 새 값 하나는 온전히 남는다', async () => {
  for (let crashAt = 0; crashAt < 20; crashAt += 1) {
    mockStore.clear(); mockOps = 0; mockCrashAfter = null;
    await secureStorageAdapter.setItem(KEY, big('a'));
    mockOps = 0; mockCrashAfter = crashAt;
    await secureStorageAdapter.setItem(KEY, big('b')).catch(() => undefined);
    mockCrashAfter = null;
    expect([big('a'), big('b')]).toContain(await secureStorageAdapter.getItem(KEY));
    // 다시 켠 뒤의 다음 저장도 정상이다.
    await secureStorageAdapter.setItem(KEY, big('c'));
    await expect(secureStorageAdapter.getItem(KEY)).resolves.toBe(big('c'));
  }
});

describe('예전 방식으로 저장된 세션(업데이트 전 설치본)', () => {
  function legacyChunks(value: string) {
    const parts = value.match(/[\s\S]{1,1800}/g)!;
    parts.forEach((part, index) => mockStore.set(`${KEY}_${index}`, part));
    mockStore.set(`${KEY}_chunks`, String(parts.length));
  }

  it('조각 방식과 한 칸 방식 모두 읽어서 업데이트해도 로그인이 유지된다', async () => {
    legacyChunks(big('old'));
    await expect(secureStorageAdapter.getItem(KEY)).resolves.toBe(big('old'));
    mockStore.clear(); mockStore.set(KEY, 'old-single');
    await expect(secureStorageAdapter.getItem(KEY)).resolves.toBe('old-single');
  });

  it('새 방식으로 한 번 저장하면 예전 조각을 치운다', async () => {
    legacyChunks(big('old'));
    await secureStorageAdapter.setItem(KEY, 'new');
    await expect(secureStorageAdapter.getItem(KEY)).resolves.toBe('new');
    const legacyKeys = [KEY, `${KEY}_chunks`, ...Array.from({ length: 10 }, (_, index) => `${KEY}_${index}`)];
    expect(legacyKeys.filter(key => mockStore.has(key))).toEqual([]);
  });

  it('예전 세션에서 처음 바꿔 쓰는 도중 꺼져도 예전 세션이 남는다', async () => {
    for (let crashAt = 0; crashAt < 12; crashAt += 1) {
      mockStore.clear(); mockOps = 0; mockCrashAfter = null;
      legacyChunks(big('old'));
      mockCrashAfter = crashAt;
      await secureStorageAdapter.setItem(KEY, big('new')).catch(() => undefined);
      mockCrashAfter = null;
      expect([big('old'), big('new')]).toContain(await secureStorageAdapter.getItem(KEY));
    }
  });
});
