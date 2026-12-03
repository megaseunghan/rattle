import {
  packOf, packsToQuantity, parsePackCountInput, parsePackSizeInput, wholePacks,
} from '../../lib/utils/pack';
import { packDraftOf, packFromDraft, packPayload } from '../../lib/utils/packDraft';
import {
  changedCounts, draftToQuantity, formatMinStock, openedPackNotice, formatStockAmount, initialCountText, stockAccessibilityLabel, stockAmountParts,
} from '../../lib/utils/stockCheck';

const milk = { id: 'm', name: '우유', category: '식자재', current_stock: 18500, min_stock: 4000, unit: 'ml', pack_size: 1000, pack_label: '팩' };

describe('묶음 판정 (RQ-25: 뜯은 묶음은 뺀다)', () => {
  test('묶음이 비었거나 잘못되면 null', () => {
    expect(packOf({})).toBeNull();
    expect(packOf({ pack_size: 1000, pack_label: null })).toBeNull();
    expect(packOf({ pack_size: 0, pack_label: '팩' })).toBeNull();
    expect(packOf({ pack_size: 1000, pack_label: '상자' })).toBeNull();
    expect(packOf({ pack_size: '750' as unknown as number, pack_label: '병' })).toEqual({ size: 750, label: '병' });
  });

  test('온전한 묶음만 정수로 센다', () => {
    const pack = { size: 1000, label: '팩' as const };
    expect(wholePacks(18500, pack)).toBe(18);
    expect(wholePacks(18000, pack)).toBe(18);
    expect(wholePacks(999, pack)).toBe(0);
    expect(wholePacks(-5, pack)).toBe(0);
    // 0.3 / 0.1 = 2.9999… 같은 나눗셈 오차로 하나 덜 세지 않는다
    expect(wholePacks(0.3, { size: 0.1, label: '팩' })).toBe(3);
  });

  test('묶음 수 → 저장할 양', () => {
    expect(packsToQuantity(18, { size: 1000, label: '팩' })).toBe(18000);
    expect(packsToQuantity(3, { size: 0.1, label: '팩' })).toBe(0.3);
  });

  test('묶음 수 입력은 0 이상의 정수만', () => {
    expect(parsePackCountInput('18')).toBe(18);
    expect(parsePackCountInput('0')).toBe(0);
    expect(parsePackCountInput('1,200')).toBe(1200);
    expect(parsePackCountInput('18.5')).toBeNull();
    expect(parsePackCountInput('-1')).toBeNull();
    expect(parsePackCountInput('')).toBeNull();
    expect(parsePackCountInput('100001')).toBeNull();
  });

  test('묶음 크기 입력은 0보다 크고 한계 이하', () => {
    expect(parsePackSizeInput('1000')).toBe(1000);
    expect(parsePackSizeInput('0.5')).toBe(0.5);
    expect(parsePackSizeInput('0')).toBeNull();
    expect(parsePackSizeInput('abc')).toBeNull();
    expect(parsePackSizeInput('1000001')).toBeNull();
  });
});

describe('재고 화면 글 (묶음)', () => {
  test("카드: '18팩 · 18,500ml', 묶음 없으면 예전 그대로", () => {
    expect(stockAmountParts(milk)).toEqual({ main: '18팩', sub: '18,500ml' });
    expect(formatStockAmount(milk)).toBe('18팩 · 18,500ml');
    expect(formatStockAmount({ current_stock: 9, unit: '개' })).toBe('9개');
    expect(formatStockAmount({ current_stock: 500, unit: 'ml', pack_size: 1000, pack_label: '팩' })).toBe('0팩 · 500ml');
  });

  test('기준은 묶음의 정수배면 묶음으로, 아니면 품목 단위로', () => {
    expect(formatMinStock(milk)).toBe('4팩');
    expect(formatMinStock({ ...milk, min_stock: 1500 })).toBe('1,500ml');
    expect(formatMinStock({ min_stock: 6, unit: '롤' })).toBe('6롤');
  });

  test('정수배가 아닌 기준은 묶음으로 바꾸지 않는다(1.5팩으로 보이지 않게)', () => {
    expect(formatMinStock({ ...milk, min_stock: 2500 })).toBe('2,500ml');
  });

  test('화면 읽기 라벨에 묶음과 기준 묶음', () => {
    expect(stockAccessibilityLabel({ ...milk, current_stock: 3000 })).toBe('우유, 3팩 · 3,000ml, 기준 4팩보다 적어요');
  });
});

