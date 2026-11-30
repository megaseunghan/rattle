/**
 * 자정을 넘기는(익일) 근무 계산. 근무는 출근한 날짜에 귀속하고, 끝이 시작보다 이르면 다음 날 끝으로 본다.
 * 시작 = 끝은 익일이 아니라 길이를 알 수 없는 입력으로 본다. 서버(QR 출퇴근 스케줄 비교)와 같은 기준이다.
 */
export const DAY_MINUTES = 24 * 60;
/** 이보다 긴 근무는 막지 않고 경고만 한다(QR 출퇴근이 한 근무로 묶는 시간과 같다). */
export const LONG_SHIFT_MINUTES = 16 * 60;

/** 'HH:MM' 또는 'HH:MM:SS'를 자정 이후 분으로. 형식이 틀리면 null. */
export function clockMinutes(time: string | null | undefined): number | null {
  const match = time?.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes >= 0 && minutes <= DAY_MINUTES ? minutes : null;
}

/** 끝이 시작보다 이르면 익일 근무다. 같으면 익일이 아니라 잘못된 입력으로 본다. */
export function isOvernight(start: string | null | undefined, end: string | null | undefined): boolean {
  const from = clockMinutes(start), to = clockMinutes(end);
  return from != null && to != null && to < from;
}

/** 근무 길이(분). 끝 < 시작이면 다음 날 끝으로 본다. 시각을 읽지 못하거나 시작 = 끝(예전에 저장된 잘못된 입력)이면 null. */
export function shiftMinutes(start: string | null | undefined, end: string | null | undefined): number | null {
  const from = clockMinutes(start), to = clockMinutes(end);
  if (from == null || to == null || from === to) return null;
  return to < from ? to + DAY_MINUTES - from : to - from;
}

/** 시작 = 끝처럼 길이를 알 수 없는 근무에 보이는 문구. 숨기지 않고 고칠 수 있게 보인다. */
export const UNKNOWN_SHIFT_TEXT = '시간 확인 필요';

/** 시작 = 끝(길이를 알 수 없는 예전 입력)인지. */
export function isUnknownShift(start: string | null | undefined, end: string | null | undefined): boolean {
  const from = clockMinutes(start);
  return from != null && from === clockMinutes(end);
}

/** '22:00 – 익일 02:00'처럼 끝 시각 앞에 익일을 붙인다. 시작 = 끝이면 '시간 확인 필요'. */
export function shiftRangeText(start: string, end: string, separator = ' – '): string {
  if (isUnknownShift(start, end)) return UNKNOWN_SHIFT_TEXT;
  return `${start.slice(0, 5)}${separator}${isOvernight(start, end) ? '익일 ' : ''}${end.slice(0, 5)}`;
}

export type ShiftInputCheck =
  | { ok: false; message: string }
  | { ok: true; overnight: boolean; warning: string | null };

/** 근무표 편집 검사. 시작 = 끝만 막고, 익일은 허용하며, 16시간 넘는 근무는 경고만 한다. */
export function checkShiftInput(start: string, end: string): ShiftInputCheck {
  const from = clockMinutes(start), to = clockMinutes(end);
  if (from != null && from === to) return { ok: false, message: '시작과 종료 시간이 같아요. 종료 시간을 바꿔주세요' };
  const minutes = shiftMinutes(start, end);
  if (minutes == null) return { ok: false, message: '시간을 다시 골라주세요' };
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  const length = rest ? `${hours}시간 ${rest}분` : `${hours}시간`;
  return {
    ok: true,
    overnight: isOvernight(start, end),
    warning: minutes > LONG_SHIFT_MINUTES ? `${length} 근무예요. 시간이 맞는지 확인해주세요` : null,
  };
}
