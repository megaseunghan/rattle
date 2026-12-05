/**
 * 대표 이미지 고르기·자르기·줄이기. 고르기는 레시피 사진과 같은 방식(쓸 때만 모듈을 불러오고 권한 거절을 안내)으로 한 장만.
 * 고른 원본은 건드리지 않고, 만든 임시 파일과 이미지 자원만 정리한다.
 */
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { File } from 'expo-file-system';
import { UserFacingError } from '../utils/error';
import { pickRecipePhoto, type RecipePhotoSource } from './recipePhoto';
import { scaleAvatarCrop, type AvatarCropRect } from './avatarCrop';

/** 저장하는 정사각 한 변(px). */
export const AVATAR_EDGE = 512;
/** 열 때 긴 변 최대 픽셀(큰 사진을 통째로 풀지 않는다). 512px로 자르기에 넉넉하다. */
const SOURCE_MAX_EDGE = 2048;
/** 원본이 너무 크면 열지 않는다. */
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
/** 저장소 한도(1MiB). */
const MAX_BYTES = 1024 * 1024;
const JPEG_QUALITY = 0.8;

export type AvatarPhotoSource = RecipePhotoSource;
export interface AvatarImageSize { width: number; height: number }

/** 사진 한 장을 고른다. 취소하면 null. */
export function pickAvatarPhoto(source: AvatarPhotoSource): Promise<string | null> {
  return pickRecipePhoto(source);
}

function assertSourceSize(uri: string): void {
  if ((new File(uri).size ?? 0) > MAX_SOURCE_BYTES) throw new UserFacingError('사진 원본은 25MB 이하로 골라 주세요.');
}

function loadSource(uri: string) {
  return Image.loadAsync(uri, { maxWidth: SOURCE_MAX_EDGE, maxHeight: SOURCE_MAX_EDGE });
}

/** 자르기 화면이 쓸 사진 크기(자를 때와 같은 방식으로 연 크기, 회전 반영). */
export async function measureAvatarPhoto(uri: string): Promise<AvatarImageSize> {
  assertSourceSize(uri);
  const source = await loadSource(uri);
  try {
    const { width, height } = source;
    // 크기를 못 잰 사진은 자르기 화면을 열지 않는다(계산이 0으로 나뉜다).
    if (!(Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0)) throw new UserFacingError('이 사진은 열 수 없어요. 다른 사진을 골라 주세요.');
    return { width, height };
  } finally { source.release(); }
}

/**
 * 잘라서 512×512 JPEG로 만든 바이트. crop은 basis(자르기 화면이 잰 크기) 기준이며, 다시 연 크기가 다르면 비율을 맞춘다.
 */
export async function prepareAvatarBytes(uri: string, crop: AvatarCropRect, basis?: AvatarImageSize): Promise<ArrayBuffer> {
  assertSourceSize(uri);
  let source: Awaited<ReturnType<typeof Image.loadAsync>> | undefined;
  let context: ReturnType<typeof ImageManipulator.manipulate> | undefined;
  let image: Awaited<ReturnType<ReturnType<typeof ImageManipulator.manipulate>['renderAsync']>> | undefined;
  let saved: string | undefined;
  try {
    source = await loadSource(uri);
    const size = { width: source.width, height: source.height };
    const rect = scaleAvatarCrop(crop, basis ?? size, size);
    context = ImageManipulator.manipulate(source);
    context.crop({ originX: rect.originX, originY: rect.originY, width: rect.size, height: rect.size });
    context.resize({ width: AVATAR_EDGE, height: AVATAR_EDGE });
    image = await context.renderAsync();
    const result = await image.saveAsync({ format: SaveFormat.JPEG, compress: JPEG_QUALITY });
    saved = result.uri;
    const file = new File(saved);
    if (!file.size || file.size > MAX_BYTES) throw new UserFacingError('사진이 너무 커요. 다른 사진을 골라 주세요.');
    return await file.arrayBuffer();
  } finally {
    image?.release(); context?.release(); source?.release();
    if (saved) { try { new File(saved).delete(); } catch { /* 임시 파일은 OS가 정리한다. */ } }
  }
}
