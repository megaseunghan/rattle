/** 게시판 사진 — 비공개 저장소 'board-photos'. 경로(<묶음>/<사진>.jpg)는 서버가 정한다(reserve_board_photos). */
import { supabase } from '../supabase';

export const BOARD_PHOTO_BUCKET = 'board-photos';
/** 서명 주소 유효 시간(초). 화면 캐시보다 넉넉히 길게. */
export const BOARD_PHOTO_URL_TTL = 60 * 60;

/** 여러 사진의 서명 주소를 한 번에. 받지 못한 사진은 빠진다(화면은 빈 자리로 둔다). */
export async function getBoardPhotoUrls(paths: readonly string[]): Promise<Record<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return {};
  const { data, error } = await supabase.storage.from(BOARD_PHOTO_BUCKET).createSignedUrls(unique, BOARD_PHOTO_URL_TTL);
  if (error) throw error;
  const urls: Record<string, string> = {};
  for (const entry of data ?? []) {
    if (entry.path && entry.signedUrl && !entry.error) urls[entry.path] = entry.signedUrl;
  }
  return urls;
}

/**
 * 잡아 둔 자리에 사진을 올린다. 서버에는 저장됐는데 응답을 못 받은 경우 같은 자리에 다시 올리므로 덮어쓰기를 허용한다
 * (서버 정책은 아직 글에 붙지 않은 본인 사진만 덮어쓰게 한다).
 */
export async function uploadBoardPhotoBytes(path: string, bytes: ArrayBuffer): Promise<void> {
  const { error } = await supabase.storage.from(BOARD_PHOTO_BUCKET).upload(path, bytes, {
    contentType: 'image/jpeg', cacheControl: '3600', upsert: true,
  });
  if (error) throw error;
}

/** 지우기는 정리 목적이라 실패해도 흐름을 막지 않는다(남은 파일은 아무도 읽을 수 없다). */
export async function removeBoardPhotos(paths: readonly string[]): Promise<boolean> {
  if (!paths.length) return true;
  const { error } = await supabase.storage.from(BOARD_PHOTO_BUCKET).remove([...paths]);
  return !error;
}
