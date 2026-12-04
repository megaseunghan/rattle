import { financialPeriod } from '../../lib/utils/homeFinancialCard';
it('한국 날짜와 전월 말일을 기준으로 같은 기간을 정한다', () => {
  expect(financialPeriod(new Date('2026-03-30T16:00:00Z'))).toEqual({ date: '2026-03-31', month: '2026-03', previousMonth: '2026-02', day: 31, previousDay: 28 });
});
