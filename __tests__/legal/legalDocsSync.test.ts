/**
 * 앱 안 처리방침·약관(app/legal/*.tsx)과 공개 웹(docs/*.html)은 같은 글이어야 한다(배포 전 고정 점검 3·4번).
 * 웹 본문의 제목·문단·목록을 순서대로 뽑아 앱 화면의 블록 목록과 한 줄씩 맞춰 본다.
 * 한쪽만 고치거나, 순서를 바꾸거나, 웹에만 줄을 더하면 실패한다. 웹 맨 아래 링크 문단(class="links")만 웹 전용이다.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

jest.mock('expo-router', () => ({ router: { back: jest.fn() } }));

type LegalModule = typeof import('../../app/legal/privacy');

function decode(text: string): string {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

/** 웹 본문 블록: h1 다음부터 순서대로 'h2:제목', 'li:본문', 'p:본문'. 날짜 줄과 링크 문단은 따로 본다. */
function webBlocks(file: string): { dates: string; blocks: string[] } {
  const html = readFileSync(join(__dirname, '../../docs', file), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const body = html.slice(html.indexOf('</h1>'));
  const blocks: string[] = [];
  let dates = '';
  for (const match of body.matchAll(/<(h2|li|p)( class="([^"]+)")?>([\s\S]*?)<\/\1>/g)) {
    const [, tag, , className, inner] = match;
    if (className === 'links') continue;
    if (className === 'updated') { dates = decode(inner); continue; }
    blocks.push(`${tag}:${decode(inner)}`);
  }
  return { dates, blocks };
}

function appBlocks(doc: LegalModule): string[] {
  const head = [`p:${doc.NOTICE}`, ...(doc.INTRO ? [`p:${doc.INTRO}`] : [])];
  return [
    ...head,
    ...doc.SECTIONS.flatMap(section => [
      `h2:${section.title}`,
      ...section.items.map(item => `${item.type}:${item.label ? `${item.label}: ` : ''}${item.text}`),
    ]),
  ];
}

describe.each([
  ['처리방침', '../../app/legal/privacy', 'privacy-policy.html'],
  ['이용약관', '../../app/legal/terms', 'terms.html'],
])('%s 앱·웹 본문', (_name, modulePath, htmlFile) => {
  it('제목·문단·목록이 같은 순서로 같은 글이다', () => {
    const doc = jest.requireActual(modulePath) as LegalModule;
    const web = webBlocks(htmlFile);
    const app = appBlocks(doc);
    expect(app.length).toBeGreaterThan(10);
    expect(web.blocks).toEqual(app);
  });

  it('공지일·시행일 줄이 같다', () => {
    const doc = jest.requireActual(modulePath) as LegalModule;
    expect(webBlocks(htmlFile).dates).toBe(`Rattle 운영자 · ${doc.DATES}`);
  });
});
