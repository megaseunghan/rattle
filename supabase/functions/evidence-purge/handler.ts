type Authentication = { verify(token: string): Promise<boolean> } | { token: string };
/** 매장 파기 때 함께 지울 다른 버킷의 파일(지금은 레시피 사진, 20261204221000). */
export type StoreFile = { bucket_id: string; path: string };
type Dependencies = Authentication & {
  claim(): Promise<string[]>;
  remove(paths: string[]): Promise<void>;
  claimStoreFiles?(): Promise<StoreFile[]>;
  removeStoreFiles?(files: StoreFile[]): Promise<void>;
}

export async function verifyPurgeSignature(token: string, secret: string | undefined, now = Date.now()) {
  const match = /^(\d{10})\.([a-f0-9]{64})$/.exec(token);
  if (!match || !secret) return false;
  const age = Math.floor(now / 1000) - Number(match[1]);
  if (age < -5 || age > 60) return false;
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw', bytes.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'],
  );
  const signature = Uint8Array.from(match[2].match(/../g)!, pair => parseInt(pair, 16));
  return crypto.subtle.verify('HMAC', key, signature, bytes.encode('evidence-purge:' + match[1]));
}

export function createEvidencePurgeHandler(deps: Dependencies) {
  return async (req: Request) => {
    if (req.method !== 'POST') return new Response(null, { status: 405 });
    try {
      const token = req.headers.get('x-evidence-purge-token');
      if (!token || !('verify' in deps ? await deps.verify(token) : token === deps.token)) {
        return new Response(null, { status: 401 });
      }
      // 증빙 → 레시피 사진 순서로 차례로 부른다(두 임대가 동시에 매장 행을 SKIP LOCKED로 잡아 한쪽이 빈손이 되지 않게).
      // 하나가 실패해도 다른 쪽은 시도하고, 하나라도 실패하면 503으로 알린다(다음 날 다시 시도).
      const steps = [
        async () => {
          const paths = await deps.claim();
          if (paths.length) await deps.remove(paths);
        },
        async () => {
          if (!deps.claimStoreFiles || !deps.removeStoreFiles) return;
          const files = await deps.claimStoreFiles();
          if (files.length) await deps.removeStoreFiles(files);
        },
      ];
      const results: PromiseSettledResult<void>[] = [];
      for (const step of steps) results.push(await step().then(() => ({ status: 'fulfilled', value: undefined }) as const, reason => ({ status: 'rejected', reason }) as const));
      if (results.some(r => r.status === 'rejected')) return new Response(null, { status: 503 });
      return new Response(null, { status: 204 });
    } catch { return new Response(null, { status: 503 }); }
  };
}
