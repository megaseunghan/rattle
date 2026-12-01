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
 * 업데이트 전 설치본이 남긴 예전 형식(`key`, `key_chunks` + `key_0..n`)도 읽고, 새로 저장할 때 치운다.
 */
const CHUNK_SIZE = 1800; // SecureStore 제한(2048B)보다 여유 있게 설정
const LEGACY_COUNT_SUFFIX = '_chunks';
const POINTER_SUFFIX = '_ptr';
const MAX_CHUNKS = 64;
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

async function readLegacy(key: string): Promise<string | null> {
  const countRaw = await SecureStore.getItemAsync(key + LEGACY_COUNT_SUFFIX);
  if (countRaw == null) return SecureStore.getItemAsync(key); // 조각 없이 한 칸으로 저장된 경우
  const count = Number(countRaw);
  if (!Number.isInteger(count) || count < 1 || count > MAX_CHUNKS) return null;
  return readChunks(Array.from({ length: count }, (_, i) => legacyChunkKey(key, i)));
}

async function removeLegacy(key: string): Promise<void> {
  const countRaw = await SecureStore.getItemAsync(key + LEGACY_COUNT_SUFFIX);
  const count = Number(countRaw);
  // 개수 칸을 마지막에 지워, 중간에 꺼지면 다음 저장 때 다시 치울 수 있게 한다.
  if (countRaw != null && Number.isInteger(count) && count >= 1 && count <= MAX_CHUNKS) {
    for (let i = 0; i < count; i++) await SecureStore.deleteItemAsync(legacyChunkKey(key, i));
  }
  await SecureStore.deleteItemAsync(key);
  if (countRaw != null) await SecureStore.deleteItemAsync(key + LEGACY_COUNT_SUFFIX);
}

async function removeSlot(key: string, pointer: Pointer): Promise<void> {
  for (let i = 0; i < pointer.count; i++) await SecureStore.deleteItemAsync(slotChunkKey(key, pointer.slot, i));
}

export const secureStorageAdapter = {
  async getItem(key: string): Promise<string | null> {
    const pointer = parsePointer(await SecureStore.getItemAsync(key + POINTER_SUFFIX));
    if (!pointer) return readLegacy(key);
    return readChunks(Array.from({ length: pointer.count }, (_, i) => slotChunkKey(key, pointer.slot, i)));
  },

  async setItem(key: string, value: string): Promise<void> {
    const current = parsePointer(await SecureStore.getItemAsync(key + POINTER_SUFFIX));
    const slot: Slot = current?.slot === 'a' ? 'b' : 'a';
    const chunks: string[] = [];
    for (let i = 0; i < value.length; i += CHUNK_SIZE) chunks.push(value.slice(i, i + CHUNK_SIZE));
    if (!chunks.length) chunks.push('');
    if (chunks.length > MAX_CHUNKS) throw new Error('SECURE_STORAGE_VALUE_TOO_LARGE');
    // 1) 지금 쓰지 않는 칸에 새 조각을 모두 쓴다. 여기서 꺼지면 가리키는 칸은 그대로라 예전 값이 남는다.
    for (let i = 0; i < chunks.length; i++) await SecureStore.setItemAsync(slotChunkKey(key, slot, i), chunks[i]);
    // 2) 한 번의 쓰기로 새 칸을 가리킨다(여기가 바뀌는 순간).
    await SecureStore.setItemAsync(key + POINTER_SUFFIX, `${slot}:${chunks.length}`);
    // 3) 예전 칸·예전 형식을 치운다. 실패해도 새 값은 이미 읽히므로 저장은 성공으로 본다.
    try {
      if (current) await removeSlot(key, current);
      else await removeLegacy(key);
    } catch {
      // 남은 조각은 다음 저장 때 같은 칸을 덮어쓰거나 치운다.
    }
  },

  async removeItem(key: string): Promise<void> {
    const current = parsePointer(await SecureStore.getItemAsync(key + POINTER_SUFFIX));
    // 가리키는 칸을 먼저 지워 그 순간부터 값이 없게 하고, 남은 조각을 치운다.
    await SecureStore.deleteItemAsync(key + POINTER_SUFFIX);
    if (current) await removeSlot(key, current);
    await removeLegacy(key);
  },
};
