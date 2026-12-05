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
function webBlocks(file: string): { dates: string; blocks: string[]; leftover: string; linkText: string } {
  const html = readFileSync(join(__dirname, '../../docs', file), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const body = html.slice(html.indexOf('</h1>') + '</h1>'.length, html.indexOf('</body>'));
  const blocks: string[] = [];
  let dates = '';
  let linkText = '';
  const blockPattern = /<(h2|li|p)\b([^>]*)>([\s\S]*?)<\/\1>/g;
  for (const match of body.matchAll(blockPattern)) {
    const [, tag, attrs, inner] = match;
    const className = /class="([^"]+)"/.exec(attrs)?.[1];
    if (className === 'links') { linkText += inner.replace(/<a\b[^>]*>[\s\S]*?<\/a>/g, ''); continue; }
    if (className === 'updated') { dates = decode(inner); continue; }
    blocks.push(`${tag}:${decode(inner)}`);
  }
  const leftover = decode(body.replace(blockPattern, ''));
  return { dates, blocks, leftover, linkText };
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

  it('목록·문단 밖에 다른 글이 없고, 링크 문단에는 링크만 있다', () => {
    const web = webBlocks(htmlFile);
    expect(web.leftover).toBe('');
    expect(decode(web.linkText).replace(/[·\s]/g, '').replace('각서비스의개인정보처리방침:', '')).toBe('');
  });

  it('같은 문장이 두 곳에 반복되지 않는다(일괄 바꾸기로 다른 절을 덮어쓰지 않았는지)', () => {
    const doc = jest.requireActual(modulePath) as LegalModule;
    const texts = doc.SECTIONS.flatMap(section => section.items.map(item => item.text));
    expect(texts.filter((text, index) => texts.indexOf(text) !== index)).toEqual([]);
  });

  it('공지일·시행일 줄이 같다', () => {
    const doc = jest.requireActual(modulePath) as LegalModule;
    expect(webBlocks(htmlFile).dates).toBe(`Rattle 운영자 · ${doc.DATES}`);
  });
});

/**
 * 공개 관문: 처리방침·약관을 공개(main merge·앱 발행)하기 전에 `LEGAL_RELEASE=1 npx jest __tests__/legal`로 돌린다.
 * 초안의 자리 표시([사용자 확인], [전문가 확인 필요], [공개 전 구현 필요] 등)가 하나라도 남으면 실패한다.
 * 평소 CI에서는 초안 상태라 건너뛴다.
 */
const releaseGate = process.env.LEGAL_RELEASE === '1' ? describe : describe.skip;
releaseGate('공개 전 자리 표시 검사', () => {
  it.each([['../../app/legal/privacy'], ['../../app/legal/terms']])('%s 에 [ ] 자리 표시가 없다', modulePath => {
    const doc = jest.requireActual(modulePath) as LegalModule;
    const all = [doc.DATES, doc.NOTICE, doc.INTRO, ...doc.SECTIONS.flatMap(s => s.items.map(i => i.text))].join('\n');
    expect(all.match(/\[[^\]]*\]/g) ?? []).toEqual([]);
  });
});
