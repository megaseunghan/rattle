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

/** 한 번에 줄이고 올리는 사진 수. 휴대폰 메모리와 연결을 생각해 셋까지만. */
export const BOARD_PHOTO_CONCURRENCY = 3;
/** 올리기가 끊기면 잠깐 쉬었다가 그 사진만 한 번 더 올려 본다(같은 자리에 덮어쓴다). */
const UPLOAD_ATTEMPTS = 2;
export const BOARD_PHOTO_RETRY_DELAY_MS = 600;
const wait = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });

async function uploadOne(uri: string, path: string, index: number): Promise<void> {
  let bytes: ArrayBuffer;
  try { bytes = await prepareBoardPhotoBytes(uri); }
  catch (error) {
    if (error instanceof UserFacingError) throw error;
    throw new UserFacingError(`${index + 1}번째 사진을 열지 못했어요. 그 사진을 빼고 다시 올려 주세요.`);
  }
  for (let attempt = 1; ; attempt += 1) {
    try { await uploadBoardPhotoBytes(path, bytes); return; }
    catch {
      if (attempt >= UPLOAD_ATTEMPTS) throw new UserFacingError('사진을 올리지 못했어요. 연결을 확인하고 다시 시도해 주세요.');
      await wait(BOARD_PHOTO_RETRY_DELAY_MS);
    }
  }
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
  // 아직 안 올라간 사진만, 셋씩 동시에 줄이고 올린다. 하나가 실패하면 새 사진은 더 시작하지 않고,
  // 이미 시작한 사진은 끝까지 기다린다(다시 누르면 실패한 사진부터 이어서 올린다).
  const pending = photos.map((photo, index) => ({ path: photo.path, index })).filter(item => !session.uploaded.has(item.path));
  const failures: { index: number; error: unknown }[] = [];
  let next = 0;
  const worker = async () => {
    while (next < pending.length && !failures.length) {
      const item = pending[next];
      next += 1;
      try {
        await uploadOne(uris[item.index], item.path, item.index);
        session.uploaded.add(item.path);
      } catch (error) { failures.push({ index: item.index, error }); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(BOARD_PHOTO_CONCURRENCY, pending.length) }, worker));
  // 여러 장이 실패하면 앞 번호 사진의 안내를 보인다.
  if (failures.length) throw [...failures].sort((a, b) => a.index - b.index)[0].error;
  return setId;
}

/** 글을 올리고 만든 글 ID들을 돌려준다. 푸시 요청은 기다리지 않는다(실패해도 글은 남는다). */
export async function submitBoardPost(session: BoardSubmitSession, args: BoardSubmitArgs): Promise<string[]> {
  const photoSetId = await uploadPhotos(session, args.storeId, args.photoUris);
  const result = await createBoardPosts(session.requestId, args.storeIds, args.input, photoSetId);
  void requestBoardPush({ postIds: result.post_ids });
  return result.post_ids;
}
