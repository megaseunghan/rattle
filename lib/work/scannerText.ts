/** S46 매장폰 화면 문구 계산(시안 ATT v1 A안). */
import type { AttendanceScanner } from '../../types';
import { kstDate, kstDateOf } from './dates';

function dayText(date: string): string {
  const [, month, day] = date.split('-').map(Number);
  return `${month}월 ${day}일`;
}

/** '11월 20일 등록 · 마지막 사용 오늘' · '12월 1일 등록 · 아직 쓰지 않았어요' */
export function scannerUsageText(row: Pick<AttendanceScanner, 'created_at' | 'last_seen_at'>, nowMs: number): string {
  const registered = `${dayText(kstDateOf(row.created_at))} 등록`;
  if (!row.last_seen_at) return `${registered} · 아직 쓰지 않았어요`;
  const seen = kstDateOf(row.last_seen_at);
  const today = kstDate(nowMs);
  const yesterday = kstDate(nowMs - 24 * 60 * 60 * 1000);
  const when = seen === today ? '오늘' : seen === yesterday ? '어제' : dayText(seen);
  return `${registered} · 마지막 사용 ${when}`;
}

/** 등록 QR 남은 시간 'm:ss'. 끝나는 시각(ms)이 없거나 지났으면 '0:00' */
export function remainingText(expiresAtMs: number, nowMs: number): string {
  const left = Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000));
  const safe = Number.isFinite(left) ? left : 0;
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}
