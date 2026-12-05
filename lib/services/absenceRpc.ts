/**
 * 결원·대타·주휴 서비스 공통 RPC 처리(docs/intent/결원-대타-주휴-인건비.md).
 * - 서버는 고정 코드만 던지고, 서비스마다 둔 코드→문구 표로 바꾼다. DB 원문은 화면에 내보내지 않는다.
 * - 서버에 함수가 아직 없을 때(PGRST202)만: 조회는 빈 결과, 저장은 '아직 쓸 수 없어요'로 실패한다.
 *   권한 거절·다른 서버 오류는 빈 결과로 바꾸지 않는다.
 */
import { supabase } from '../supabase';
import { UserFacingError } from '../utils/error';

export type ErrorTable = Readonly<Record<string, string>>;
interface RpcError { code?: unknown; message?: unknown }

export const NOT_READY_MESSAGE = '아직 쓸 수 없어요. 잠시 뒤 다시 시도해 주세요.';
export const READ_FAILED_MESSAGE = '불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.';
export const SAVE_FAILED_MESSAGE = '저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.';
export const SAVE_UNKNOWN_MESSAGE = '저장됐는지 확인하지 못했어요. 새로고침해서 확인해 주세요.';

/** rejected: 서버가 거절해 아무것도 바뀌지 않음 / unknown: 응답을 못 받아 반영 여부를 모름 */
export type AbsenceOutcome = 'rejected' | 'unknown';

/**
 * 화면에 보여 줄 문구를 가진 오류. code는 PostgREST/Postgres 코드(isAccessDenied가 읽는다),
 * serverCode는 서버 고정 코드(모르면 null), outcome은 저장 결과를 아는지.
 */
export class AbsenceServiceError extends UserFacingError {
  readonly code: string | undefined;
  readonly serverCode: string | null;
  readonly outcome: AbsenceOutcome;
  constructor(message: string, info: { code?: string; serverCode?: string | null; outcome?: AbsenceOutcome } = {}) {
    super(message);
    this.name = 'AbsenceServiceError';
    this.code = info.code;
    this.serverCode = info.serverCode ?? null;
    this.outcome = info.outcome ?? 'rejected';
  }
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** 서버에 그 함수가 아직 없는지(마이그레이션 미적용). 그 밖의 오류와 섞지 않는다. */
export function isFunctionMissing(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as RpcError).code === 'PGRST202';
}

/** 오류에서 표에 있는 서버 고정 코드를 찾는다(메시지가 코드 그대로이거나 코드를 품은 경우). */
export function serverCodeIn(error: unknown, table: ErrorTable): string | null {
  const message = text((error as RpcError | null | undefined)?.message);
  if (!message) return null;
  if (Object.prototype.hasOwnProperty.call(table, message)) return message;
  return Object.keys(table).find(code => message.includes(code)) ?? null;
}

export function userMessageFor(error: unknown, table: ErrorTable, fallback: string): string {
  const code = serverCodeIn(error, table);
  return code ? table[code] : fallback;
}

/** 서버가 정한 코드가 있으면 거절, 없으면(네트워크·시간 초과) 결과 모름. */
function outcomeOf(error: unknown): AbsenceOutcome {
  const code = text((error as RpcError | null | undefined)?.code);
  return /^(?:[0-9A-Z]{5}|PGRST\d+)$/.test(code) && !code.startsWith('08') && code !== '57014' ? 'rejected' : 'unknown';
}

export function toReadError(error: unknown, table: ErrorTable): AbsenceServiceError {
  return new AbsenceServiceError(userMessageFor(error, table, READ_FAILED_MESSAGE),
    { code: text((error as RpcError | null)?.code) || undefined, serverCode: serverCodeIn(error, table) });
}

export function toWriteError(error: unknown, table: ErrorTable): AbsenceServiceError {
  const code = text((error as RpcError | null)?.code) || undefined;
  if (isFunctionMissing(error)) return new AbsenceServiceError(NOT_READY_MESSAGE, { code, serverCode: 'NOT_READY' });
  const serverCode = serverCodeIn(error, table);
  if (serverCode) return new AbsenceServiceError(table[serverCode], { code, serverCode });
  const outcome = outcomeOf(error);
  return new AbsenceServiceError(outcome === 'unknown' ? SAVE_UNKNOWN_MESSAGE : SAVE_FAILED_MESSAGE, { code, outcome });
}

/** 조회 RPC. 함수가 없을 때만 empty()를 돌려준다. 응답이 비어 있어도 empty()다. */
export async function callReadRpc<T>(name: string, args: Record<string, unknown>, empty: () => T, table: ErrorTable,
  parse: (data: unknown) => T = data => data as T): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) {
    if (isFunctionMissing(error)) return empty();
    throw toReadError(error, table);
  }
  return data == null ? empty() : parse(data);
}

/** 저장 응답을 기다리는 최대 시간(출퇴근 저장 executeAttendance와 같은 15초). 넘으면 결과 모름으로 멈춘다. */
export const WRITE_TIMEOUT_MS = 15_000;

type RpcResponse = { data: unknown; error: unknown };
type RpcRequest = PromiseLike<RpcResponse> & { abortSignal?: (signal: AbortSignal) => PromiseLike<RpcResponse> };

/** 시간 제한을 두고 보낸다. 시간이 지나면 요청을 취소하고 결과 모름으로 던진다(서버가 이미 저장했을 수 있어 다시 보내지 않는다). */
async function sendWithTimeout(name: string, args: Record<string, unknown>): Promise<RpcResponse> {
  const controller = new AbortController();
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { expired = true; reject(new Error('WRITE_TIMEOUT')); controller.abort(); }, WRITE_TIMEOUT_MS);
  });
  try {
    const request = supabase.rpc(name, args) as unknown as RpcRequest;
    const pending = request.abortSignal ? request.abortSignal(controller.signal) : request;
    const response = await Promise.race([Promise.resolve(pending), timeout]);
    if (expired) throw new Error('WRITE_TIMEOUT');
    return response;
  } catch (error) {
    if (expired) throw new AbsenceServiceError(SAVE_UNKNOWN_MESSAGE, { code: 'WRITE_TIMEOUT', outcome: 'unknown' });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** 저장 RPC. 실패는 언제나 AbsenceServiceError(문구·거절/결과 모름)로 던진다. 15초 안에 응답이 없으면 결과 모름. */
export async function callWriteRpc<T>(name: string, args: Record<string, unknown>, table: ErrorTable): Promise<T> {
  let response: RpcResponse;
  try {
    response = await sendWithTimeout(name, args);
  } catch (error) {
    if (error instanceof AbsenceServiceError) throw error;
    throw toWriteError(error, table);
  }
  if (response.error) throw toWriteError(response.error, table);
  return response.data as T;
}

/** 저장 오류가 결과를 모르는 경우인지(훅이 다시 저장하지 않고 새로고침으로 확인하게 한다). */
export function isOutcomeUnknown(error: unknown): boolean {
  if (error instanceof AbsenceServiceError) return error.outcome === 'unknown';
  // 보내기 전 검증(UserFacingError)은 서버에 아무것도 보내지 않았다.
  return !(error instanceof UserFacingError);
}
