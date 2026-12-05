import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { DaySheet } from '../../lib/components/work/staff/DaySheet';
import { canRequestCover, type DayCoverProps } from '../../lib/components/work/staff/CoverDay';
import { resetSeenCoverNotices, StaffNotices, type StaffCoverSource, type StaffReductionSource } from '../../lib/components/work/staff/StaffNotices';
import { groupRecords, recordKey } from '../../lib/work/records';
import { indexDayExceptions } from '../../lib/work/schedule';
import { monthCell } from '../../lib/work/monthCalendar';
import { UserFacingError } from '../../lib/utils/error';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/work/WorkSheet', () => ({ WorkSheet: ({ visible, title, children }: any) => {
  const { Text, View } = require('react-native');
  return visible ? <View><Text>{title}</Text>{children}</View> : null;
} }));

// 가상 자료. 오늘 = 2027-01-12(화) 09:00. 근무 요일: 화(2)·목(4)·토(6) 11:00–17:00
const kst = (date: string, time: string) => new Date(`${date}T${time}:00+09:00`).toISOString();
const NOW = Date.parse(kst('2027-01-12', '09:00'));
const schedules = [2, 4, 6].map(day => ({ day_of_week: day, is_working: true, start_time: '11:00:00', end_time: '17:00:00', updated_at: '2026-10-01T00:00:00Z' }));
const base = { employeeId: 'e1', records: new Map(), schedules, context: { today: '2027-01-12' }, pending: new Set<string>() };
const sheetProps = {
  today: '2027-01-12', nowMs: NOW, isPartTime: true, dailyWork: null, dailyWorkError: false, corrections: [], requestDate: () => null,
  correctionsState: 'ready' as const, onRetryCorrections: jest.fn(), isManager: false, previewing: false, cancelBusy: false, onCancel: jest.fn(), onClose: jest.fn(),
  onSubmitCorrection: jest.fn(), correctionOutcome: '' as const, onResetCorrection: jest.fn(), onShowRequests: jest.fn(),
};
function coverProps(overrides: Partial<DayCoverProps> = {}): DayCoverProps {
  return { status: 'ready', requests: [], saving: false, request: jest.fn().mockResolvedValue({ data: 'req-1', refreshRequired: false }),
    cancel: jest.fn().mockResolvedValue({ data: undefined, refreshRequired: false }), onRetry: jest.fn(), ...overrides };
}

