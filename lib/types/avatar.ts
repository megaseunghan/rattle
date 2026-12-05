/**
 * 대표 이미지(프로필 사진). 서버 계약: 표 user_avatars·버킷 avatars·RPC set_my_avatar/clear_my_avatar/get_user_avatars.
 * 통합 계획: 자리 잡으면 types/index.ts로 옮긴다(지금은 types/index.ts 소유자가 따로 있어 여기 둔다).
 */

/** 화면에 그릴 사진 한 장. uri는 서명 주소(1시간)라 바뀌어도 cacheKey가 같으면 다시 내려받지 않는다. */
export type AvatarSource = { uri: string; cacheKey: string };

/** get_user_avatars가 돌려주는 줄(사진이 있는 사람만 온다). */
export interface AvatarVersionRow {
  user_id: string;
  version: number;
}
