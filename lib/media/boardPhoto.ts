/** 게시판 사진 고르기. 줄이기는 레시피 사진과 같은 방식(긴 변 1200px JPEG)이라 그 함수를 그대로 쓴다. */
import { Platform } from 'react-native';
import { UserFacingError } from '../utils/error';
import { prepareRecipePhotoBytes } from './recipePhoto';

export type BoardPhotoSource = 'library' | 'camera';

/** 사진을 고른다(보관함은 남은 장수만큼 여러 장, 카메라는 한 장). 취소하면 빈 배열. */
export async function pickBoardPhotos(source: BoardPhotoSource, remaining: number): Promise<string[]> {
  if (remaining <= 0) return [];
  // 쓸 때만 불러온다: 사진 모듈이 없는 예전 설치본에서도 글쓰기 화면은 열린다.
  let picker: typeof import('expo-image-picker');
  try { picker = require('expo-image-picker'); }
  catch { throw new UserFacingError('앱을 업데이트한 뒤 사진을 올릴 수 있어요.'); }
  const options = { mediaTypes: ['images'] as ['images'], exif: false, quality: 1 };
  if (source === 'camera') {
    const permission = await picker.requestCameraPermissionsAsync();
    if (!permission.granted) throw new UserFacingError('설정에서 카메라 접근을 허용하거나 사진 보관함에서 골라 주세요.');
  }
  const result = source === 'camera' ? await picker.launchCameraAsync(options)
    : await picker.launchImageLibraryAsync({ ...options, allowsMultipleSelection: remaining > 1, selectionLimit: remaining,
      preferredAssetRepresentationMode: picker.UIImagePickerPreferredAssetRepresentationMode.Current });
  if (result.canceled && source === 'library' && Platform.OS === 'ios') {
    const permissions = await picker.getMediaLibraryPermissionsAsync();
    if (permissions.status === 'denied') throw new UserFacingError('설정에서 Rattle의 사진 접근을 허용해 주세요.');
  }
  return (result.assets ?? []).map(asset => asset.uri).filter(Boolean).slice(0, remaining);
}

/** 올릴 바이트(긴 변 1200px JPEG). 고른 원본은 건드리지 않는다. */
export function prepareBoardPhotoBytes(uri: string): Promise<ArrayBuffer> {
  return prepareRecipePhotoBytes(uri);
}
