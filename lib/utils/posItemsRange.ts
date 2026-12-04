/**
 * S24 품목별 매출 주소의 조회 범위(영업일 시작·끝, 서버 get_pos_daily_summaries의 date_from·date_to).
 * 서버는 '2026-10-31T15:00:00+00:00'처럼 '+' 시간대로 주는데, 외부 링크(rattle://...)는 expo-router의
 * extractExpoPathFromURL이 '%2B'를 '+'로 푼 채 쿼리를 다시 읽어 '+'가 공백이 된다.
 * 받을 때는 공백을 되돌려 읽고, 앱 안 이동도 방어용으로 '+'가 없는 Z 형식으로 넘긴다.
 */

/** 날짜·시각·시간대(Z 또는 ±HH:MM)까지 있는 ISO 시각만 받는다. */
const RANGE_PARAM = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;
/** '+HH:MM'이 쿼리 해석에서 ' HH:MM'으로 바뀐 끝부분 */
const SPACED_OFFSET = / (\d{2}:\d{2})$/;
/** 소수 초. 표준이 정한 3자리가 아니면 엔진(Hermes)마다 Date.parse가 다를 수 있어 3자리로 맞춘다. */
const FRACTION = /\.(\d{1,6})(?=Z|[+-])/;

/** 주소로 받은 범위 값을 Z 형식 ISO 시각으로 읽는다. 읽을 수 없으면 null. */
export function parsePosRangeParam(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const restored = value.replace(SPACED_OFFSET, '+$1');
  if (!RANGE_PARAM.test(restored)) return null;
  const time = Date.parse(restored.replace(FRACTION, (_, digits: string) => `.${digits.padEnd(3, '0').slice(0, 3)}`));
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/** 매출 달력에서 그날 품목별 매출로 가는 주소. 범위를 읽지 못하거나 끝이 시작보다 앞서면 null. */
export function posItemsHref(date: string, dateFrom: string, dateTo: string): string | null {
  const from = parsePosRangeParam(dateFrom);
  const to = parsePosRangeParam(dateTo);
  if (!from || !to || from >= to) return null;
  return `/pos/${date}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
}
