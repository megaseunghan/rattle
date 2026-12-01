import * as SecureStore from 'expo-secure-store';

/**
 * Supabase auth 세션(access/refresh token)을 OS 레벨 암호화 저장소(iOS Keychain / Android Keystore)에
 * 저장하기 위한 어댑터. AsyncStorage는 평문 저장이라 세션 토큰 보관에 부적합하다 (CWE-312).
 *
 * SecureStore는 값 하나당 크기 제한(iOS ~2048byte)이 있어 세션 JSON을 여러 조각으로 나눠 저장한다.
 *
 * 앱이 저장 도중 꺼져도 세션이 사라지지 않게(2026-12-01): 토큰은 1시간마다 새로 받아 다시 쓰는데, 예전 방식은
 * 예전 값을 먼저 지우고 새 조각을 써서 그 사이에 앱이 꺼지면(업데이트 재시작·강제 종료) 로그인이 풀렸다.
 * 이제 두 칸(a·b)을 번갈아 쓴다. 지금 칸이 아닌 칸에 새 조각을 다 쓴 뒤, 한 번의 쓰기로 가리키는 칸(`_ptr`)을 바꾸고,
 * 그 뒤에 예전 칸을 지운다. 어느 순간에 꺼져도 예전 값이나 새 값 하나는 온전히 남는다.
 *
 * 업데이트 전 형식(`key` 한 칸, 또는 `key_chunks` 개수 + `key_0..n`)
 * - 읽는다: 업데이트해도 로그인이 유지된다.
 * - 새 칸을 가리킨 직후 가장 먼저 '읽을 수 없게' 만든다(개수 칸·한 칸부터 지움). 그래서 예전 형식이 읽힌다면 그것은
 *   예전 앱 번들(롤백)이 새로 쓴 값이므로 가리키는 칸보다 우선한다 — 되돌렸다 다시 올려도 오래된 세션이 되살아나지 않는다.
 * - 로그아웃 때 가장 먼저 지운다.
 * 조각 지우기는 끝에서부터 한다. 중간에 꺼져도 남는 조각이 0번부터 이어져 다음 정리 때 찾아 지울 수 있다.
 */
const CHUNK_SIZE = 1800; // SecureStore 제한(2048B)보다 여유 있게 설정
const LEGACY_COUNT_SUFFIX = '_chunks';
const POINTER_SUFFIX = '_ptr';
const MAX_CHUNKS = 64;
/** 남은 조각을 찾을 때 이 수까지만 본다(무한 반복 방지). */
const SCAN_LIMIT = MAX_CHUNKS * 2;
type Slot = 'a' | 'b';
interface Pointer { slot: Slot; count: number }

const legacyChunkKey = (key: string, index: number) => `${key}_${index}`;
const slotChunkKey = (key: string, slot: Slot, index: number) => `${key}_s${slot}_${index}`;

function parsePointer(raw: string | null): Pointer | null {
  const match = raw?.match(/^([ab]):(\d{1,2})$/);
  if (!match) return null;
  const count = Number(match[2]);
  return count >= 1 && count <= MAX_CHUNKS ? { slot: match[1] as Slot, count } : null;
}

async function readChunks(keys: string[]): Promise<string | null> {
  const parts: string[] = [];
  for (const key of keys) {
    const part = await SecureStore.getItemAsync(key);
    if (part == null) return null; // 조각 유실 시 손상된 값으로 취급
    parts.push(part);
  }
  return parts.join('');
}

/** from번부터 이어진 조각을 찾아 끝에서부터 지운다. */
async function deleteRun(keyAt: (index: number) => string, from: number): Promise<void> {
  let end = from;
  while (end < SCAN_LIMIT && await SecureStore.getItemAsync(keyAt(end)) != null) end++;
  for (let i = end - 1; i >= from; i--) await SecureStore.deleteItemAsync(keyAt(i));
}

async function readLegacy(key: string): Promise<string | null> {
  const countRaw = await SecureStore.getItemAsync(key + LEGACY_COUNT_SUFFIX);
  if (countRaw == null) return SecureStore.getItemAsync(key); // 조각 없이 한 칸으로 저장된 경우
  const count = Number(countRaw);
  if (!Number.isInteger(count) || count < 1 || count > MAX_CHUNKS) return null;
  return readChunks(Array.from({ length: count }, (_, i) => legacyChunkKey(key, i)));
}

/** 키가 있으면 지운다. 키체인 오류면 한 번 더 시도하고, 그래도 안 되면 오류를 넘긴다. */
async function deleteIfPresent(key: string): Promise<void> {
  if (await SecureStore.getItemAsync(key) == null) return;
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    await SecureStore.deleteItemAsync(key);
  }
}

