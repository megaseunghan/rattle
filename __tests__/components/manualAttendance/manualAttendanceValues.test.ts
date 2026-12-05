import {
  canSaveManual, initialManualDraft, manualFailureText, manualProblem, manualSteps, manualTitle, outIsNextDay, parseClock,
  type ManualContext, type ManualDraft,
} from '../../../lib/components/work/manual-attendance/manualAttendanceValues';

// 2026-12-04(금) 13:00 KST
const NOW = Date.parse('2026-12-04T04:00:00Z');
const day: ManualContext = { mode: 'day', workDate: '2026-12-03', clockInAt: null, nowMs: NOW };
const out: ManualContext = { mode: 'clock_out', workDate: '2026-12-03', clockInAt: '2026-12-03T02:02:00Z', nowMs: NOW }; // 11:02 출근
const draft = (patch: Partial<ManualDraft> = {}): ManualDraft => ({ clockIn: { hour: 11, minute: 0 }, clockOut: { hour: 17, minute: 0 }, reason: '퇴근을 안 찍었어요', ...patch });

describe('기본값', () => {
  test('근무표 시각이 있으면 그 값, 없으면 비워 둔다', () => {
    expect(initialManualDraft('day', '11:00', '17:30')).toEqual({ clockIn: { hour: 11, minute: 0 }, clockOut: { hour: 17, minute: 30 }, reason: '' });
    expect(initialManualDraft('day', null, undefined)).toEqual({ clockIn: null, clockOut: null, reason: '' });
    // 퇴근만 넣을 때 출근은 이미 찍힌 시각을 쓴다(근무표 시작을 쓰지 않는다).
    expect(initialManualDraft('clock_out', '11:00', '17:00').clockIn).toBeNull();
    expect(parseClock('09:05:00')).toEqual({ hour: 9, minute: 5 });
    expect(parseClock('25:00')).toBeNull();
  });
  test('제목: 퇴근 시각 / 근무 기록', () => {
    expect(manualTitle('이도윤', '2026-12-03', 'clock_out')).toBe('이도윤 님 12월 3일(목) 퇴근 시각');
    expect(manualTitle('이도윤', '2026-12-03', 'day')).toBe('이도윤 님 12월 3일(목) 근무 기록');
  });
});

describe('저장할 시각', () => {
  test('clock_out: 찍힌 출근 뒤 퇴근 한 번만 보낸다(한국 시각 → ISO)', () => {
    expect(manualSteps(out, draft())).toEqual([{ kind: 'clock_out', at: '2026-12-03T08:00:00.000Z' }]);
  });
  test('day: 출근 → 퇴근 순서로 두 번', () => {
    expect(manualSteps(day, draft())).toEqual([
      { kind: 'clock_in', at: '2026-12-03T02:00:00.000Z' },
      { kind: 'clock_out', at: '2026-12-03T08:00:00.000Z' },
    ]);
  });
  test('퇴근이 출근보다 이르면 자정을 넘긴 근무로 보고 다음 날 퇴근으로 넣는다', () => {
    const late = draft({ clockIn: { hour: 20, minute: 0 }, clockOut: { hour: 2, minute: 0 } });
    expect(outIsNextDay(day, late)).toBe(true);
    expect(manualSteps(day, late)?.[1]).toEqual({ kind: 'clock_out', at: '2026-12-03T17:00:00.000Z' }); // 12-04 02:00 KST
    expect(outIsNextDay(out, draft({ clockOut: { hour: 1, minute: 0 } }))).toBe(true);
  });
  test('출근과 같은 시각, 16시간을 넘는 근무는 막고 안내한다', () => {
    expect(manualProblem(day, draft({ clockOut: { hour: 11, minute: 0 } }))).toBe('퇴근 시각이 출근과 같아요. 다시 골라 주세요.');
    expect(manualProblem(day, draft({ clockIn: { hour: 8, minute: 0 }, clockOut: { hour: 7, minute: 0 } })))
      .toBe('16시간이 넘는 근무는 넣을 수 없어요. 시각을 확인해 주세요.');
    expect(manualSteps(day, draft({ clockOut: { hour: 11, minute: 0 } }))).toBeNull();
  });
  test('아직 오지 않은 시각(5분 여유 밖)은 저장을 끄고 안내한다', () => {
    const today: ManualContext = { ...out, workDate: '2026-12-04', clockInAt: '2026-12-04T01:00:00Z' }; // 10:00 출근
    expect(manualProblem(today, draft({ clockOut: { hour: 13, minute: 5 } }))).toBe('');
    expect(manualProblem(today, draft({ clockOut: { hour: 13, minute: 6 } }))).toBe('아직 오지 않은 시각이에요. 지금보다 이른 시각을 골라 주세요.');
    expect(canSaveManual(today, draft({ clockOut: { hour: 13, minute: 6 } }))).toBe(false);
  });
  test('사유는 꼭 적어야 하고, 시각을 고르지 않았으면 저장할 수 없다', () => {
    expect(canSaveManual(day, draft())).toBe(true);
    expect(canSaveManual(day, draft({ reason: '   ' }))).toBe(false);
    expect(manualProblem(day, draft({ reason: '' }))).toBe('');
    expect(canSaveManual(day, draft({ clockIn: null }))).toBe(false);
    expect(canSaveManual(out, draft({ clockIn: null }))).toBe(true);
    expect(canSaveManual(out, draft({ clockOut: null }))).toBe(false);
    expect(manualProblem(day, draft({ reason: 'x'.repeat(501) }))).toBe('사유는 500자까지 적을 수 있어요.');
  });
  test('clock_out인데 찍힌 출근 시각을 모르면 저장하지 않는다', () => {
    expect(manualSteps({ ...out, clockInAt: null }, draft())).toBeNull();
  });
});

describe('실패 문구', () => {
  test('서버 코드를 해요체 안내로 바꾸고 원문은 보이지 않는다', () => {
    expect(manualFailureText({ code: 'ATTENDANCE_OWNER_REQUIRED' })).toBe('점장 본인 기록은 사장님이 넣어요. 사장님에게 요청해 주세요.');
    expect(manualFailureText({ code: 'ATTENDANCE_NOT_EMPLOYEE' })).toBe('지금 일하는 직원의 기록만 넣을 수 있어요.');
    expect(manualFailureText({ code: 'ATTENDANCE_REASON_REQUIRED' })).toBe('사유를 적어 주세요.');
    expect(manualFailureText({ code: 'PAY_REDUCTION_CONFIRM_REQUIRED' })).toMatch(/직원/);
    expect(manualFailureText({ code: 'ATTENDANCE_OFFLINE' })).toBe('인터넷이 불안정해요. 잠시 후 다시 해 주세요.');
    expect(manualFailureText({ code: 'P0001 something raw' })).toBe('저장하지 못했어요. 잠시 후 다시 해 주세요.');
    expect(manualFailureText(null)).toBe('저장하지 못했어요. 잠시 후 다시 해 주세요.');
  });
});
