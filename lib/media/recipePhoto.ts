/** 레시피 완성 사진 고르기·줄이기. 증빙 사진(evidencePicker·evidenceUpload)과 같은 방식으로 원본은 건드리지 않는다. */
import { Platform } from 'react-native';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { File } from 'expo-file-system';
import { UserFacingError } from '../utils/error';

/** 긴 변 최대 픽셀. 시트 사진(폭 약 335pt × 3배)을 덮을 만큼. */
const MAX_EDGE = 1200;
/** 저장소 한도(5MB)보다 작게. */
const MAX_BYTES = 5 * 1024 * 1024;
/** 원본이 너무 크면 열지 않는다. */
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;

export type RecipePhotoSource = 'library' | 'camera';

/** 사진 한 장을 고른다. 취소하면 null. */
export async function pickRecipePhoto(source: RecipePhotoSource): Promise<string | null> {
  let picker: typeof import('expo-image-picker');
  try { picker = require('expo-image-picker'); }
  catch { throw new UserFacingError('앱을 업데이트한 뒤 사진을 올릴 수 있어요.'); }
  const options = { mediaTypes: ['images'] as ['images'], exif: false, quality: 1 };
  if (source === 'camera') {
    const permission = await picker.requestCameraPermissionsAsync();
    if (!permission.granted) throw new UserFacingError('설정에서 카메라 접근을 허용하거나 사진 보관함에서 골라 주세요.');
  }
  const result = source === 'camera' ? await picker.launchCameraAsync(options)
    : await picker.launchImageLibraryAsync({ ...options, allowsMultipleSelection: false, selectionLimit: 1,
      preferredAssetRepresentationMode: picker.UIImagePickerPreferredAssetRepresentationMode.Current });
  if (result.canceled && source === 'library' && Platform.OS === 'ios') {
    const permissions = await picker.getMediaLibraryPermissionsAsync();
    if (permissions.status === 'denied') throw new UserFacingError('설정에서 Rattle의 사진 접근을 허용해 주세요.');
  }
  return result.assets?.[0]?.uri ?? null;
}

/** 긴 변 1200px JPEG로 줄인 바이트. 만든 임시 파일만 지운다(고른 사진은 저장 실패 후 다시 쓸 수 있게 둔다). */
export async function prepareRecipePhotoBytes(uri: string): Promise<ArrayBuffer> {
  if ((new File(uri).size ?? 0) > MAX_SOURCE_BYTES) throw new UserFacingError('사진 원본은 25MB 이하로 골라 주세요.');
  let source: Awaited<ReturnType<typeof Image.loadAsync>> | undefined;
  let context: ReturnType<typeof ImageManipulator.manipulate> | undefined;
  let image: Awaited<ReturnType<ReturnType<typeof ImageManipulator.manipulate>['renderAsync']>> | undefined;
  let saved: string | undefined;
  try {
    source = await Image.loadAsync(uri, { maxWidth: MAX_EDGE * 2, maxHeight: MAX_EDGE * 2 });
    context = ImageManipulator.manipulate(source);
    if (Math.max(source.width, source.height) > MAX_EDGE) {
      context.resize(source.width >= source.height ? { width: MAX_EDGE } : { height: MAX_EDGE });
    }
    image = await context.renderAsync();
    const result = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.75 });
    saved = result.uri;
    const file = new File(saved);
    if (!file.size || file.size > MAX_BYTES) throw new UserFacingError('사진이 너무 커요. 다른 사진을 골라 주세요.');
    return await file.arrayBuffer();
  } finally {
    image?.release(); context?.release(); source?.release();
    if (saved) { try { new File(saved).delete(); } catch { /* 임시 파일은 OS가 정리한다. */ } }
  }
}
