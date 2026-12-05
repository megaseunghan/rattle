/**
 * 게시판 사진의 이미지 출처. 서명 주소(1시간)는 받을 때마다 바뀌므로 저장소 경로로 캐시 키를 고정한다
 * (주소가 바뀌어도 한 번 받은 사진은 휴대폰에 남은 것을 바로 보여 준다).
 * 경로는 서버가 정하는 <묶음>/<사진>.jpg이고, 글에 붙은 뒤에는 같은 경로의 사진이 바뀌지 않는다.
 * 경로는 볼 수 있는 사람에게만 서버가 내려주므로, 경로를 받지 못한 사람은 캐시에 있어도 그 사진을 열 수 없다.
 */
export interface BoardPhotoSource { uri: string; cacheKey: string }

export function boardPhotoSource(path: string, url: string): BoardPhotoSource {
  return { uri: url, cacheKey: `board-photo:${path}` };
}
