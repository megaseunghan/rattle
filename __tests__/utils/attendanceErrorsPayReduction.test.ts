import { classifyAttendanceError } from '../../lib/utils/attendanceErrors';

test('마감한 달 감액이라 예전 함수가 거절한 코드(20261206140000)는 뭉개지 않고 그대로 전한다', () => {
  expect(classifyAttendanceError({ code: '55000', message: 'PAY_REDUCTION_CONFIRM_REQUIRED' }))
    .toEqual({ code: 'PAY_REDUCTION_CONFIRM_REQUIRED', category: 'confirm' });
  expect(classifyAttendanceError({ code: 'P0001', message: 'ATTENDANCE_SOMETHING_NEW' })).toEqual({ code: 'ATTENDANCE_SERVER_REJECTED', category: 'server' });
});
