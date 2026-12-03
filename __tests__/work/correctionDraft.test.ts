import {
  availableModes, canSubmit, correctionArgs, correctionTitle, currentRecordText, draftProblem, draftTime, initialDraft, modeLabel,
  type CorrectionTarget,
} from '../../lib/work/correctionDraft';

const kst = (date: string, time: string) => new Date(`${date}T${time}:00+09:00`).toISOString();
const NOW = Date.parse(kst('2026-12-03', '12:00'));
const outTarget: CorrectionTarget = {
  workDate: '2026-12-01', kind: 'clock_out', punch: { id: 'out1', punched_at: kst('2026-12-01', '17:42') }, partnerAt: kst('2026-12-01', '09:00'),
};

describe('정정 요청 고치기 계산', () => {
  it('기록이 있으면 세 가지, 없으면 추가만 고른다', () => {
    expect(availableModes(outTarget)).toEqual(['change', 'kind', 'void']);
    expect(availableModes({ ...outTarget, punch: null })).toEqual(['add']);
    expect(modeLabel(outTarget, 'kind')).toBe('출근이었어요');
    expect(correctionTitle(outTarget, 'kind')).toBe('퇴근을 출근으로 바꾸기');
    expect(correctionTitle({ ...outTarget, kind: 'clock_in', punch: null }, 'add')).toBe('출근 기록 추가 요청');
  });

  it('처음 값은 지금 기록 시각이고, 익일 새벽 퇴근은 다음 날로 고른다', () => {
    expect(initialDraft(outTarget)).toMatchObject({ mode: 'change', dayOffset: 0, hour: 17, minute: 42, reason: '' });
    const late = { ...outTarget, punch: { id: 'out2', punched_at: kst('2026-12-02', '01:10') } };
    expect(initialDraft(late)).toMatchObject({ dayOffset: 1, hour: 1, minute: 10 });
    expect(currentRecordText(late)).toBe('12월 1일 화요일 · 지금 기록 퇴근 다음 날 01:10');
    expect(initialDraft({ ...outTarget, kind: 'clock_in', punch: null, partnerAt: null })).toMatchObject({ mode: 'add', hour: 9, minute: 0 });
  });

  it('다음 날을 고르면 근무일 다음 날 시각을 보낸다', () => {
    const draft = { ...initialDraft(outTarget), dayOffset: 1 as const, hour: 0, minute: 30, reason: '새벽 마감' };
    expect(draftTime(outTarget, draft)).toBe(kst('2026-12-02', '00:30'));
    expect(correctionArgs(outTarget, draft, NOW)).toEqual({
      p_action: 'change', p_target_punch_id: 'out1', p_kind: 'clock_out', p_time: kst('2026-12-02', '00:30'), p_reason: '새벽 마감',
    });
  });

  it('미래·같은 시각·순서가 뒤집힌 시각·빈 사유는 막는다', () => {
    const base = { ...initialDraft(outTarget), reason: '사유' };
    expect(draftProblem(outTarget, base, NOW)).toBe('지금 기록과 같은 시각이에요');
    expect(draftProblem(outTarget, { ...base, hour: 8 }, NOW)).toBe('퇴근 시각이 출근보다 빨라요');
    const today = { ...outTarget, workDate: '2026-12-03', partnerAt: null };
    expect(draftProblem(today, { ...base, hour: 13 }, NOW)).toBe('아직 오지 않은 시각이에요');
    expect(draftProblem(today, { ...base, hour: 12, minute: 4 }, NOW)).toBe('');
    expect(canSubmit(outTarget, { ...base, hour: 18, reason: '  ' }, NOW)).toBe(false);
    expect(correctionArgs(outTarget, { ...base, hour: 18, reason: '  ' }, NOW)).toBeNull();
    const old = { ...outTarget, workDate: '2025-11-01', punch: null, partnerAt: null };
    expect(draftProblem(old, { ...base, mode: 'add' }, NOW)).toBe('1년이 지난 기록은 고칠 수 없어요');
    expect(draftProblem(outTarget, { ...base, hour: 18, reason: 'a'.repeat(501) }, NOW)).toBe('사유는 500자까지 적을 수 있어요');
  });

  it('종류 바꾸기는 원래 시각을, 지우기는 시각 없이, 추가는 고른 시각을 보낸다', () => {
    const reason = { reason: ' 잘못 찍었어요 ' };
    expect(correctionArgs(outTarget, { ...initialDraft(outTarget), mode: 'kind', ...reason }, NOW)).toEqual({
      p_action: 'change', p_target_punch_id: 'out1', p_kind: 'clock_in', p_time: kst('2026-12-01', '17:42'), p_reason: '잘못 찍었어요',
    });
    expect(correctionArgs(outTarget, { ...initialDraft(outTarget), mode: 'void', ...reason }, NOW)).toEqual({
      p_action: 'void', p_target_punch_id: 'out1', p_kind: null, p_time: null, p_reason: '잘못 찍었어요',
    });
    const missing = { ...outTarget, punch: null, defaultAt: kst('2026-12-01', '18:00') };
    expect(correctionArgs(missing, { ...initialDraft(missing), ...reason }, NOW)).toEqual({
      p_action: 'add', p_target_punch_id: null, p_kind: 'clock_out', p_time: kst('2026-12-01', '18:00'), p_reason: '잘못 찍었어요',
    });
    // 기록이 없는데 지우기를 고르면 보내지 않는다
    expect(correctionArgs(missing, { ...initialDraft(missing), mode: 'void', ...reason }, NOW)).toBeNull();
  });
});

it('종류 바꾸기도 1년 지난 기록은 막는다(원래 시각을 보내므로)', () => {
  const old: CorrectionTarget = { workDate: '2025-11-01', kind: 'clock_in', punch: { id: 'old', punched_at: kst('2025-11-01', '09:00') } };
  expect(draftProblem(old, { ...initialDraft(old), mode: 'kind', reason: '사유' }, NOW)).toBe('1년이 지난 기록은 고칠 수 없어요');
  expect(draftProblem(old, { ...initialDraft(old), mode: 'void', reason: '사유' }, NOW)).toBe('');
});