/**
 * 예전 형식을 먼저 읽을 수 없게 만든 뒤(개수 칸·한 칸) 남은 조각을 지운다.
 * 예전 구현은 조각을 한꺼번에 지워 중간이 빈 조각(_1·_3만 남음 등)이 있을 수 있어, 이어진 조각만 찾지 않고 0번부터 끝까지 본다.
 */
async function removeLegacy(key: string): Promise<void> {
  const count = Number(await SecureStore.getItemAsync(key + LEGACY_COUNT_SUFFIX));
  await deleteIfPresent(key + LEGACY_COUNT_SUFFIX);
  await deleteIfPresent(key);
  const last = Math.min(Math.max(Number.isInteger(count) ? count : 0, MAX_CHUNKS), SCAN_LIMIT);
  for (let i = last - 1; i >= 0; i--) await deleteIfPresent(legacyChunkKey(key, i));
}

export const secureStorageAdapter = {
  async getItem(key: string): Promise<string | null> {
    // 예전 형식이 읽히면 롤백된 예전 번들이 새로 쓴 값이다(새 형식으로 바꾼 직후 예전 형식은 읽을 수 없게 만든다).
    // 그때 남아 있는 새 형식은 그보다 오래된 세션이라 바로 치운다 — 그 뒤 로그아웃이 중간에 끊겨도 되살아나지 않게.
    const legacy = await readLegacy(key);
    const pointer = parsePointer(await SecureStore.getItemAsync(key + POINTER_SUFFIX));
    if (legacy != null) {
      if (pointer) {
        try {
          await SecureStore.deleteItemAsync(key + POINTER_SUFFIX);
          await deleteRun(i => slotChunkKey(key, pointer.slot, i), 0);
        } catch {
          // 다음 읽기·저장·로그아웃 때 다시 치운다. 읽기는 예전 형식 값으로 계속한다.
        }
      }
      return legacy;
    }
    if (!pointer) return null;
    return readChunks(Array.from({ length: pointer.count }, (_, i) => slotChunkKey(key, pointer.slot, i)));
  },

  async setItem(key: string, value: string): Promise<void> {
    const current = parsePointer(await SecureStore.getItemAsync(key + POINTER_SUFFIX));
    const slot: Slot = current?.slot === 'a' ? 'b' : 'a';
    const chunks: string[] = [];
    for (let i = 0; i < value.length; i += CHUNK_SIZE) chunks.push(value.slice(i, i + CHUNK_SIZE));
    if (!chunks.length) chunks.push('');
    if (chunks.length > MAX_CHUNKS) throw new Error('SECURE_STORAGE_VALUE_TOO_LARGE');
    // 1) 지금 쓰지 않는 칸에 새 조각을 모두 쓰고, 예전에 쓰다 만 뒤쪽 조각을 지운다.
    //    여기서 꺼지면 가리키는 칸은 그대로라 예전 값이 남는다.
    for (let i = 0; i < chunks.length; i++) await SecureStore.setItemAsync(slotChunkKey(key, slot, i), chunks[i]);
    await deleteRun(i => slotChunkKey(key, slot, i), chunks.length);
    // 2) 한 번의 쓰기로 새 칸을 가리킨다(여기가 바뀌는 순간).
    await SecureStore.setItemAsync(key + POINTER_SUFFIX, `${slot}:${chunks.length}`);
    // 3) 예전 형식부터 읽을 수 없게 치운다. 예전 형식이 남으면 읽기가 예전 값을 돌려주므로 이 오류는 넘긴다.
    await removeLegacy(key);
    // 4) 예전 칸을 지운다. 실패해도 새 값은 이미 읽히므로 저장은 성공으로 본다.
    try {
      if (current && current.slot !== slot) await deleteRun(i => slotChunkKey(key, current.slot, i), 0);
    } catch {
      // 남은 조각은 다음 저장·로그아웃 때 다시 찾아 지운다.
    }
  },

  async removeItem(key: string): Promise<void> {
    // 예전 형식 → 가리키는 칸 → 두 칸의 조각 순서로 지운다. 어느 순간에 꺼져도 지운 세션이 되살아나지 않는다.
    await removeLegacy(key);
    if (await SecureStore.getItemAsync(key + POINTER_SUFFIX) != null) await SecureStore.deleteItemAsync(key + POINTER_SUFFIX);
    await deleteRun(i => slotChunkKey(key, 'a', i), 0);
    await deleteRun(i => slotChunkKey(key, 'b', i), 0);
  },
};
