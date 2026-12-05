/**
 * 대표 이미지 자르기 계산(순수 함수). 자르기 화면(AvatarCropModal)의 손동작과 실제 자르기가 같은 식을 쓴다.
 * 사진은 정사각 영역(한 변 = viewport)을 처음에 꼭 덮는 배율(s0)로 가운데에 놓이고, 사용자가 배율(scale)과 이동(translate)을 더한다.
 * 손동작 처리(UI 스레드)에서도 부르므로 함수마다 'worklet' 표시를 둔다.
 */

export const AVATAR_MIN_SCALE = 1;
export const AVATAR_MAX_SCALE = 4;

export interface AvatarCropInput {
  /** 원본 픽셀 크기. */
  imageWidth: number;
  imageHeight: number;
  /** 화면의 정사각 영역 한 변(pt). */
  viewport: number;
  /** 사용자가 더한 배율(1~4). */
  scale: number;
  /** 사진을 옮긴 거리(pt, 오른쪽·아래가 +). */
  translateX: number;
  translateY: number;
}

/** 원본에서 잘라 낼 정사각 영역(정수 픽셀, 사진 안). */
export interface AvatarCropRect {
  originX: number;
  originY: number;
  size: number;
}

function clamp(value: number, min: number, max: number): number {
  'worklet';
  return Math.min(Math.max(value, min), max);
}

/** 정사각 영역을 꼭 덮는 처음 배율. */
export function avatarBaseScale(imageWidth: number, imageHeight: number, viewport: number): number {
  'worklet';
  return Math.max(viewport / imageWidth, viewport / imageHeight);
}

export function clampAvatarScale(scale: number): number {
  'worklet';
  return clamp(scale, AVATAR_MIN_SCALE, AVATAR_MAX_SCALE);
}

/** 사진이 정사각 영역을 다 덮은 채로 옮길 수 있는 거리(가운데에서 한쪽으로, pt). */
export function avatarMaxTranslate(imageWidth: number, imageHeight: number, viewport: number, scale: number): { x: number; y: number } {
  'worklet';
  const s = avatarBaseScale(imageWidth, imageHeight, viewport) * clampAvatarScale(scale);
  return { x: Math.max(0, (imageWidth * s - viewport) / 2), y: Math.max(0, (imageHeight * s - viewport) / 2) };
}

/** 이동 거리를 한계 안으로. */
export function clampAvatarTranslate(value: number, max: number): number {
  'worklet';
  return clamp(value, -max, max);
}

/** 화면에 보이는 동그라미(정사각) 영역 → 원본에서 자를 영역. */
export function computeAvatarCrop({ imageWidth, imageHeight, viewport, scale, translateX, translateY }: AvatarCropInput): AvatarCropRect {
  const s = avatarBaseScale(imageWidth, imageHeight, viewport) * clampAvatarScale(scale);
  const rawSize = viewport / s;
  const size = Math.max(1, Math.min(Math.round(rawSize), Math.floor(imageWidth), Math.floor(imageHeight)));
  const originX = Math.round((imageWidth - rawSize) / 2 - translateX / s);
  const originY = Math.round((imageHeight - rawSize) / 2 - translateY / s);
  return {
    originX: clamp(originX, 0, Math.floor(imageWidth) - size),
    originY: clamp(originY, 0, Math.floor(imageHeight) - size),
    size,
  };
}

/**
 * 다른 해상도로 열린 같은 사진에 맞춰 자를 영역을 옮긴다(화면에서 잰 크기와 자를 때 연 크기가 다를 때).
 * 결과는 정수이고 사진 안이다.
 */
export function scaleAvatarCrop(
  crop: AvatarCropRect, from: { width: number; height: number }, to: { width: number; height: number },
): AvatarCropRect {
  const ratio = Math.min(to.width / from.width, to.height / from.height);
  const size = Math.max(1, Math.min(Math.round(crop.size * ratio), Math.floor(to.width), Math.floor(to.height)));
  return {
    originX: clamp(Math.round(crop.originX * ratio), 0, Math.floor(to.width) - size),
    originY: clamp(Math.round(crop.originY * ratio), 0, Math.floor(to.height) - size),
    size,
  };
}
