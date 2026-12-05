// 하루 한 번 남은 사진 파일(게시판·FAQ 사진, 대표 이미지)을 지운다.
// 무엇을 지울지는 서버(claim_photo_cleanup)가 정한다. 이 함수는 그 목록을 Storage API로 지우고 결과 개수만 적는다.
// 파일을 지운 뒤 사진 줄 정리는 서버(finish_photo_cleanup)가 파일이 실제로 없어졌는지 스스로 확인하고 한다.
// 부르는 쪽은 예약 작업(private.dispatch_photo_cleanup)뿐이다. 로그인 대신 서명(x-photo-cleanup-token)으로 확인한다.

export interface PhotoCleanupTarget {
  bucket_id: string;
  path: string;
}

type Authentication = { verify(token: string): Promise<boolean> } | { token: string };
type Dependencies = Authentication & {
  claim(): Promise<PhotoCleanupTarget[]>;
  /** 한 버킷에서 경로 묶음을 지우고, 실제로 지운 개수를 돌려준다. */
  remove(bucket: string, paths: string[]): Promise<number>;
  finish(claimed: number, removed: number, failed: number): Promise<void>;
};

const CHUNK = 100;
const SIGNATURE_PREFIX = 'photo-cleanup:';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
// 서버 판정과 같은 이름 모양만 지운다(서버 목록이 잘못돼도 다른 모양의 파일은 건드리지 않는다).
const PATH_SHAPE = new Map<string, RegExp>([
  ['board-photos', new RegExp(`^${UUID}/${UUID}\\.jpg$`)],
  ['faq-photos', new RegExp(`^${UUID}\\.jpg$`)],
  ['avatars', new RegExp(`^${UUID}\\.jpg$`)],
]);

const headers = { 'Cache-Control': 'no-store' };
const reply = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers });

/** 증빙 파기와 같은 규칙(10자리 초.hex64, -5~60초)이지만 서명 앞말이 달라 서로의 토큰은 통하지 않는다. */
export async function verifyCleanupSignature(token: string, secret: string | undefined, now = Date.now()): Promise<boolean> {
  const match = /^(\d{10})\.([a-f0-9]{64})$/.exec(token);
  if (!match || !secret) return false;
  const age = Math.floor(now / 1000) - Number(match[1]);
  if (age < -5 || age > 60) return false;
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw', bytes.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'],
  );
  const signature = Uint8Array.from(match[2].match(/../g)!, pair => parseInt(pair, 16));
  return crypto.subtle.verify('HMAC', key, signature, bytes.encode(SIGNATURE_PREFIX + match[1]));
}

async function authorized(deps: Authentication, token: string | null): Promise<boolean> {
  if (!token) return false;
  try {
    return 'verify' in deps ? await deps.verify(token) : token === deps.token;
  } catch {
    return false;
  }
}

function isTarget(row: unknown): row is PhotoCleanupTarget {
  if (typeof row !== 'object' || row === null) return false;
  const { bucket_id: bucket, path } = row as { bucket_id?: unknown; path?: unknown };
  if (typeof bucket !== 'string' || typeof path !== 'string') return false;
  return PATH_SHAPE.get(bucket)?.test(path) ?? false;
}

/** 버킷별로 모은다. 허용하지 않은 버킷·모양이 다른 경로는 빼고 그 개수를 센다. */
function groupByBucket(rows: unknown[]): { groups: Map<string, string[]>; skipped: number } {
  const groups = new Map<string, string[]>();
  let skipped = 0;
  for (const row of rows) {
    if (!isTarget(row)) { skipped += 1; continue; }
    groups.set(row.bucket_id, [...(groups.get(row.bucket_id) ?? []), row.path]);
  }
  return { groups, skipped };
}

export function createPhotoCleanupHandler(deps: Dependencies) {
  return async (req: Request) => {
    if (req.method !== 'POST') return reply(405, { code: 'METHOD_NOT_ALLOWED' });
    if (!(await authorized(deps, req.headers.get('x-photo-cleanup-token')))) return reply(401, { code: 'AUTH_REQUIRED' });

    let rows: unknown[];
    try {
      const claimed = await deps.claim();
      if (!Array.isArray(claimed)) throw new Error('CLEANUP_MALFORMED');
      rows = claimed;
    } catch { return reply(503, { code: 'CLEANUP_UNAVAILABLE' }); }

    const { groups, skipped } = groupByBucket(rows);
    let removed = 0;
    let failed = skipped;
    for (const [bucket, paths] of groups) {
      for (let start = 0; start < paths.length; start += CHUNK) {
        const chunk = paths.slice(start, start + CHUNK);
        try {
          const count = await deps.remove(bucket, chunk);
          const done = Number.isFinite(count) ? Math.min(Math.max(Math.trunc(count), 0), chunk.length) : 0;
          removed += done;
          failed += chunk.length - done;
        } catch { failed += chunk.length; }
      }
    }
    // 기록은 덤이다. 실패해도 다음 날 다시 돌며 줄 정리도 그때 된다.
    try { await deps.finish(rows.length, removed, failed); } catch { /* 다음 실행이 다시 정리한다 */ }
    return reply(200, { claimed: rows.length, removed, failed });
  };
}
