/** S20 소식을 한국 날짜로 묶는다(오늘·어제·M월 D일). 목록 순서(최신 먼저)를 유지한다. */
import type { AppNotification } from '../../../types';

const KST_MS = 9 * 3_600_000;
export function kstDayKey(iso: string): string {
  return new Date(new Date(iso).getTime() + KST_MS).toISOString().slice(0, 10);
}

export function dayLabel(key: string, now: Date = new Date()): string {
  if (key === kstDayKey(now.toISOString())) return '오늘';
  if (key === kstDayKey(new Date(now.getTime() - 86_400_000).toISOString())) return '어제';
  return `${Number(key.slice(5, 7))}월 ${Number(key.slice(8))}일`;
}

export interface DayGroup { key: string; label: string; items: AppNotification[] }

export function groupByDay(notifications: readonly AppNotification[], now: Date = new Date()): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const notification of notifications) {
    const key = kstDayKey(notification.created_at);
    const last = groups[groups.length - 1];
    if (last && last.key === key) groups[groups.length - 1] = { ...last, items: [...last.items, notification] };
    else groups.push({ key, label: dayLabel(key, now), items: [notification] });
  }
  return groups;
}
