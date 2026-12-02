import {
  changedCounts, checkLabel, daysSince, formatQuantity, groupByCategory, josa, lastCheckLine,
  parseQuantityInput, staleCategories, staleNotice, stockAccessibilityLabel, stockStatus, type CategoryCheck,
} from '../../lib/utils/stockCheck';

const item = (id: string, name: string, category: string, current_stock: number, min_stock = 0, unit = '개') =>
  ({ id, name, category, current_stock, min_stock, unit });
const now = new Date(2026, 10, 29, 15, 0, 0);
const at = (days: number, hour = 10, minute = 12) => new Date(2026, 10, 29 - days, hour, minute).toISOString();

describe('stockStatus', () => {
  test('0 이하는 다 떨어짐, 기준 이하는 적음, 기준 0이면 남아 있는 한 정상', () => {
    expect(stockStatus({ current_stock: 0, min_stock: 0 })).toBe('out');
    expect(stockStatus({ current_stock: 4, min_stock: 6 })).toBe('low');
    expect(stockStatus({ current_stock: 6, min_stock: 6 })).toBe('low');
    expect(stockStatus({ current_stock: 7, min_stock: 6 })).toBe('ok');
    expect(stockStatus({ current_stock: 3, min_stock: 0 })).toBe('ok');
  });
});

describe('수량 표기', () => {
  test('천 단위 쉼표와 소수 둘째 자리', () => {
    expect(formatQuantity(18010)).toBe('18,010');
    expect(formatQuantity(4.2)).toBe('4.2');
    expect(formatQuantity(1.234)).toBe('1.23');
    expect(formatQuantity(100)).toBe('100');
    expect(formatQuantity(0)).toBe('0');
    expect(formatQuantity(1234567.5)).toBe('1,234,567.5');
    expect(formatQuantity(10.5)).toBe('10.5');
  });
  test('화면 읽기 라벨에 기준 수량', () => {
    expect(stockAccessibilityLabel(item('a', '아보카도', '식자재', 9, 15))).toBe('아보카도, 9개, 기준 15개보다 적어요');
    expect(stockAccessibilityLabel(item('b', '얼음', '식자재', 0, 0, 'kg'))).toBe('얼음, 0kg, 다 떨어졌어요');
    expect(stockAccessibilityLabel(item('c', '컵', '비품', 1200, 100))).toBe('컵, 1,200개');
  });
});

describe('groupByCategory', () => {
  test('매장 분류 순서 → 나머지 이름순, 카드 안은 적은 품목 먼저 이름순, 빈 분류 제외', () => {
    const groups = groupByCategory([
      item('1', '닭다리살', '식자재', 4.2, 1, 'kg'), item('2', '얼음', '식자재', 0), item('3', '아보카도', '식자재', 9, 15),
      item('4', '컵', '비품', 1200, 100), item('5', '소주', '기타', 3),
    ], ['식자재', '주류', '비품']);
    expect(groups.map(group => group.category)).toEqual(['식자재', '비품', '기타']);
    expect(groups[0].items.map(entry => entry.name)).toEqual(['아보카도', '얼음', '닭다리살']);
    expect(groups[0].lowCount).toBe(2);
  });
});

describe('마지막 확인 글', () => {
  test('오늘·어제·N일 전·방금·기록 없음', () => {
    expect(checkLabel({ checked_at: at(0) }, now)).toBe('오늘 오전 10:12 확인');
    expect(checkLabel({ checked_at: at(0) }, now, true)).toBe('오늘 10:12 확인');
    expect(checkLabel({ checked_at: at(0, 13, 5) }, now)).toBe('오늘 오후 1:05 확인');
    expect(checkLabel({ checked_at: new Date(now.getTime() - 10_000).toISOString() }, now)).toBe('방금 확인');
    expect(checkLabel({ checked_at: at(1, 23, 59) }, now)).toBe('어제 확인');
    expect(checkLabel({ checked_at: at(12) }, now)).toBe('12일 전 확인');
    expect(checkLabel(null, now)).toBe('확인 기록 없어요');
  });
  test('시트 위 한 줄에 확인한 사람', () => {
    expect(lastCheckLine({ category: '비품', checked_at: at(12), checked_by_name: '이도윤' }, now)).toBe('마지막 확인 12일 전 · 이도윤');
    expect(lastCheckLine({ category: '비품', checked_at: at(0), checked_by_name: null }, now)).toBe('마지막 확인 오늘 오전 10:12');
    expect(lastCheckLine(null, now)).toBe('아직 확인 기록이 없어요');
  });
  test('달력 날짜로 센다(자정 넘으면 하루)', () => {
    expect(daysSince(at(1, 23, 59), new Date(2026, 10, 29, 0, 1))).toBe(1);
  });
});

describe('7일 안내', () => {
  const groups = [{ category: '식자재' }, { category: '비품' }, { category: '주류' }, { category: '기타' }];
  const checks = new Map<string, CategoryCheck>([
    ['식자재', { category: '식자재', checked_at: at(0), checked_by_name: null }],
    ['비품', { category: '비품', checked_at: at(12), checked_by_name: null }],
    ['주류', { category: '주류', checked_at: at(7), checked_by_name: null }],
  ]);
  test('기록이 있고 7일 이상만 오래된 순, 기록 없는 분류는 안내 안 함', () => {
    expect(staleCategories(groups, checks, now)).toEqual([{ category: '비품', days: 12 }, { category: '주류', days: 7 }]);
  });
  test('안내 글과 조사', () => {
    expect(staleNotice([{ category: '비품', days: 12 }])).toBe('비품은 12일 동안 확인하지 않았어요');
    expect(staleNotice([{ category: '식자재', days: 8 }])).toBe('식자재는 8일 동안 확인하지 않았어요');
    expect(staleNotice([{ category: '비품', days: 12 }, { category: '주류', days: 7 }])).toBe('비품 등 2개 분류를 7일 이상 확인하지 않았어요');
    expect(staleNotice([])).toBeNull();
    expect(josa('ABC', '은', '는')).toBe('는');
  });
});

describe('확인 시트 입력', () => {
  test('쉼표 허용, 음수·글자·빈칸은 무효', () => {
    expect(parseQuantityInput('1,200')).toBe(1200);
    expect(parseQuantityInput('4.5')).toBe(4.5);
    expect(parseQuantityInput('')).toBeNull();
    expect(parseQuantityInput('-1')).toBeNull();
    expect(parseQuantityInput('abc')).toBeNull();
  });
  test('바뀐 품목만 보내고 무효 입력은 따로', () => {
    const items = [item('a', '컵', '비품', 1200), item('b', '빨대', '비품', 2000), item('c', '냅킨', '비품', 3400)];
    expect(changedCounts(items, { a: '1,200', b: '1900', c: '' })).toEqual({ counts: [{ id: 'b', current_stock: 1900 }], invalid: ['c'] });
  });
});
