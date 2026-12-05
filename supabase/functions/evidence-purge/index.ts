import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.99.3';
import { createEvidencePurgeHandler, verifyPurgeSignature, type StoreFile } from './handler.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const bucket = admin.storage.from('transaction-evidence');
const signingSecret = Deno.env.get('EVIDENCE_PURGE_TOKEN');

async function removePath(path: string) {
  let outcome = 'unknown';
  try {
    const { data, error } = await bucket.remove([path]);
    if (error) outcome = 'failed';
    else if (data?.length === 1 && data[0].name === path) outcome = 'confirmed';
  } catch {
    // A lost response can follow a committed Storage metadata delete.
  }
  const { error } = await admin.rpc('record_evidence_purge_result', { p_path: path, p_outcome: outcome });
  return !error && outcome === 'confirmed';
}

// 레시피 사진 등 매장 파일: 버킷마다 Storage API로 지우고 경로별 확인을 DB에 적는다(20261204221000).
async function removeStoreFile(file: StoreFile) {
  let outcome = 'unknown';
  try {
    const { data, error } = await admin.storage.from(file.bucket_id).remove([file.path]);
    if (error) outcome = 'failed';
    else if (data?.length === 1 && data[0].name === file.path) outcome = 'confirmed';
  } catch {
    // 응답을 잃어도 Storage 쪽 삭제는 끝났을 수 있다. 다음 실행에서 다시 확인한다.
  }
  const { error } = await admin.rpc('record_store_file_purge_result', { p_bucket: file.bucket_id, p_path: file.path, p_outcome: outcome });
  return !error && outcome === 'confirmed';
}

Deno.serve(createEvidencePurgeHandler({
  verify: token => verifyPurgeSignature(token, signingSecret),
  claim: async () => {
    const { data, error } = await admin.rpc('claim_expired_evidence_paths');
    if (error) throw error;
    return data;
  },
  remove: async paths => {
    let complete = true;
    for (let i = 0; i < paths.length; i += 8) {
      const results = await Promise.allSettled(paths.slice(i, i + 8).map(removePath));
      if (results.some(r => r.status === 'rejected' || !r.value)) complete = false;
    }
    if (!complete) throw new Error('EVIDENCE_PURGE_INCOMPLETE');
  },
  claimStoreFiles: async () => {
    const { data, error } = await admin.rpc('claim_expired_store_file_paths');
    if (error) throw error;
    return (data ?? []) as StoreFile[];
  },
  removeStoreFiles: async files => {
    let complete = true;
    for (let i = 0; i < files.length; i += 8) {
      const results = await Promise.allSettled(files.slice(i, i + 8).map(removeStoreFile));
      if (results.some(r => r.status === 'rejected' || !r.value)) complete = false;
    }
    if (!complete) throw new Error('STORE_FILE_PURGE_INCOMPLETE');
  },
}));
