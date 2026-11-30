import { checkShiftInput, isOvernight, shiftMinutes, shiftRangeText } from '../../lib/utils/overnightShift';
import { attendanceDisplay } from '../../lib/components/home/attendance/attendanceDisplay';

describe('익일(자정 넘는) 근무 계산', () => {
  it('22:00–02:00은 4시간이고 익일 근무다', () => {
    expect(shiftMinutes('22:00:00', '02:00:00')).toBe(240);
    expect(isOvernight('22:00:00', '02:00:00')).toBe(true);
    expect(shiftMinutes('10:00', '18:30')).toBe(510);
    expect(isOvernight('10:00', '18:30')).toBe(false);
  });

  it('시각을 읽지 못하면 길이를 지어내지 않는다', () => {
    expect(shiftMinutes(null, '02:00')).toBeNull();
    expect(shiftMinutes('abc', '02:00')).toBeNull();
    expect(shiftMinutes('09:00:00', '09:00:00')).toBeNull(); // 예전에 저장된 시작 = 끝은 24시간으로 보지 않는다
  });

  it('끝 시각 앞에만 익일을 붙인다', () => {
    expect(shiftRangeText('22:00:00', '02:00:00')).toBe('22:00 – 익일 02:00');
    expect(shiftRangeText('09:00:00', '18:00:00', '-')).toBe('09:00-18:00');
    expect(shiftRangeText('09:00:00', '09:00:00')).toBe('시간 확인 필요');
  });

  it('근무표 편집: 시작 = 끝은 막고, 익일은 허용하며, 16시간 넘는 근무는 경고만 한다', () => {
    expect(checkShiftInput('22:00:00', '22:00:00')).toEqual({ ok: false, message: '시작과 종료 시간이 같아요. 종료 시간을 바꿔주세요' });
    expect(checkShiftInput('22:00:00', '02:00:00')).toEqual({ ok: true, overnight: true, warning: null });
    expect(checkShiftInput('06:00:00', '22:00:00')).toEqual({ ok: true, overnight: false, warning: null });
    expect(checkShiftInput('06:00:00', '22:30:00')).toEqual({ ok: true, overnight: false, warning: '16시간 30분 근무예요. 시간이 맞는지 확인해주세요' });
    expect(checkShiftInput('20:00:00', '13:00:00')).toEqual({ ok: true, overnight: true, warning: '17시간 근무예요. 시간이 맞는지 확인해주세요' });
  });

  it('홈 출퇴근 칸의 출근 전 예정 시간에 익일을 표시한다', () => {
    expect(attendanceDisplay({ schedule: { start_time: '22:00:00', end_time: '02:00:00' } }, 0))
      .toEqual({ label: '오늘 근무', value: '22:00 ~ 익일 02:00', action: 'in' });
  });
});
