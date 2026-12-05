/** FAQ 사진 — 비공개 저장소 'faq-photos'. 경로(<사진>.jpg)는 서버가 정한다(reserve_faq_photos). */
import { supabase } from '../supabase';

export const FAQ_PHOTO_BUCKET = 'faq-photos';
/** 서명 주소 유효 시간(초). 화면 캐시보다 넉넉히 길게. */
export const FAQ_PHOTO_URL_TTL = 60 * 60;

/** 여러 사진의 서명 주소를 한 번에. 받지 못한 사진은 빠진다(화면은 빈 자리로 둔다). */
export async function getFaqPhotoUrls(paths: readonly string[]): Promise<Record<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return {};
  const { data, error } = await supabase.storage.from(FAQ_PHOTO_BUCKET).createSignedUrls(unique, FAQ_PHOTO_URL_TTL);
  if (error) throw error;
  const urls: Record<string, string> = {};
  for (const entry of data ?? []) {
    if (entry.path && entry.signedUrl && !entry.error) urls[entry.path] = entry.signedUrl;
  }
  return urls;
}

/** 잡아 둔 자리에 올린다. 응답을 못 받아 다시 올리는 경우를 위해 덮어쓰기를 허용한다(서버는 아직 안 붙은 본인 사진만 허용). */
export async function uploadFaqPhotoBytes(path: string, bytes: ArrayBuffer): Promise<void> {
  const { error } = await supabase.storage.from(FAQ_PHOTO_BUCKET).upload(path, bytes, {
    contentType: 'image/jpeg', cacheControl: '3600', upsert: true,
  });
  if (error) throw error;
}

/** 지우기는 정리 목적이라 실패해도 흐름을 막지 않는다(남은 파일은 어느 질문에도 붙지 않아 매장 사람에게 보이지 않는다. 치운 본인은 경로를 알면 읽을 수 있다). */
export async function removeFaqPhotos(paths: readonly string[]): Promise<boolean> {
  if (!paths.length) return true;
  const { error } = await supabase.storage.from(FAQ_PHOTO_BUCKET).remove([...paths]);
  return !error;
}
