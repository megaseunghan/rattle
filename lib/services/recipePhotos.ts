/** 레시피 완성 사진 — 비공개 저장소 'recipe-photos'(20261202171000_stock_check_recipe_details.sql). */
import { randomUUID } from 'expo-crypto';
import { supabase } from '../supabase';

export const RECIPE_PHOTO_BUCKET = 'recipe-photos';
/** 서명 주소 유효 시간(초). 화면 캐시(staleTime)보다 넉넉히 길게. */
export const RECIPE_PHOTO_URL_TTL = 60 * 60;

/** <store_id>/<recipe_id>/<uuid>.jpg — 서버 제약(recipes_photo_path_shape)과 같은 모양. */
export function newRecipePhotoPath(storeId: string, recipeId: string): string {
  return `${storeId}/${recipeId}/${randomUUID().toLowerCase()}.jpg`;
}

/** 여러 사진의 서명 주소를 한 번에. 실패한 사진은 빠진다(화면은 '사진 없어요' 대신 아이콘을 보인다). */
export async function getRecipePhotoUrls(paths: readonly string[]): Promise<Record<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return {};
  const { data, error } = await supabase.storage.from(RECIPE_PHOTO_BUCKET).createSignedUrls(unique, RECIPE_PHOTO_URL_TTL);
  if (error) throw error;
  const urls: Record<string, string> = {};
  for (const entry of data ?? []) {
    if (entry.path && entry.signedUrl && !entry.error) urls[entry.path] = entry.signedUrl;
  }
  return urls;
}

export async function uploadRecipePhotoBytes(path: string, bytes: ArrayBuffer): Promise<void> {
  const { error } = await supabase.storage.from(RECIPE_PHOTO_BUCKET).upload(path, bytes, {
    contentType: 'image/jpeg', cacheControl: '3600', upsert: false,
  });
  if (error) throw error;
}

/** 지우기는 정리 목적이라 실패해도 저장 흐름을 막지 않는다(호출자가 결과를 무시할 수 있게 boolean). */
export async function removeRecipePhoto(path: string | null | undefined): Promise<boolean> {
  if (!path) return true;
  const { error } = await supabase.storage.from(RECIPE_PHOTO_BUCKET).remove([path]);
  return !error;
}
