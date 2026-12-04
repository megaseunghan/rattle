import { koreanDate } from './regularWages';
export const HOME_METRICS = ['profit', 'revenue', 'purchase', 'labor', 'expense'] as const;
export type HomeMetric = typeof HOME_METRICS[number];
export type HomeValues = Record<HomeMetric, number | null>;
export interface FinancialDay { day: number; values: HomeValues; hasRecords: boolean }
export interface DailyAmount { date: string; revenue: number; purchase: number; cardRevenue?: number }
export function financialPeriod(now = new Date()) {
  const date = koreanDate(now), month = date.slice(0, 7), day = Number(date.slice(8));
  const [year, m] = month.split('-').map(Number);
  const previous = new Date(Date.UTC(year, m - 2, 1));
  const previousMonth = previous.toISOString().slice(0, 7);
  return { date, month, previousMonth, day, previousDay: Math.min(day, new Date(Date.UTC(year, m - 1, 0)).getUTCDate()) };
}
