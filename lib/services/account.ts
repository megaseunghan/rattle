import { supabase } from '../supabase';
import { UserFacingError } from '../utils/error';
import { requestAppleCredential } from './socialAuth';
import { forgetAttendanceDeviceCredentials } from './attendanceCredentials';

export async function deleteAccount(): Promise<void> {
  const { data: account, error: accountError } = await supabase.auth.getUser();
  if (accountError || !account.user) throw new UserFacingError('다시 로그인한 뒤 탈퇴해주세요.');
  const apple = account.user.identities?.find(identity => identity.provider === 'apple');
  let appleAuthorizationCode: string | undefined;
  if (apple) {
    const { credential } = await requestAppleCredential();
    if (!credential.authorizationCode || credential.user !== (apple.identity_data?.sub ?? apple.id)) {
      throw new UserFacingError('가입할 때 사용한 Apple 계정으로 인증해주세요.');
    }
    appleAuthorizationCode = credential.authorizationCode;
  }
  const { data, error } = await supabase.functions.invoke('delete-account', { body: { appleAuthorizationCode } });
  if (error) {
    if (error.context instanceof Response) {
      const body = await error.context.clone().json().catch(() => null);
      if (body?.code === 'ACCOUNT_OWNS_STORES') {
        throw new UserFacingError('소유한 매장이 있어요. 매장을 삭제하거나 멤버 관리에서 소유권을 이전한 뒤 탈퇴해주세요. 삭제한 매장은 7일 뒤 완전히 삭제된 다음 탈퇴할 수 있어요.');
      }
      if (body?.code === 'APPLE_REAUTH_REQUIRED' || body?.code === 'APPLE_ACCOUNT_MISMATCH') {
        throw new UserFacingError('가입할 때 사용한 Apple 계정으로 다시 인증해주세요.');
      }
      if (body?.code === 'APPLE_UNLINK_FAILED') {
        throw new UserFacingError('Apple 연결을 해제하지 못했어요. 잠시 후 다시 시도해주세요.');
      }
    }
    throw new UserFacingError('탈퇴하지 못했어요. 잠시 후 다시 시도해주세요.');
  }
  if (data?.success !== true) throw new UserFacingError('탈퇴 결과를 확인하지 못했어요. 다시 로그인해 확인해주세요.');
  // 탈퇴한 계정의 출퇴근 휴대폰 비밀값은 이 휴대폰에서 지운다(로그아웃 때는 남겨 두므로 여기서 지움). 실패해도 탈퇴는 끝났다.
  try { await forgetAttendanceDeviceCredentials(account.user.id); } catch { /* 탈퇴는 끝났다. 남은 값은 사용자별 키라 다른 계정이 읽지 못한다. */ }
}
