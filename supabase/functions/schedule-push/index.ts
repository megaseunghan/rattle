import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.99.3';
import {
  createSchedulePushHandler, PushForbiddenError, type ExpoMessage, type ExpoTicket, type PushRow,
} from './handler.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
// Expo 프로젝트에서 '푸시 보안 강화'를 켠 경우에만 필요하다. 없으면 붙이지 않는다.
const expoAccessToken = Deno.env.get('EXPO_ACCESS_TOKEN');
const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_PUSH_TIMEOUT_MS = 10_000;

Deno.serve(createSchedulePushHandler({
  authorize: async authorization => {
    const caller = createClient(url, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
    const { data, error } = await caller.auth.getUser();
    return error ? null : data.user?.id ?? null;
  },
  claim: async (actor, target) => {
    const { data, error } = target.type === 'cover'
      ? await admin.rpc('claim_schedule_push', { p_actor: actor, p_cover_request_id: target.coverRequestId })
      : await admin.rpc('claim_pay_reduction_push', { p_actor: actor, p_pay_reduction_id: target.payReductionId });
    // 신청자·수락자(또는 정정 대상)가 아니면 서버가 42501로 거절한다. 그 밖의 오류 내용은 밖으로 내보내지 않는다.
    if (error) throw error.code === '42501' ? new PushForbiddenError() : new Error('claim_failed');
    return (data ?? []) as PushRow[];
  },
  send: async (messages: ExpoMessage[]) => {
    const response = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json', 'Content-Type': 'application/json',
        ...(expoAccessToken ? { Authorization: `Bearer ${expoAccessToken}` } : {}),
      },
      body: JSON.stringify(messages),
      // Expo가 답하지 않아도 함수가 끝까지 붙잡히지 않게 한다.
      signal: AbortSignal.timeout(EXPO_PUSH_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error('expo_push_failed');
    const payload = await response.json() as { data?: ExpoTicket[] };
    if (!Array.isArray(payload.data)) throw new Error('expo_push_malformed');
    return payload.data;
  },
  prune: async tokens => {
    const { error } = await admin.rpc('prune_push_tokens', { p_tokens: tokens });
    if (error) throw error;
  },
}));
