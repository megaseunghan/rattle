import fs from 'fs';
import path from 'path';
import { breakDeductionLabel, breakMinutes, breakRuleLabel } from '../../lib/payroll/breakRule';
import { durationLabel } from '../../lib/payroll/duration';
import type { StoreBreakRule } from '../../types';

interface BreakCase { raw: number; gap: number; min4: number; min8: number; expected: number }

/**
 * 서버(private.break_minutes)와 같은 사례 표(scripts/fixtures/break-rule-cases.json, SQL 검사와 공유)로 검사한다.
 * 표가 없으면 앞뒤 규칙이 어긋나도 모르므로 실패시킨다.
 */
const FIXTURE = path.join(__dirname, '../../scripts/fixtures/break-rule-cases.json');

function loadCases(): BreakCase[] {
  const parsed = JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) as BreakCase[] | { cases: BreakCase[] };
  const cases = Array.isArray(parsed) ? parsed : parsed.cases;
  if (cases.length === 0) throw new Error('EMPTY_BREAK_CASES');
  return cases;
}

describe('breakMinutes (서버와 같은 사례 표)', () => {
  it.each(loadCases())('찍힌 $raw분 · 빈 시간 $gap분 · 규칙 $min4/$min8 → $expected분을 뺀다', c => {
    expect(breakMinutes({ raw: c.raw, gap: c.gap, min4: c.min4, min8: c.min8 })).toBe(c.expected);
  });

  it('뺄 시간이 찍힌 시간보다 길면 찍힌 시간까지만 뺀다', () => {
    expect(breakMinutes({ raw: 250, min4: 300, min8: 300 })).toBe(250);
  });

  it('빈 시간을 주지 않으면 0분으로 본다', () => {
    expect(breakMinutes({ raw: 480, min4: 30, min8: 60 })).toBe(60);
  });

  it.each([NaN, -1, Infinity])('잘못된 분(%s)은 0으로 바꾸지 않고 거절한다', bad => {
    expect(() => breakMinutes({ raw: bad, min4: 30, min8: 60 })).toThrow('INVALID_BREAK_INPUT');
    expect(() => breakMinutes({ raw: 480, gap: bad, min4: 30, min8: 60 })).toThrow('INVALID_BREAK_INPUT');
    expect(() => breakMinutes({ raw: 480, min4: bad, min8: 60 })).toThrow('INVALID_BREAK_INPUT');
  });
});

const rule = (extra: Partial<StoreBreakRule>): StoreBreakRule => ({
  pay_type: 'hourly', enabled: true, min4_minutes: 30, min8_minutes: 60, effective_from: '2026-12-10', ...extra,
});

describe('표시 문구', () => {
  it('분을 시간·분으로 읽기 쉽게 쓴다', () => {
    expect(durationLabel(0)).toBe('0분');
    expect(durationLabel(30)).toBe('30분');
    expect(durationLabel(60)).toBe('1시간');
    expect(durationLabel(90)).toBe('1시간 30분');
    expect(durationLabel(990)).toBe('16시간 30분');
  });

  it('규칙 문구: 켜진 규칙은 구간별 시간, 없거나 꺼졌으면 빼지 않는다고 쓴다', () => {
    expect(breakRuleLabel(rule({}))).toBe('4시간 이상 30분 · 8시간 이상 1시간');
    expect(breakRuleLabel(rule({ min4_minutes: 0 }))).toBe('8시간 이상 1시간');
    expect(breakRuleLabel(rule({ enabled: false }))).toBe('휴게를 빼지 않아요');
    expect(breakRuleLabel(null)).toBe('휴게를 빼지 않아요');
  });

  it('그날 뺀 휴게 문구: 못 준 날, 뺀 날, 뺄 것이 없는 날', () => {
    expect(breakDeductionLabel(60, false)).toBe('휴게 1시간 뺐어요');
    expect(breakDeductionLabel(0, true)).toBe('휴게 못 줬어요');
    expect(breakDeductionLabel(0, false)).toBeNull();
  });
});
