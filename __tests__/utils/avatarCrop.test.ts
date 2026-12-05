import {
  avatarBaseScale, avatarMaxTranslate, clampAvatarScale, clampAvatarTranslate, computeAvatarCrop, scaleAvatarCrop,
} from '../../lib/media/avatarCrop';

const VIEWPORT = 300;
const crop = (imageWidth: number, imageHeight: number, scale = 1, translateX = 0, translateY = 0) =>
  computeAvatarCrop({ imageWidth, imageHeight, viewport: VIEWPORT, scale, translateX, translateY });

function expectInside(rect: { originX: number; originY: number; size: number }, width: number, height: number) {
  for (const value of [rect.originX, rect.originY, rect.size]) expect(Number.isInteger(value)).toBe(true);
  expect(rect.originX).toBeGreaterThanOrEqual(0);
  expect(rect.originY).toBeGreaterThanOrEqual(0);
  expect(rect.originX + rect.size).toBeLessThanOrEqual(width);
  expect(rect.originY + rect.size).toBeLessThanOrEqual(height);
}

test('처음 배율은 정사각 영역을 꼭 덮는 값이다', () => {
  expect(avatarBaseScale(1200, 1200, VIEWPORT)).toBe(0.25);
  expect(avatarBaseScale(1200, 600, VIEWPORT)).toBe(0.5);
  expect(avatarBaseScale(600, 1200, VIEWPORT)).toBe(0.5);
});

test('그대로 두면 정사각·가로·세로 사진 모두 가운데 짧은 변 정사각을 자른다', () => {
  expect(crop(1200, 1200)).toEqual({ originX: 0, originY: 0, size: 1200 });
  expect(crop(1200, 600)).toEqual({ originX: 300, originY: 0, size: 600 });
  expect(crop(600, 1200)).toEqual({ originX: 0, originY: 300, size: 600 });
});

test('두 배로 키우면 가운데 절반을 자른다', () => {
  expect(crop(1200, 1200, 2)).toEqual({ originX: 300, originY: 300, size: 600 });
});

test('사진을 오른쪽·아래로 옮기면 왼쪽·위 부분을 자른다', () => {
  // 가로 사진: 배율 0.5, 오른쪽 끝까지(한계 150pt) 옮기면 맨 왼쪽.
  expect(crop(1200, 600, 1, 150, 0)).toEqual({ originX: 0, originY: 0, size: 600 });
  expect(crop(1200, 600, 1, -150, 0)).toEqual({ originX: 600, originY: 0, size: 600 });
  // 두 배에서 아래로 75pt = 원본 150px 위.
  expect(crop(1200, 1200, 2, 0, 75)).toEqual({ originX: 300, originY: 150, size: 600 });
});

test('이동 한계는 사진이 영역을 다 덮는 만큼이고 배율이 커지면 늘어난다', () => {
  expect(avatarMaxTranslate(1200, 1200, VIEWPORT, 1)).toEqual({ x: 0, y: 0 });
  expect(avatarMaxTranslate(1200, 600, VIEWPORT, 1)).toEqual({ x: 150, y: 0 });
  expect(avatarMaxTranslate(1200, 1200, VIEWPORT, 2)).toEqual({ x: 150, y: 150 });
  expect(clampAvatarTranslate(400, 150)).toBe(150);
  expect(clampAvatarTranslate(-400, 150)).toBe(-150);
  expect(clampAvatarTranslate(20, 150)).toBe(20);
});

test('배율은 1~4배로 고정한다', () => {
  expect(clampAvatarScale(0.5)).toBe(1);
  expect(clampAvatarScale(9)).toBe(4);
  expect(clampAvatarScale(2.5)).toBe(2.5);
  expect(crop(1200, 1200, 10)).toEqual(crop(1200, 1200, 4));
});

test('한계를 넘는 값이 와도 결과는 사진 밖으로 나가지 않는 정수다', () => {
  const cases = [
    crop(1200, 600, 1, 9999, 9999), crop(1200, 600, 1, -9999, -9999), crop(1200, 1200, 3, 777, -333),
    crop(4032, 3024, 1.37, 12.3, -45.6), crop(1001, 1999, 2.2, -0.4, 0.6),
  ];
  const sizes = [[1200, 600], [1200, 600], [1200, 1200], [4032, 3024], [1001, 1999]];
  cases.forEach((rect, index) => expectInside(rect, sizes[index][0], sizes[index][1]));
});

test('다른 해상도로 연 같은 사진에 맞춰 자를 영역을 옮긴다', () => {
  expect(scaleAvatarCrop({ originX: 300, originY: 0, size: 600 }, { width: 1200, height: 600 }, { width: 2400, height: 1200 }))
    .toEqual({ originX: 600, originY: 0, size: 1200 });
  const same = { originX: 10, originY: 20, size: 300 };
  expect(scaleAvatarCrop(same, { width: 400, height: 400 }, { width: 400, height: 400 })).toEqual(same);
  expectInside(scaleAvatarCrop({ originX: 999, originY: 999, size: 999 }, { width: 1000, height: 1000 }, { width: 333, height: 333 }), 333, 333);
});
