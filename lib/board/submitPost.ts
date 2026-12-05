/**
 * 글 올리기 한 번: 사진 자리 잡기 → 사진 올리기 → 글 저장 → 푸시 요청.
 * 중간에 실패해 다시 누르면 이미 끝난 단계(잡은 자리·올린 사진·같은 요청 ID)를 이어서 쓴다.
 */
import { createBoardPosts, requestBoardPush, reserveBoardPhotos, type BoardPhotoReservation } from '../services/board';
import { uploadBoardPhotoBytes } from '../services/boardPhotos';
import { prepareBoardPhotoBytes } from '../media/boardPhoto';
import { UserFacingError } from '../utils/error';
import type { BoardPostInput } from '../types/board';

/** 다시 시도할 때 이어 쓰는 진행 상태. 화면이 살아 있는 동안 하나를 들고 있는다. */
export interface BoardSubmitSession {
  requestId: string;
  /** 잡아 둔 사진 자리와, 그 자리를 잡을 때의 사진 목록. */
  reservation: { signature: string; value: BoardPhotoReservation } | null;
  /** 이미 올라간 사진 경로. */
  uploaded: Set<string>;
}

export function newBoardSubmitSession(requestId: string): BoardSubmitSession {
  return { requestId, reservation: null, uploaded: new Set() };
}

export interface BoardSubmitArgs {
  /** 사진 자리를 잡을 매장(지금 매장). */
  storeId: string;
  /** 올릴 매장들(공지가 아니면 한 곳). */
  storeIds: readonly string[];
  input: BoardPostInput;
  /** 고른 사진의 기기 안 주소. */
  photoUris: readonly string[];
}

async function uploadPhotos(session: BoardSubmitSession, storeId: string, uris: readonly string[]): Promise<string | null> {
  if (!uris.length) return null;
  const signature = uris.join('\n');
  // 사진을 바꿨으면 자리를 새로 잡는다(예전 자리는 글에 붙지 않아 아무에게도 보이지 않는다).
  if (session.reservation?.signature !== signature) {
    session.reservation = { signature, value: await reserveBoardPhotos(storeId, uris.length) };
    session.uploaded = new Set();
  }
  const { set_id: setId, photos } = session.reservation.value;
  if (photos.length !== uris.length) throw new UserFacingError('사진을 올리지 못했어요. 다시 시도해 주세요.');
  for (let index = 0; index < uris.length; index += 1) {
    const path = photos[index].path;
    if (session.uploaded.has(path)) continue;
    let bytes: ArrayBuffer;
    try { bytes = await prepareBoardPhotoBytes(uris[index]); }
    catch (error) {
      if (error instanceof UserFacingError) throw error;
      throw new UserFacingError(`${index + 1}번째 사진을 열지 못했어요. 그 사진을 빼고 다시 올려 주세요.`);
    }
    try { await uploadBoardPhotoBytes(path, bytes); }
    catch { throw new UserFacingError('사진을 올리지 못했어요. 연결을 확인하고 다시 시도해 주세요.'); }
    session.uploaded.add(path);
  }
  return setId;
}

/** 글을 올리고 만든 글 ID들을 돌려준다. 푸시 요청은 기다리지 않는다(실패해도 글은 남는다). */
export async function submitBoardPost(session: BoardSubmitSession, args: BoardSubmitArgs): Promise<string[]> {
  const photoSetId = await uploadPhotos(session, args.storeId, args.photoUris);
  const result = await createBoardPosts(session.requestId, args.storeIds, args.input, photoSetId);
  void requestBoardPush({ postIds: result.post_ids });
  return result.post_ids;
}
