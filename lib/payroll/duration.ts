/** 분을 화면용 시간 문구로: 30 → '30분', 60 → '1시간', 90 → '1시간 30분'. 음수·잘못된 값은 거절한다. */
export function durationLabel(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes < 0) throw new RangeError('INVALID_DURATION');
  const rounded = Math.round(minutes);
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  if (hours === 0) return `${rest}분`;
  return rest === 0 ? `${hours}시간` : `${hours}시간 ${rest}분`;
}
