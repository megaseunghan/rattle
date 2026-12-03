import { supabase } from '../supabase';
import { UserFacingError } from '../utils/error';

/**
 * 개인 프로필 한 항목(이름 또는 휴대폰 번호)만 저장한다(S33, 2026-12-03).
 * auth user_metadata는 바뀐 키만 보낸다(GoTrue가 최상위 키를 병합). 다른 항목은 건드리지 않는다.
 * 본인 store_members 행도 바뀐 열만 맞춘다(best-effort, 권한 없는 행은 RLS로 0행). 휴대폰 번호는 숫자만 저장한다.
 */
export type ProfileFieldKey = 'name' | 'phone';

export async function updateUserProfileField(key: ProfileFieldKey, value: string): Promise<void> {
  const trimmed = value.trim();
  if (key === 'name' && !trimmed) throw new UserFacingError('이름을 적어 주세요.');
  const phone = key === 'phone' ? trimmed.replace(/\D/g, '') : '';
  const { data, error } = await supabase.auth.updateUser({
    data: key === 'name' ? { full_name: trimmed } : { phone: phone || null },
  });
  if (error) throw error;

  const userId = data.user?.id;
  if (userId) {
    // 본인 멤버 행 동기화 (실패해도 프로필 저장 자체는 성공으로 간주)
    await supabase
      .from('store_members')
      .update(key === 'name' ? { applicant_name: trimmed } : { phone: phone || null })
      .eq('user_id', userId);
  }
}

/** 비밀번호 변경 */
export async function updateUserPassword(newPassword: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw error;
}