describe('E1·E2 하루 시트 대타 구하기', () => {
  it('다가오는 근무일: [닫기][대타 구하기] → 확인(입력 칸 없음) → 보내면 구하는 중으로 바뀐다', async () => {
    const cover = coverProps();
    render(<DaySheet {...sheetProps} cell={monthCell('2027-01-16', base)} record={null} cover={cover} />);
    expect(screen.getByText('닫기')).toBeTruthy();
    fireEvent.press(screen.getByText('대타 구하기'));
    expect(screen.getByText('1월 16일(토) 11:00–17:00\n대타를 구할까요?')).toBeTruthy();
    expect(screen.getByText('같은 매장 동료에게 알림을 보내요. 동료가 수락하면 이 날은 쉬는 날이 돼요.')).toBeTruthy();
    expect(screen.getByText('수락한 사람이 없으면 그대로 내 근무예요.')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByText('대타 구하기')); });
    expect(cover.request).toHaveBeenCalledWith('2027-01-16');
    expect(screen.getByText('대타를 구하는 중이에요')).toBeTruthy();
    // 새로고침이 늦어도 방금 보낸 요청을 취소할 수 있다
    await act(async () => { fireEvent.press(screen.getByText('요청 취소')); });
    expect(cover.cancel).toHaveBeenCalledWith('req-1');
  });

  it('이미 구하는 중이면 구하는 중 + 요청 취소', async () => {
    const cover = coverProps({ requests: [{ id: 'open-1', work_date: '2027-01-16', start_time: '11:00:00', end_time: '17:00:00', status: 'open', accepted_by_name: null }] });
    render(<DaySheet {...sheetProps} cell={monthCell('2027-01-16', base)} record={null} cover={cover} />);
    expect(screen.queryByText('대타 구하기')).toBeNull();
    await act(async () => { fireEvent.press(screen.getByText('요청 취소')); });
    expect(cover.cancel).toHaveBeenCalledWith('open-1');
  });

  it('보내기 실패: 서비스 문구를 보이고 대타 상태를 다시 받는다', async () => {
    const cover = coverProps({ request: jest.fn().mockRejectedValue(new UserFacingError('이미 대타를 구하고 있거나 쉬는 날로 정한 날이에요.')) });
    render(<DaySheet {...sheetProps} cell={monthCell('2027-01-16', base)} record={null} cover={cover} />);
    fireEvent.press(screen.getByText('대타 구하기'));
    await act(async () => { fireEvent.press(screen.getByText('대타 구하기')); });
    expect(screen.getByText('이미 대타를 구하고 있거나 쉬는 날로 정한 날이에요.')).toBeTruthy();
    expect(cover.onRetry).toHaveBeenCalled();
  });

  it('지난 날·쉬는 날·역할 미리보기·상태를 모를 때는 버튼이 없다', () => {
    const cover = coverProps();
    const { rerender } = render(<DaySheet {...sheetProps} cell={monthCell('2027-01-07', base)} record={null} cover={cover} />);
    expect(screen.queryByText('대타 구하기')).toBeNull();
    rerender(<DaySheet {...sheetProps} cell={monthCell('2027-01-13', base)} record={null} cover={cover} />);
    expect(screen.queryByText('대타 구하기')).toBeNull();
    rerender(<DaySheet {...sheetProps} previewing cell={monthCell('2027-01-16', base)} record={null} cover={cover} />);
    expect(screen.queryByText('대타 구하기')).toBeNull();
    rerender(<DaySheet {...sheetProps} cell={monthCell('2027-01-16', base)} record={null} cover={coverProps({ status: 'loading' })} />);
    expect(screen.queryByText('대타 구하기')).toBeNull();
    const failed = coverProps({ status: 'error' });
    rerender(<DaySheet {...sheetProps} cell={monthCell('2027-01-16', base)} record={null} cover={failed} />);
    expect(screen.queryByText('대타 구하기')).toBeNull();
    fireEvent.press(screen.getByText('다시 불러오기'));
    expect(failed.onRetry).toHaveBeenCalled();
  });

  it('오늘 근무는 시작 전에만, 출근했거나 시작 시각이 지나면 구할 수 없다', () => {
    const cell = monthCell('2027-01-12', base);
    expect(canRequestCover(cell, null, NOW)).toBe(true);
    expect(canRequestCover(cell, null, Date.parse(kst('2027-01-12', '11:00')))).toBe(false);
    const records = groupRecords([{ id: 'in', employee_id: 'e1', kind: 'clock_in', punched_at: kst('2027-01-12', '08:50'), work_date: '2027-01-12', event_order: 1 }], NOW);
    expect(canRequestCover(monthCell('2027-01-12', { ...base, records }), records.get(recordKey('e1', '2027-01-12'))!, NOW)).toBe(false);
  });

  it('대타로 쉬는 날은 대타로 쉼과 대신 근무하는 사람을 보이고 버튼이 없다', () => {
    const exceptions = indexDayExceptions([{ employee_id: 'e1', employee_name: '김하늘', work_date: '2027-01-16', kind: 'cover_out', start_time: '11:00:00', end_time: '17:00:00', counterpart_name: '이도윤' }]);
    render(<DaySheet {...sheetProps} cell={monthCell('2027-01-16', { ...base, exceptions })} record={null} cover={coverProps()} />);
    expect(screen.getByText('대타로 쉼')).toBeTruthy();
    expect(screen.getByText('이도윤 님이 대신 근무해요')).toBeTruthy();
    expect(screen.queryByText('대타 구하기')).toBeNull();
  });
});

