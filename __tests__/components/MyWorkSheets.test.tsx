import { fireEvent, render, screen } from '@testing-library/react-native';
import { CorrectionSheet } from '../../lib/components/work/store/CorrectionSheet';
import { DaySheet } from '../../lib/components/work/staff/DaySheet';
import { groupRecords, recordKey } from '../../lib/work/records';
import { monthCell } from '../../lib/work/monthCalendar';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...args: any[]) => mockPush(...args) } }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/work/WorkSheet', () => ({ WorkSheet: ({ visible, title, children }: any) => {
  const { Text, View } = require('react-native');
  return visible ? <View><Text>{title}</Text>{children}</View> : null;
} }));

const kst = (date: string, time: string) => new Date(`${date}T${time}:00+09:00`).toISOString();
const NOW = Date.parse(kst('2026-11-26', '12:00'));

function correction(overrides: Record<string, unknown> = {}): any {
  return {
    id: 'r1', store_id: 's', employee_id: 'e1', action: 'change', target_punch_id: 'p1', kind: 'clock_out',
    requested_time: kst('2026-11-21', '18:42'), reason: '마감 정리하느라 늦게 찍었어요', status: 'pending',
    original_snapshot: { punch_id: 'p1', kind: 'clock_out', punched_at: kst('2026-11-21', '18:04'), work_date: '2026-11-21', source: 'qr' },
    requested_by: 'u', created_at: kst('2026-11-21', '19:00'), reviewed_by: null, reviewed_at: null, review_note: null,
    applied_punch_id: null, paired_applied_punch_id: null, employee: { id: 'e1', name: '윤채원' }, applied_punch: null, paired_applied_punch: null,
    ...overrides,
  };
}

describe('정정 요청 시트', () => {
  it('원래 시각 → 요청 시각과 사유를 보이고 승인한다', () => {
    const onReview = jest.fn();
    render(<CorrectionSheet visible rows={[correction()]} managerEmployeeId={null} isOwner outcome={{ id: '', outcome: '' }} onReview={onReview} onClose={jest.fn()} />);
    expect(screen.getByText('출퇴근 정정 요청 1건')).toBeTruthy();
    expect(screen.getByText('18:04')).toBeTruthy();
    expect(screen.getByText('18:42')).toBeTruthy();
    fireEvent.press(screen.getByText('승인'));
    expect(onReview).toHaveBeenCalledWith('r1', true, '');
  });

  it('반려는 사유를 적어야 버튼이 켜진다', () => {
    const onReview = jest.fn();
    render(<CorrectionSheet visible rows={[correction()]} managerEmployeeId={null} isOwner outcome={{ id: '', outcome: '' }} onReview={onReview} onClose={jest.fn()} />);
    fireEvent.press(screen.getByText('반려'));
    fireEvent.press(screen.getByText('반려하기'));
    expect(onReview).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByLabelText('반려 사유'), '근무표와 달라요');
    fireEvent.press(screen.getByText('반려하기'));
    expect(onReview).toHaveBeenCalledWith('r1', false, '근무표와 달라요');
  });

  it('사장 화면에서 점장 본인 요청임을 알린다', () => {
    render(<CorrectionSheet visible rows={[correction({ employee_id: 'mgr' })]} managerEmployeeId="mgr" isOwner outcome={{ id: '', outcome: '' }} onReview={jest.fn()} onClose={jest.fn()} />);
    expect(screen.getByText(/점장 본인 요청이라 사장님만 확인해요/)).toBeTruthy();
  });
});

describe('직원 하루 시트', () => {
  const punches = [
    { id: 'in1', employee_id: 'e1', kind: 'clock_in' as const, punched_at: kst('2026-11-25', '10:58'), work_date: '2026-11-25', event_order: 1 },
  ];
  const records = groupRecords(punches, NOW);
  const schedules = [{ day_of_week: 3, is_working: true, start_time: '11:00:00', end_time: '17:00:00', updated_at: '2026-10-01T00:00:00Z' }];
  const base = { employeeId: 'e1', records, schedules, context: { today: '2026-11-26' }, pending: new Set<string>() };
  const props = { today: '2026-11-26', nowMs: NOW, isPartTime: true, dailyWorkError: false, corrections: [], requestDate: (row: any) => row.original_snapshot?.work_date ?? row.requested_time?.slice(0, 10) ?? null, correctionsState: 'ready' as const, onRetryCorrections: jest.fn(), isManager: false, previewing: false, cancelBusy: false, onCancel: jest.fn(), onClose: jest.fn() };

  it('근무표 줄, 있는 기록은 수정 요청, 빠진 퇴근은 추가 요청(근무표 끝 시각)', () => {
    const cell = monthCell('2026-11-25', base);
    render(<DaySheet {...props} cell={cell} record={records.get(recordKey('e1', '2026-11-25'))!}
      dailyWork={{ work_date: '2026-11-25', worked_minutes: 364, gross: 75833, status: 'approved' } as any} />);
    expect(screen.getByText('11:00–17:00')).toBeTruthy();
    expect(screen.getByText('75,833원')).toBeTruthy();
    expect(screen.getByText('6시간 4분 · 세전 예상')).toBeTruthy();
    fireEvent.press(screen.getByText('수정 요청'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/attendance/correction', params: { punchId: 'in1' } });
    fireEvent.press(screen.getByText('추가 요청'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/attendance/correction', params: { addAt: kst('2026-11-25', '17:00'), addKind: 'clock_out' } });
  });

  it('앞으로 올 날은 근무표만 보인다', () => {
    const cell = monthCell('2026-12-02', base);
    render(<DaySheet {...props} cell={cell} record={null} dailyWork={null} />);
    expect(screen.getByText('11:00–17:00')).toBeTruthy();
    expect(screen.queryByText('출근')).toBeNull();
    expect(screen.queryByText('추가 요청')).toBeNull();
  });

  it('요청한 기록을 불러오지 못하면 새 요청을 막고 다시 불러오기를 보인다', () => {
    const onRetryCorrections = jest.fn();
    const cell = monthCell('2026-11-25', base);
    render(<DaySheet {...props} correctionsState="error" onRetryCorrections={onRetryCorrections} cell={cell} record={records.get(recordKey('e1', '2026-11-25'))!} dailyWork={null} />);
    expect(screen.queryByText('수정 요청')).toBeNull();
    expect(screen.queryByText('추가 요청')).toBeNull();
    fireEvent.press(screen.getByText('다시 불러오기'));
    expect(onRetryCorrections).toHaveBeenCalled();
  });

  it('확인 대기 요청은 취소를 한 번 더 확인한다', () => {
    const onCancel = jest.fn();
    const cell = monthCell('2026-11-25', base);
    render(<DaySheet {...props} onCancel={onCancel} cell={cell} record={records.get(recordKey('e1', '2026-11-25'))!} dailyWork={null}
      corrections={[correction({ id: 'c1', target_punch_id: 'in1', kind: 'clock_in' })]} />);
    fireEvent.press(screen.getByLabelText('출근 요청 취소'));
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('취소하기'));
    expect(onCancel).toHaveBeenCalledWith('c1');
  });
});
