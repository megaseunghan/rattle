import { faqSnippet, findFaqItem, normalizeFaqQuery, searchFaq, splitFaqHighlight, visibleFaqTopics } from '../../lib/faq/search';
import { faqImportDoneMessage, isFaqNotFound } from '../../lib/faq/format';
import { FAQ_DEFAULT_TOPICS, FAQ_EXAMPLES } from '../../lib/faq/examples';
import type { FaqItem, FaqTopic } from '../../lib/types/faq';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true } }));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { isFaqEditorRoute } = require('../../lib/faq/navigation') as typeof import('../../lib/faq/navigation');

const item = (id: string, question: string, answer: string): FaqItem => ({
  id, topic_id: 't', question, answer, photos: [], created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', updated_by_name: '김래틀',
});
const topics: FaqTopic[] = [
  { id: 't1', name: '포스·결제', items: [item('a', '포스 마감 어떻게 해요?', '오른쪽 위 마감을 눌러요.'), item('b', '카드 취소는요?', '포스에서 결제 내역을 열고 취소를 눌러요. 마감 뒤에는 카드사에 전화해요.')] },
  { id: 't2', name: '빈 주제', items: [] },
  { id: 't3', name: '오픈·마감', items: [item('c', '오픈 때 할 일은요?', 'Light 스위치를 켜요.')] },
];

test('찾기는 질문과 답 본문에서, 주제·질문 순서대로', () => {
  const hits = searchFaq(topics, '  마감 ');
  expect(hits.map(hit => hit.item.id)).toEqual(['a', 'b']);
  expect(hits[0].snippet).toBeNull();
  expect(hits[1].topicName).toBe('포스·결제');
  expect(hits[1].snippet).toContain('마감 뒤에는');
  expect(searchFaq(topics, '   ')).toEqual([]);
  expect(searchFaq(topics, 'light').map(hit => hit.item.id)).toEqual(['c']);
});

test('답 일부는 찾은 곳 앞뒤를 잘라 …을 붙인다', () => {
  const long = `${'가'.repeat(30)}마감${'나'.repeat(80)}`;
  const snippet = faqSnippet(long, '마감');
  expect(snippet?.startsWith('…')).toBe(true);
  expect(snippet?.endsWith('…')).toBe(true);
  expect(snippet).toContain('마감');
  expect(faqSnippet('없음', '마감')).toBeNull();
});

test('강조 조각은 대소문자를 가리지 않고 원문 글자를 지킨다', () => {
  expect(splitFaqHighlight('Light light', 'LIGHT')).toEqual([
    { text: 'Light', hit: true }, { text: ' ', hit: false }, { text: 'light', hit: true },
  ]);
  expect(splitFaqHighlight('그대로', '')).toEqual([{ text: '그대로', hit: false }]);
  expect(normalizeFaqQuery(' a   b ')).toBe('a b');
});

test('빈 주제는 목록에서 숨기고, 질문 한 건과 주제를 찾는다', () => {
  expect(visibleFaqTopics(topics).map(topic => topic.id)).toEqual(['t1', 't3']);
  expect(findFaqItem(topics, 'c')?.topic.name).toBe('오픈·마감');
  expect(findFaqItem(topics, 'zz')).toBeNull();
});

test('예시 질문 8개는 기본 주제 안에서 고른다', () => {
  expect(FAQ_EXAMPLES).toHaveLength(8);
  for (const example of FAQ_EXAMPLES) expect(FAQ_DEFAULT_TOPICS).toContain(example.topic);
});

test('가져온 뒤 안내 문구', () => {
  expect(faqImportDoneMessage(5, 0)).toBe('질문 5개를 가져왔어요.');
  expect(faqImportDoneMessage(3, 2)).toBe('질문 3개를 가져왔어요. 이미 있던 2개는 건너뛰었어요.');
  expect(faqImportDoneMessage(0, 4)).toBe('새로 가져온 질문이 없어요. 이미 있던 4개는 건너뛰었어요.');
});

test('사장·점장 전용 경로 판정(목록·보기는 모두에게 열림)', () => {
  for (const path of ['/faq/new', '/faq/order', '/faq/import', '/faq/new/x']) expect(isFaqEditorRoute(path)).toBe(true);
  for (const path of ['/faq', '/faq/abc', '/faq/newer', '/board/new']) expect(isFaqEditorRoute(path)).toBe(false);
});

test('없는 질문 오류 판정', () => {
  expect(isFaqNotFound({ message: 'FAQ_NOT_FOUND', code: 'P0002' })).toBe(true);
  expect(isFaqNotFound({ message: 'FAQ_FORBIDDEN' })).toBe(false);
  expect(isFaqNotFound(null)).toBe(false);
});
