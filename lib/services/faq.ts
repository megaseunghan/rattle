/**
 * 매장 FAQ — 모든 읽기·쓰기는 서버 RPC로만 한다(20261205180000_store_faq.sql).
 * 권한 판정(매장 사람인지, 사장·점장인지)은 서버가 하고, 여기서는 인자만 맞춘다.
 */
import { supabase } from '../supabase';
import type { FaqImportSource, FaqInput, FaqList } from '../types/faq';

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data as T;
}

/** 매장 FAQ 전체(주제 순서대로, 그 안 질문 순서대로). 찾기는 화면에서 한다. */
export function listFaq(storeId: string): Promise<FaqList> {
  return call<FaqList>('list_faq', { p_store_id: storeId });
}

/** 가져올 수 있는 다른 매장(내가 사장·점장이고 질문이 있는 곳). */
export function listFaqImportSources(storeId: string): Promise<FaqImportSource[]> {
  return call<FaqImportSource[]>('list_faq_import_sources', { p_store_id: storeId });
}

export interface FaqPhotoReservation { photos: { id: string; path: string }[] }

/** 사진 올릴 자리를 잡는다. 경로는 서버가 정한다. */
export function reserveFaqPhotos(storeId: string, count: number): Promise<FaqPhotoReservation> {
  return call<FaqPhotoReservation>('reserve_faq_photos', { p_store_id: storeId, p_count: count });
}

export interface CreateFaqItemsResult { item_ids: string[]; reused: boolean }

/**
 * 질문 쓰기. 매장 여러 곳에 한 번에 올릴 수 있다(매장마다 복사본 한 건씩, 전부 되거나 전부 안 된다).
 * requestId가 같으면 다시 보내도 같은 질문이 돌아온다(응답을 못 받았을 때 그대로 다시 보낸다).
 */
export function createFaqItems(
  requestId: string, storeIds: readonly string[], input: FaqInput, photoIds: readonly string[],
): Promise<CreateFaqItemsResult> {
  return call<CreateFaqItemsResult>('create_faq_items', {
    p_request_id: requestId, p_store_ids: [...storeIds], p_topic_name: input.topicName, p_question: input.question,
    p_answer: input.answer, p_photo_ids: [...photoIds],
  });
}

/** 질문 고치기. photoIds는 남길 사진 + 새로 올린 사진(순서대로). 더는 아무 질문도 안 쓰는 사진 경로를 돌려준다. */
export async function updateFaqItem(itemId: string, input: FaqInput, photoIds: readonly string[]): Promise<string[]> {
  const result = await call<{ photo_paths: string[] }>('update_faq_item', {
    p_item_id: itemId, p_topic_name: input.topicName, p_question: input.question, p_answer: input.answer, p_photo_ids: [...photoIds],
  });
  return result?.photo_paths ?? [];
}

/** 질문 지우기. 더는 아무 질문도 안 쓰는 사진 경로를 돌려준다(호출자가 저장소에서 치운다). */
export async function deleteFaqItem(itemId: string): Promise<string[]> {
  const result = await call<{ photo_paths: string[] }>('delete_faq_item', { p_item_id: itemId });
  return result?.photo_paths ?? [];
}

/** 주제 순서. 매장의 주제를 빠짐없이 보낸다(다른 기기에서 바뀌었으면 FAQ_STALE). */
export async function reorderFaqTopics(storeId: string, topicIds: readonly string[]): Promise<void> {
  await call<null>('reorder_faq_topics', { p_store_id: storeId, p_topic_ids: [...topicIds] });
}

/** 주제 안 질문 순서. */
export async function reorderFaqItems(topicId: string, itemIds: readonly string[]): Promise<void> {
  await call<null>('reorder_faq_items', { p_topic_id: topicId, p_item_ids: [...itemIds] });
}

export async function renameFaqTopic(topicId: string, name: string): Promise<void> {
  await call<null>('rename_faq_topic', { p_topic_id: topicId, p_name: name });
}

/** 빈 주제만 지울 수 있다(질문이 남아 있으면 FAQ_TOPIC_NOT_EMPTY). */
export async function deleteFaqTopic(topicId: string): Promise<void> {
  await call<null>('delete_faq_topic', { p_topic_id: topicId });
}

export interface ImportFaqItemsResult { item_ids: string[]; skipped: number; reused: boolean }

/** 다른 매장 질문을 지금 매장에 복사한다. 같은 주제에 같은 질문이 있으면 건너뛴다. */
export function importFaqItems(
  requestId: string, fromStoreId: string, toStoreId: string, itemIds: readonly string[],
): Promise<ImportFaqItemsResult> {
  return call<ImportFaqItemsResult>('import_faq_items', {
    p_request_id: requestId, p_from_store: fromStoreId, p_to_store: toStoreId, p_item_ids: [...itemIds],
  });
}
