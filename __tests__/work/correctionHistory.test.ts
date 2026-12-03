import { cancelMessage, correctionHistoryView } from '../../lib/work/correctionHistory';
import { remainingText, scannerUsageText } from '../../lib/work/scannerText';

const kst = (date: string, time: string) => new Date(`${date}T${time}:00+09:00`).toISOString();
const NOW = Date.parse(kst('2026-12-03', '12:00'));
function row(overrides: Record<string, unknown> = {}): any {
  return {
    id: 'r1', action: 'change', target_punch_id: 'p1', kind: 'clock_out', requested_time: kst('2026-12-01', '18:05'), reason: '마감 정리',
    status: 'pending', original_snapshot: { punch_id: 'p1', kind: 'clock_out', punched_at: kst('2026-12-01', '17:42'), work_date: '2026-12-01', source: 'qr' },
    created_at: kst('2026-12-03', '09:00'), review_note: null, applied_punch: null, paired_applied_punch: null, ...overrides,
  };
}

describe('정정 요청 내역 한 건', () => {
  it('시각 바꾸기는 원래 → 요청 시각, 오늘 요청', () => {
    const view = correctionHistoryView(row(), NOW);
    expect(view).toMatchObject({ heading: '12월 1일 화요일 퇴근', statusLabel: '확인 대기', before: '17:42', after: '18:05', caption: null,
      requestedAt: '오늘 요청', cancellable: true });
    expect(cancelMessage(view)).toBe('12월 1일 퇴근 18:05 요청만 취소해요. 지금 출퇴근 기록은 그대로예요.');
  });

  it('추가·지우기·종류 바꾸기와 답변을 나눠 보인다', () => {
    expect(correctionHistoryView(row({ action: 'add', kind: 'clock_in', original_snapshot: null, requested_time: kst('2026-11-28', '09:00'),
      created_at: kst('2026-11-28', '20:00'), status: 'approved' }), NOW)).toMatchObject({
      heading: '11월 28일 토요일 출근', before: null, after: '09:00', caption: '출근 기록 추가', requestedAt: '11월 28일 요청', statusLabel: '승인', cancellable: false });
    expect(correctionHistoryView(row({ action: 'void', requested_time: null, status: 'rejected', review_note: ' 근무표와 같아요 ' }), NOW))
      .toMatchObject({ before: '17:42', after: null, caption: '기록 지우기', reply: '근무표와 같아요', statusLabel: '반려' });
    expect(correctionHistoryView(row({ kind: 'clock_in', requested_time: kst('2026-12-01', '17:42'), status: 'cancelled' }), NOW))
      .toMatchObject({ before: null, after: '17:42', caption: '퇴근을 출근으로', statusLabel: '취소' });
  });
});

describe('매장폰 문구', () => {
  it('등록일과 마지막 사용', () => {
    expect(scannerUsageText({ created_at: kst('2026-11-20', '10:00'), last_seen_at: kst('2026-12-03', '08:00') }, NOW)).toBe('11월 20일 등록 · 마지막 사용 오늘');
    expect(scannerUsageText({ created_at: kst('2026-11-20', '10:00'), last_seen_at: kst('2026-12-02', '23:00') }, NOW)).toBe('11월 20일 등록 · 마지막 사용 어제');
    expect(scannerUsageText({ created_at: kst('2026-11-20', '10:00'), last_seen_at: kst('2026-11-29', '23:00') }, NOW)).toBe('11월 20일 등록 · 마지막 사용 11월 29일');
    expect(scannerUsageText({ created_at: kst('2026-12-01', '10:00'), last_seen_at: null }, NOW)).toBe('12월 1일 등록 · 아직 쓰지 않았어요');
  });

  it('남은 시간', () => {
    expect(remainingText(NOW + 125_000, NOW)).toBe('2:05');
    expect(remainingText(NOW + 400, NOW)).toBe('0:01');
    expect(remainingText(NOW - 1000, NOW)).toBe('0:00');
    expect(remainingText(0, NOW)).toBe('0:00');
  });
});
