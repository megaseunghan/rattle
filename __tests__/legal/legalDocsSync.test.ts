/**
 * 앱 안 처리방침·약관(app/legal/*.tsx)과 공개 웹(docs/*.html)은 같은 글이어야 한다(배포 전 고정 점검 3·4번).
 * 앱 화면의 모든 문장이 웹 본문에 그대로 있는지 확인한다. 한쪽만 고치면 실패한다.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

jest.mock('expo-router', () => ({ router: { back: jest.fn() } }));

type LegalModule = typeof import('../../app/legal/privacy');

function webText(file: string): string {
  const html = readFileSync(join(__dirname, '../../docs', file), 'utf8');
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function appSentences(doc: LegalModule): string[] {
  const items = doc.SECTIONS.flatMap(section => [
    section.title,
    ...section.items.flatMap(item => [item.label ?? '', item.text]),
  ]);
  return [doc.DATES, doc.NOTICE, doc.INTRO, ...items].filter(Boolean);
}

describe.each([
  ['처리방침', '../../app/legal/privacy', 'privacy-policy.html'],
  ['이용약관', '../../app/legal/terms', 'terms.html'],
])('%s 앱·웹 본문', (_name, modulePath, htmlFile) => {
  it('앱 화면의 모든 문장이 공개 웹에 그대로 있다', () => {
    const doc = jest.requireActual(modulePath) as LegalModule;
    const web = webText(htmlFile);
    const sentences = appSentences(doc);
    expect(sentences.length).toBeGreaterThan(10);
    expect(sentences.filter(sentence => !web.includes(sentence))).toEqual([]);
  });

  it('공개 웹의 절 제목 수가 앱과 같다', () => {
    const doc = jest.requireActual(modulePath) as LegalModule;
    const html = readFileSync(join(__dirname, '../../docs', htmlFile), 'utf8');
    expect((html.match(/<h2>/g) ?? []).length).toBe(doc.SECTIONS.length);
  });
});
