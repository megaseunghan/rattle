import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.99.3';
import { createPhotoCleanupHandler, verifyCleanupSignature, type PhotoCleanupTarget } from './handler.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
// 증빙 파기와 같은 서명 키를 쓴다(서명 앞말이 달라 서로의 토큰은 통하지 않는다).
const signingSecret = Deno.env.get('EVIDENCE_PURGE_TOKEN');
const CLAIM_LIMIT = 200;

Deno.serve(createPhotoCleanupHandler({
  verify: token => verifyCleanupSignature(token, signingSecret),
  claim: async () => {
    const { data, error } = await admin.rpc('claim_photo_cleanup', { p_limit: CLAIM_LIMIT });
    if (error) throw error;
    return (data ?? []) as PhotoCleanupTarget[];
  },
  remove: async (bucket, paths) => {
    const { data, error } = await admin.storage.from(bucket).remove(paths);
    if (error) throw error;
    return data?.length ?? 0;
  },
  finish: async (claimed, removed, failed) => {
    const { error } = await admin.rpc('finish_photo_cleanup', { p_claimed: claimed, p_removed: removed, p_failed: failed });
    if (error) throw error;
  },
}));
