/**
 * 질문 저장 한 번: (새 사진이 있으면) 사진 자리 잡기 → 사진 올리기 → 질문 저장.
 * 중간에 실패해 다시 누르면 이미 끝난 단계(잡은 자리·올린 사진·같은 요청 ID)를 이어서 쓴다.
 */
import { createFaqItems, reserveFaqPhotos, updateFaqItem, type FaqPhotoReservation } from '../services/faq';
import { uploadFaqPhotoBytes } from '../services/faqPhotos';
import { prepareBoardPhotoBytes } from '../media/boardPhoto';
import { UserFacingError } from '../utils/error';
import type { FaqInput } from '../types/faq';

/** 쓰기 화면의 사진 한 장: 이미 붙어 있던 사진(고치기) 또는 새로 고른 사진. */
export type FaqDraftPhoto =
  | { kind: 'saved'; id: string; path: string }
  | { kind: 'new'; uri: string };

export function faqDraftPhotoKey(photo: FaqDraftPhoto): string {
  return photo.kind === 'saved' ? `saved:${photo.id}` : `new:${photo.uri}`;
}

/** 다시 시도할 때 이어 쓰는 진행 상태. 화면이 살아 있는 동안 하나를 들고 있는다. */
export interface FaqSubmitSession {
  requestId: string;
  /** 잡아 둔 사진 자리와, 그 자리를 잡을 때의 새 사진 목록. */
  reservation: { signature: string; value: FaqPhotoReservation } | null;
  /** 이미 올라간 사진 경로. */
  uploaded: Set<string>;
  /** 새로 쓰기에서 서버로 보낸 내용들(매장·주제·질문·답·사진). 응답을 못 받은 뒤 고쳐서 다시 보냈는지 알아보는 데 쓴다. */
  sent: Set<string>;
}

export function newFaqSubmitSession(requestId: string): FaqSubmitSession {
  return { requestId, reservation: null, uploaded: new Set(), sent: new Set() };
}

export interface FaqSubmitArgs {
  /** 사진 자리를 잡을 매장(지금 매장). */
  storeId: string;
  /** 새로 쓸 때 올릴 매장들. 고칠 때는 쓰지 않는다. */
  storeIds: readonly string[];
  input: FaqInput;
  photos: readonly FaqDraftPhoto[];
  /** 있으면 고치기. */
  editItemId?: string;
}

export interface FaqSubmitResult {
  itemIds: string[];
  removedPaths: string[];
  /**
   * 앞서 보낸 요청이 이미 서버에 들어가 있었고(응답만 못 받음), 그 뒤 내용을 바꿔 다시 보낸 경우.
   * 서버는 같은 요청 ID로 처음 들어간 질문을 그대로 돌려주므로 바꾼 내용은 반영되지 않았다. 화면이 따로 안내한다.
   */
  savedEarlierVersion: boolean;
}

/** 서버가 확실히 거절한 오류(PostgREST 오류 코드가 있음). 연결 끊김·응답 유실은 여기 들지 않는다. */
function isServerRejection(error: unknown): boolean {
  return typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string' && !!(error as { code: string }).code;
}

function contentSignature(args: FaqSubmitArgs): string {
  return JSON.stringify([[...args.storeIds].sort(), args.input.topicName, args.input.question, args.input.answer, args.photos.map(faqDraftPhotoKey)]);
}

async function uploadNewPhotos(session: FaqSubmitSession, storeId: string, uris: readonly string[]): Promise<string[]> {
  if (!uris.length) return [];
  const signature = uris.join('\n');
  // 고른 사진이 바뀌었으면 자리를 새로 잡는다(예전 자리는 질문에 붙지 않아 아무에게도 보이지 않는다).
  if (session.reservation?.signature !== signature) {
    session.reservation = { signature, value: await reserveFaqPhotos(storeId, uris.length) };
    session.uploaded = new Set();
  }
  const { photos } = session.reservation.value;
  if (photos.length !== uris.length) throw new UserFacingError('사진을 올리지 못했어요. 다시 시도해 주세요.');
  for (let index = 0; index < uris.length; index += 1) {
    const path = photos[index].path;
    if (session.uploaded.has(path)) continue;
    let bytes: ArrayBuffer;
    try { bytes = await prepareBoardPhotoBytes(uris[index]); }
    catch (error) {
      if (error instanceof UserFacingError) throw error;
      throw new UserFacingError('사진 한 장을 열지 못했어요. 그 사진을 빼고 다시 저장해 주세요.');
    }
    try { await uploadFaqPhotoBytes(path, bytes); }
    catch { throw new UserFacingError('사진을 올리지 못했어요. 연결을 확인하고 다시 시도해 주세요.'); }
    session.uploaded.add(path);
  }
  return photos.map(photo => photo.id);
}

/** 질문을 저장한다. 고치기면 더는 아무 질문도 안 쓰는 사진 경로를 함께 돌려준다(호출자가 파일을 치운다). */
export async function submitFaq(session: FaqSubmitSession, args: FaqSubmitArgs): Promise<FaqSubmitResult> {
  const newUris = args.photos.flatMap(photo => (photo.kind === 'new' ? [photo.uri] : []));
  const newIds = await uploadNewPhotos(session, args.storeId, newUris);
  let next = 0;
  const photoIds = args.photos.map(photo => (photo.kind === 'saved' ? photo.id : newIds[next++]));
  if (args.editItemId) {
    const removedPaths = await updateFaqItem(args.editItemId, args.input, photoIds);
    return { itemIds: [args.editItemId], removedPaths, savedEarlierVersion: false };
  }
  const signature = contentSignature(args);
  const sentBefore = [...session.sent];
  session.sent.add(signature);
  let result: Awaited<ReturnType<typeof createFaqItems>>;
  try {
    result = await createFaqItems(session.requestId, args.storeIds, args.input, photoIds);
  } catch (error) {
    // 서버가 오류 코드로 거절한 내용은 저장되지 않았다(트랜잭션 전체 취소). 나중 비교에서 빼서 잘못된 '이미 올라갔어요'를 막는다.
    if (isServerRejection(error) && !sentBefore.includes(signature)) session.sent.delete(signature);
    throw error;
  }
  const savedEarlierVersion = result.reused && sentBefore.some(previous => previous !== signature);
  return { itemIds: result.item_ids, removedPaths: [], savedEarlierVersion };
}
