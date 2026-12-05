/**
 * 대표 이미지 — 비공개 저장소 'avatars'의 `<user_id>.jpg` 한 장 + 버전(user_avatars).
 * 보기는 로그인한 사용자 누구나, 올리기·지우기는 본인만(서버 정책이 막는다). 여기서는 인자와 순서만 맞춘다.
 */
import { supabase } from '../supabase';
import type { AvatarSource, AvatarVersionRow } from '../types/avatar';

export const AVATAR_BUCKET = 'avatars';
/** 서명 주소 유효 시간(초). 화면 캐시(5분)보다 넉넉히 길게. */
export const AVATAR_URL_TTL = 60 * 60;
/** get_user_avatars 한 번에 넘길 수 있는 사람 수(서버 한도). */
export const AVATAR_BATCH_SIZE = 200;

export function avatarPath(userId: string): string {
  return `${userId.toLowerCase()}.jpg`;
}

async function call<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data as T;
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}

async function sourcesOf(userIds: readonly string[]): Promise<Record<string, AvatarSource>> {
  const rows = (await call<AvatarVersionRow[] | null>('get_user_avatars', { p_user_ids: userIds })) ?? [];
  if (!rows.length) return {};
  const paths = rows.map(row => avatarPath(row.user_id));
  const { data, error } = await supabase.storage.from(AVATAR_BUCKET).createSignedUrls(paths, AVATAR_URL_TTL);
  if (error) throw error;
  const urls: Record<string, string> = {};
  for (const entry of data ?? []) {
    if (entry.path && entry.signedUrl && !entry.error) urls[entry.path] = entry.signedUrl;
  }
  const sources: Record<string, AvatarSource> = {};
  for (const row of rows) {
    const id = row.user_id.toLowerCase();
    const uri = urls[avatarPath(id)];
    // 주소를 못 받은 사람은 빠진다(화면은 이름 첫 글자로 둔다).
    if (uri) sources[id] = { uri, cacheKey: `avatar:${id}:${row.version}` };
  }
  return sources;
}

/**
 * 여러 사람의 대표 이미지 주소. 키는 소문자 사용자 ID이고, 사진이 없는 사람은 빠진다.
 * 같은 사람은 한 번만, 빈 값은 빼고, 200명씩 나눠 받는다.
 */
export async function getAvatarSources(userIds: readonly (string | null | undefined)[]): Promise<Record<string, AvatarSource>> {
  const unique = [...new Set(userIds.map(id => id?.trim().toLowerCase() ?? '').filter(Boolean))];
  if (!unique.length) return {};
  const parts = await Promise.all(chunks(unique, AVATAR_BATCH_SIZE).map(sourcesOf));
  return Object.assign({}, ...parts) as Record<string, AvatarSource>;
}

/**
 * 내 사진을 올리고(같은 자리에 덮어쓴다) 버전을 올린다. 새 버전을 돌려준다.
 * 파일은 이미 바뀌었으므로 버전 올리기가 실패하면 한 번 더 해 본다(버전이 그대로면 기기마다 예전·새 사진이 갈린다).
 */
export async function uploadMyAvatar(userId: string, bytes: ArrayBuffer): Promise<number> {
  const { error } = await supabase.storage.from(AVATAR_BUCKET).upload(avatarPath(userId), bytes, {
    contentType: 'image/jpeg', upsert: true,
  });
  if (error) throw error;
  try { return await call<number>('set_my_avatar'); }
  catch { return call<number>('set_my_avatar'); }
}

/** 내 사진 파일을 지운 뒤 기록을 지운다. 파일을 못 지우면 기록은 그대로 둔다(던진다). */
export async function removeMyAvatar(userId: string): Promise<void> {
  const { error } = await supabase.storage.from(AVATAR_BUCKET).remove([avatarPath(userId)]);
  if (error) throw error;
  await call<null>('clear_my_avatar');
}
