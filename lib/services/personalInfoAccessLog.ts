import { supabase } from '../supabase';

/**
 * 개인정보 접근 기록(20261204161000). 계좌 전체 보기는 서버(reveal_account_number)가 직접 적으므로 여기서 보내지 않는다.
 * 여기로 보내는 것은 서버가 알 수 없는 순간뿐이다:
 *  - payroll_csv_export: CSV는 이미 받은 행으로 기기에서 만들기 때문에 내보내는 순간을 앱만 안다.
 *  - staff_contact_view: 연락처는 표 조회(RLS)로 읽혀서 DB 안에서 '봤다'를 남길 수 없다.
 */
export type PersonalInfoAccessAction = 'payroll_csv_export' | 'staff_contact_view';
export type PersonalInfoTargetKind = 'payroll' | 'employee' | 'daily_laborer' | 'store_members';

export interface PersonalInfoAccessInput {
  storeId: string;
  action: PersonalInfoAccessAction;
  targetKind: PersonalInfoTargetKind;
  targetId?: string | null;
  targetCount?: number | null;
  /** 'all' 또는 'YYYY-MM' */
  scope?: string | null;
}

export async function logPersonalInfoAccess(input: PersonalInfoAccessInput): Promise<void> {
  const { error } = await supabase.rpc('log_personal_info_access', {
    p_store_id: input.storeId,
    p_action: input.action,
    p_target_kind: input.targetKind,
    p_target_id: input.targetId ?? null,
    p_target_count: input.targetCount ?? null,
    p_scope: input.scope ?? null,
  });
  if (error) throw error;
}
