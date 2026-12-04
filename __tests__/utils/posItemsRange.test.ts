import { parsePosRangeParam, posItemsHref } from '../../lib/utils/posItemsRange';

// S24 품목별 매출 주소의 조회 범위(영업일 시작·끝). 서버는 '2026-10-31T15:00:00+00:00'처럼 '+' 시간대로 준다.
// 외부 링크는 expo-router가 '%2B'를 '+'로 푼 채 쿼리를 다시 읽어 '+'가 공백이 된다(2026-12-04 시뮬레이터 확인).
describe('parsePosRangeParam', () => {
  it("'+' 시간대가 공백으로 바뀌어 와도 같은 시각으로 읽는다", () => {
    expect(parsePosRangeParam('2026-10-31T15:00:00 00:00')).toBe('2026-10-31T15:00:00.000Z');
    expect(parsePosRangeParam('2026-10-31T15:00:00 09:00')).toBe('2026-10-31T06:00:00.000Z');
  });

  it('실제 expo-router 링크 해석을 거친 값도 같은 시각으로 읽는다', () => {
    const { extractExpoPathFromURL } = require('expo-router/build/fork/extractPathFromURL');
    const path: string = extractExpoPathFromURL([], 'rattle://pos/2026-11-01?from=2026-10-31T15%3A00%3A00%2B00%3A00&to=2026-11-01T15%3A00%3A00%2B00%3A00');
    const from = new URL(path, 'https://e.com').searchParams.get('from');
    expect(parsePosRangeParam(from)).toBe('2026-10-31T15:00:00.000Z');
  });

  it('소수 초는 3자리로 맞춰 읽는다(Hermes는 3자리 밖을 다르게 읽을 수 있음)', () => {
    expect(parsePosRangeParam('2026-10-31T15:00:00.123456+00:00')).toBe('2026-10-31T15:00:00.123Z');
    expect(parsePosRangeParam('2026-10-31T15:00:00.5Z')).toBe('2026-10-31T15:00:00.500Z');
  });

  it("'+'·'-'·Z 형식은 그대로 같은 시각으로 읽는다", () => {
    expect(parsePosRangeParam('2026-10-31T15:00:00+00:00')).toBe('2026-10-31T15:00:00.000Z');
    expect(parsePosRangeParam('2026-10-31T15:00:00-03:00')).toBe('2026-10-31T18:00:00.000Z');
    expect(parsePosRangeParam('2026-10-31T15:00:00.000Z')).toBe('2026-10-31T15:00:00.000Z');
  });

  it('시간대가 없거나 날짜가 아닌 값·여러 값은 읽지 않는다', () => {
    expect(parsePosRangeParam('2026-10-31T15:00:00')).toBeNull();
    expect(parsePosRangeParam('2026-10-31')).toBeNull();
    expect(parsePosRangeParam('2026-13-45T99:00:00Z')).toBeNull();
    expect(parsePosRangeParam('hello')).toBeNull();
    expect(parsePosRangeParam('')).toBeNull();
    expect(parsePosRangeParam(undefined)).toBeNull();
    expect(parsePosRangeParam(['2026-10-31T15:00:00Z', '2026-11-01T15:00:00Z'])).toBeNull();
  });
});

describe('posItemsHref', () => {
  it("주소에는 '+'가 없는 Z 형식으로 넣는다", () => {
    const href = posItemsHref('2026-11-01', '2026-10-31T15:00:00+00:00', '2026-11-01T15:00:00+00:00');
    expect(href).toBe('/pos/2026-11-01?from=2026-10-31T15%3A00%3A00.000Z&to=2026-11-01T15%3A00%3A00.000Z');
    expect(href).not.toContain('%2B');
  });

  it('범위를 읽지 못하면 주소를 만들지 않는다', () => {
    expect(posItemsHref('2026-11-01', 'bad', '2026-11-01T15:00:00+00:00')).toBeNull();
    expect(posItemsHref('2026-11-01', '2026-11-01T15:00:00+00:00', '2026-10-31T15:00:00+00:00')).toBeNull();
  });
});