function coverSource(overrides: Partial<StaffCoverSource> = {}): StaffCoverSource {
  return { state: { mine: [], open_for_me: [] }, error: null, saving: false, accept: jest.fn().mockResolvedValue({ data: {}, refreshRequired: false }), refetch: jest.fn(), ...overrides };
}
function reductionSource(overrides: Partial<StaffReductionSource> = {}): StaffReductionSource {
  return { requests: [], error: null, saving: false, respond: jest.fn().mockResolvedValue({ data: { status: 'confirmed' }, refreshRequired: false }), refetch: jest.fn(), ...overrides };
}
const openReq = (id: string, name: string, date = '2027-01-16') => ({ id, work_date: date, start_time: '11:00:00', end_time: '17:00:00', requester_name: name });
const reduction = (overrides: Record<string, unknown> = {}): any => ({
  id: 'pr-1', employee_id: 'e1', employee_name: '김하늘', work_date: '2026-12-03', before_minutes: 300, after_minutes: 240,
  before_gross: 51600, after_gross: 41280, reason: '퇴근 시각을 잘못 넣었어요', status: 'pending', requested_at: '2027-01-10T00:00:00Z', is_mine: true, ...overrides,
});

describe('E3 동료 대타 요청 카드', () => {
  beforeEach(() => resetSeenCoverNotices());

  it('여러 건이면 카드가 차례로 쌓이고, 내가 할게요 → 확인 시트 → 수락하기', async () => {
    const cover = coverSource({ state: { mine: [], open_for_me: [openReq('c1', '김하늘'), openReq('c2', '정하은', '2027-01-21')] } });
    render(<StaffNotices cover={cover} reductions={reductionSource()} previewing={false} active />);
    expect(screen.getByText('김하늘 님이 대타를 구해요')).toBeTruthy();
    expect(screen.getByText('1월 16일(토) 11:00–17:00')).toBeTruthy();
    expect(screen.getByText('정하은 님이 대타를 구해요')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('김하늘 님이 대타를 구해요, 1월 16일(토) 11:00–17:00, 내가 할게요'));
    expect(screen.getByText('1월 16일(토) 11:00–17:00\n김하늘 님 대신 근무할까요?')).toBeTruthy();
    expect(screen.getByText('수락하면 내 근무표에 이 날이 더해지고, 김하늘 님과 사장님·점장님에게 알려요.')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByText('수락하기')); });
    expect(cover.accept).toHaveBeenCalledWith('c1');
    expect(screen.queryByText('수락하기')).toBeNull();
  });

  it('늦게 수락해 이미 닫힌 요청이면 서비스 문구를 보이고 카드를 새로 받는다', async () => {
    const cover = coverSource({ state: { mine: [], open_for_me: [openReq('c1', '김하늘')] },
      accept: jest.fn().mockRejectedValue(new UserFacingError('이미 다른 분이 수락했거나 취소된 요청이에요.')) });
    const view = render(<StaffNotices cover={cover} reductions={reductionSource()} previewing={false} active />);
    fireEvent.press(screen.getByText('내가 할게요'));
    await act(async () => { fireEvent.press(screen.getByText('수락하기')); });
    expect(screen.getByText('이미 다른 분이 수락했거나 취소된 요청이에요.')).toBeTruthy();
    expect(cover.refetch).toHaveBeenCalled();
    // 새로 받은 목록에 요청이 없으면 수락하기를 막는다
    view.rerender(<StaffNotices cover={{ ...cover, state: { mine: [], open_for_me: [] } }} reductions={reductionSource()} previewing={false} active />);
    fireEvent.press(screen.getByText('수락하기'));
    expect(cover.accept).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '수락하기' })).toBeDisabled();
  });

  it('조회 실패는 카드 자리를 조용히 접고, 역할 미리보기에서는 누르는 버튼을 감춘다', () => {
    const { rerender } = render(<StaffNotices cover={coverSource({ state: null, error: new Error('x') })} reductions={reductionSource({ requests: null, error: new Error('x') })} previewing={false} active />);
    expect(screen.toJSON()).toBeNull();
    rerender(<StaffNotices cover={coverSource({ state: { mine: [], open_for_me: [openReq('c1', '김하늘')] } })} reductions={reductionSource()} previewing active />);
    expect(screen.getByText('김하늘 님이 대타를 구해요')).toBeTruthy();
    expect(screen.queryByText('내가 할게요')).toBeNull();
  });
});

