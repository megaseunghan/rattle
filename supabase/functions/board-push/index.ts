import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.99.3';
import { createBoardPushHandler, type ExpoMessage, type ExpoTicket, type PushRow } from './handler.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
// Expo 프로젝트에서 '푸시 보안 강화'를 켠 경우에만 필요하다. 없으면 붙이지 않는다.
const expoAccessToken = Deno.env.get('EXPO_ACCESS_TOKEN');
const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

Deno.serve(createBoardPushHandler({
  authorize: async authorization => {
    const caller = createClient(url, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
    const { data, error } = await caller.auth.getUser();
    return error ? null : data.user?.id ?? null;
  },
  claim: async (actor, postIds, commentId) => {
    const { data, error } = await admin.rpc('claim_board_push', { p_actor: actor, p_post_ids: postIds, p_comment_id: commentId });
    if (error) throw error;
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
