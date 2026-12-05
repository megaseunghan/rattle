/**
 * 매장 FAQ(자주 묻는 질문, S60~S64) 타입. 서버 RPC(20261205180000_store_faq.sql)가 돌려주는 JSON 모양 그대로다.
 * 통합 계획: 자리 잡으면 types/index.ts로 옮긴다(지금은 types/index.ts 소유자가 따로 있어 여기 둔다).
 */
import type { BoardRole } from './board';

export type FaqRole = BoardRole;

export const FAQ_PHOTO_MAX = 5;
export const FAQ_TOPIC_MAX = 20;
export const FAQ_QUESTION_MAX = 100;
export const FAQ_ANSWER_MAX = 4000;

export interface FaqPhoto { id: string; path: string }

export interface FaqItem {
  id: string;
  topic_id: string;
  question: string;
  answer: string;
  photos: FaqPhoto[];
  created_at: string;
  updated_at: string;
  updated_by_name: string;
}

export interface FaqTopic {
  id: string;
  name: string;
  /** 순서대로. 질문이 없는 주제도 온다(목록은 숨기고, 쓰기 칩·순서 화면은 보인다). */
  items: FaqItem[];
}

export interface FaqList {
  role: FaqRole;
  /** 사장·점장이면 true. 화면은 쓰기 버튼을 숨기기만 하고 서버가 다시 막는다. */
  can_edit: boolean;
  topics: FaqTopic[];
}

export interface FaqImportSource { store_id: string; name: string; count: number }

/** 쓰기·고치기 입력. 주제는 이름으로 보낸다(없으면 서버가 만든다). */
export interface FaqInput { topicName: string; question: string; answer: string }
