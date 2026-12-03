/**
 * S24 품목별 매출 B안(2026-12-03 RQ-36·42): 금액 큰 순 목록과 줄 아래 비율 막대.
 * 막대 길이는 보이는 목록에서 가장 많이 판 품목을 끝까지(100%)로 잡고, 옆 %는 그날 전체 매출 중 몫이다.
 */
import type { DailyItem } from '../../types';

export interface PosDayRow {
  key: string;
  name: string;
  /** '커피 · 78개'(분류가 없으면 '78개') */
  sub: string;
  amount: number;
  /** 0~1, 막대 길이 */
  barRatio: number;
  /** '24%' · '1% 미만' · 매출 합계가 0이면 null */
  share: string | null;
}

/** 그날 전체 매출 중 몫. 0이 아닌데 반올림하면 0%가 되는 품목은 '1% 미만'으로 보인다. */
export function shareLabel(amount: number, total: number): string | null {
  if (!(total > 0) || !Number.isFinite(amount)) return null;
  const percent = Math.round((amount / total) * 100);
  if (percent === 0 && amount > 0) return '1% 미만';
  return `${percent}%`;
}

export function posDayRows(items: readonly DailyItem[], dayTotal: number): PosDayRow[] {
  const sorted = [...items].sort((a, b) => b.totalAmount - a.totalAmount || a.itemName.localeCompare(b.itemName, 'ko'));
  const top = sorted.reduce((max, item) => Math.max(max, item.totalAmount), 0);
  return sorted.map((item, index) => ({
    key: `${item.itemId}:${index}`,
    name: item.itemName,
    sub: `${item.categoryName ? `${item.categoryName} · ` : ''}${item.quantity.toLocaleString('ko-KR')}개`,
    amount: item.totalAmount,
    barRatio: top > 0 ? Math.max(0, Math.min(1, item.totalAmount / top)) : 0,
    share: shareLabel(item.totalAmount, dayTotal),
  }));
}
