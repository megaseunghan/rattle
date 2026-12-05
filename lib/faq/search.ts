/** FAQ 찾기·글자 강조. 화면이 쓰는 순수 함수만 둔다(서버는 목록 전체를 주고 찾기는 기기에서 한다). */
import type { FaqItem, FaqTopic } from '../types/faq';

export interface FaqHit { item: FaqItem; topicName: string; /** 답에서 찾은 곳 앞뒤를 잘라 보여 줄 글. 질문에서만 찾았으면 null. */ snippet: string | null }
export interface FaqTextPart { text: string; hit: boolean }

/** 찾을 말을 정리한다(앞뒤 공백 제거, 연속 공백 한 칸). */
export function normalizeFaqQuery(query: string): string {
  return query.trim().replace(/\s+/g, ' ');
}

/** 대소문자를 가리지 않고 찾는다(한글은 그대로). */
function indexOfLoose(text: string, query: string): number {
  return text.toLocaleLowerCase('ko-KR').indexOf(query.toLocaleLowerCase('ko-KR'));
}

const SNIPPET_BEFORE = 12;
const SNIPPET_LENGTH = 60;

/** 답에서 찾은 곳 앞뒤를 한 줄로 자른다. */
export function faqSnippet(answer: string, query: string): string | null {
  const flat = answer.replace(/\s+/g, ' ').trim();
  const at = indexOfLoose(flat, query);
  if (at < 0) return null;
  const start = Math.max(0, at - SNIPPET_BEFORE);
  const end = Math.min(flat.length, start + SNIPPET_LENGTH);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

/** 질문과 답 본문에서 찾는다. 주제 순서·질문 순서를 지킨다. 빈 말이면 빈 목록. */
export function searchFaq(topics: readonly FaqTopic[], rawQuery: string): FaqHit[] {
  const query = normalizeFaqQuery(rawQuery);
  if (!query) return [];
  const hits: FaqHit[] = [];
  for (const topic of topics) {
    for (const item of topic.items) {
      const inQuestion = indexOfLoose(item.question, query) >= 0;
      const snippet = faqSnippet(item.answer, query);
      if (inQuestion || snippet) hits.push({ item, topicName: topic.name, snippet: inQuestion ? null : snippet });
    }
  }
  return hits;
}

/** 찾은 글자를 강조할 수 있게 조각낸다. */
export function splitFaqHighlight(text: string, rawQuery: string): FaqTextPart[] {
  const query = normalizeFaqQuery(rawQuery);
  if (!query) return [{ text, hit: false }];
  const parts: FaqTextPart[] = [];
  const lower = text.toLocaleLowerCase('ko-KR');
  const needle = query.toLocaleLowerCase('ko-KR');
  let from = 0;
  for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, from)) {
    if (at > from) parts.push({ text: text.slice(from, at), hit: false });
    parts.push({ text: text.slice(at, at + needle.length), hit: true });
    from = at + needle.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), hit: false });
  return parts.length ? parts : [{ text, hit: false }];
}

/** 질문이 있는 주제만(목록은 빈 주제를 숨긴다). */
export function visibleFaqTopics(topics: readonly FaqTopic[]): FaqTopic[] {
  return topics.filter(topic => topic.items.length > 0);
}

/** 질문 한 건과 그 주제를 찾는다. */
export function findFaqItem(topics: readonly FaqTopic[], itemId: string): { item: FaqItem; topic: FaqTopic } | null {
  for (const topic of topics) {
    const item = topic.items.find(entry => entry.id === itemId);
    if (item) return { item, topic };
  }
  return null;
}