describe('확인 시트 입력 (묶음 수)', () => {
  test('뜯은 묶음 안내는 이 분류의 묶음 이름과 맞는 조사로', () => {
    expect(openedPackNotice([milk, { pack_size: 750, pack_label: '병' }])).toBe('뜯은 팩·병은 빼고 남은 것만 세어 주세요.');
    expect(openedPackNotice([{ pack_size: 10, pack_label: '박스' }])).toBe('뜯은 박스는 빼고 남은 것만 세어 주세요.');
    expect(openedPackNotice([{}])).toBeNull();
  });

  test('처음 글은 온전한 묶음 수', () => {
    expect(initialCountText(milk)).toBe('18');
    expect(initialCountText({ current_stock: 1234.5, unit: 'g' })).toBe('1234.5');
  });

  test('묶음 품목은 정수 묶음 수만 받아 품목 단위로 바꾼다', () => {
    expect(draftToQuantity(milk, '17')).toBe(17000);
    expect(draftToQuantity(milk, '17.5')).toBeNull();
    expect(draftToQuantity({}, '17.5')).toBe(17.5);
  });

  test('바뀐 품목만 보내고, 그대로 둔 묶음 품목은 뜯은 양을 지우지 않는다', () => {
    const avocado = { id: 'a', name: '아보카도', category: '식자재', current_stock: 9, min_stock: 0, unit: '개' };
    expect(changedCounts([milk, avocado], {})).toEqual({ counts: [], invalid: [] });
    // 같은 18팩을 다시 적으면 뜯은 500ml는 쓴 것으로 치고 18,000ml로 저장한다(RQ-25).
    expect(changedCounts([milk, avocado], { m: '18' })).toEqual({ counts: [{ id: 'm', current_stock: 18000 }], invalid: [] });
    expect(changedCounts([milk, avocado], { m: '2.5', a: '8' })).toEqual({ counts: [{ id: 'a', current_stock: 8 }], invalid: ['m'] });
  });
});

describe('품목 정보 화면 묶음 입력', () => {
  test('저장된 묶음 ↔ 입력 상태', () => {
    expect(packDraftOf(milk)).toEqual({ enabled: true, label: '팩', sizeText: '1000' });
    expect(packDraftOf({})).toEqual({ enabled: false, label: '팩', sizeText: '' });
    expect(packFromDraft({ enabled: true, label: '병', sizeText: '750' })).toEqual({ size: 750, label: '병' });
    expect(packFromDraft({ enabled: true, label: '병', sizeText: '' })).toBe('invalid');
    expect(packFromDraft({ enabled: false, label: '병', sizeText: 'x' })).toBeNull();
  });

  test('바뀐 때만 보낸다(SQL 적용 전 서버에 없는 칸을 보내지 않게)', () => {
    expect(packPayload(packDraftOf({}), {})).toBeNull();
    expect(packPayload(packDraftOf(milk), milk)).toBeNull();
    expect(packPayload({ enabled: true, label: '팩', sizeText: '1,000' }, milk)).toBeNull();
    expect(packPayload({ enabled: true, label: '병', sizeText: '1000' }, milk)).toEqual({ pack_size: 1000, pack_label: '병' });
    expect(packPayload({ enabled: false, label: '팩', sizeText: '1000' }, milk)).toEqual({ pack_size: null, pack_label: null });
    expect(packPayload({ enabled: true, label: '팩', sizeText: '500' }, null)).toEqual({ pack_size: 500, pack_label: '팩' });
    expect(packPayload({ enabled: true, label: '팩', sizeText: '0' }, null)).toBe('invalid');
  });

  test('소수 셋째 자리 묶음 크기도 반올림하지 않는다(355ml 캔을 L로 0.355)', () => {
    const can = { pack_size: 0.355, pack_label: '캔' };
    expect(packDraftOf(can)).toEqual({ enabled: true, label: '캔', sizeText: '0.355' });
    expect(packPayload({ ...packDraftOf(can), label: '병' }, can)).toEqual({ pack_size: 0.355, pack_label: '병' });
    expect(packPayload(packDraftOf(can), can)).toBeNull();
  });
});