describe('E4 대타 수락 안내', () => {
  beforeEach(() => resetSeenCoverNotices());

  it('수락된 내 요청을 보이고, 탭을 떠났다 오면 사라진다', () => {
    const cover = coverSource({ state: { mine: [{ id: 'm1', work_date: '2027-01-16', start_time: '11:00:00', end_time: '17:00:00', status: 'accepted', accepted_by_name: '이도윤' }], open_for_me: [] } });
    const view = render(<StaffNotices cover={cover} reductions={reductionSource()} previewing={false} active />);
    expect(screen.getByText('이도윤 님이 대타를 수락했어요')).toBeTruthy();
    expect(screen.getByText('1월 16일(토)은 쉬는 날이 됐어요.')).toBeTruthy();
    view.rerender(<StaffNotices cover={cover} reductions={reductionSource()} previewing={false} active={false} />);
    view.rerender(<StaffNotices cover={cover} reductions={reductionSource()} previewing={false} active />);
    expect(screen.queryByText('이도윤 님이 대타를 수락했어요')).toBeNull();
  });

  it('구하는 중인 내 요청은 카드로 보이지 않는다', () => {
    const cover = coverSource({ state: { mine: [{ id: 'm1', work_date: '2027-01-16', start_time: null, end_time: null, status: 'open', accepted_by_name: null }], open_for_me: [] } });
    render(<StaffNotices cover={cover} reductions={reductionSource()} previewing={false} active />);
    expect(screen.toJSON()).toBeNull();
  });
});

describe('E5 급여 정정 확인', () => {
  it('본인·대기 중만 카드로 보이고, 시트에 지금 → 고친 뒤, 급여 차이, 이유, 두 버튼', async () => {
    const reductions = reductionSource({ requests: [reduction(), reduction({ id: 'other', is_mine: false }), reduction({ id: 'done', status: 'confirmed' })] });
    render(<StaffNotices cover={coverSource()} reductions={reductions} previewing={false} active />);
    expect(screen.getAllByText('12월 급여 정정을 확인해 주세요')).toHaveLength(1);
    fireEvent.press(screen.getByText('확인하기'));
    expect(screen.getByText('12월 3일(목) 근무시간을\n고치려고 해요')).toBeTruthy();
    expect(screen.getByText('5시간')).toBeTruthy();
    expect(screen.getByText('4시간')).toBeTruthy();
    expect(screen.getByText('−10,320원')).toBeTruthy();
    expect(screen.getByText('퇴근 시각을 잘못 넣었어요')).toBeTruthy();
    expect(screen.getByText('확인하면 12월 급여에 반영돼요. 내용이 다르면 동의하지 않아도 돼요.')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByText('동의하지 않아요')); });
    expect(reductions.respond).toHaveBeenCalledWith('pr-1', false);
  });

  it('확인했어요는 동의로 보내고, 금액을 모르면 급여 줄을 감춘다(0원으로 보이지 않는다)', async () => {
    const reductions = reductionSource({ requests: [reduction({ before_gross: null, after_gross: null })] });
    render(<StaffNotices cover={coverSource()} reductions={reductions} previewing={false} active />);
    fireEvent.press(screen.getByText('확인하기'));
    expect(screen.queryByText('12월 급여')).toBeNull();
    expect(screen.queryByText(/원$/)).toBeNull();
    await act(async () => { fireEvent.press(screen.getByText('확인했어요')); });
    expect(reductions.respond).toHaveBeenCalledWith('pr-1', true);
  });
});
