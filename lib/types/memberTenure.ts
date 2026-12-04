import type { Employee, StoreMember } from '../../types';

/**
 * 멤버 관리 '떠난 사람' 묶음에 쓰는 퇴사 시각 칸.
 * 두 칸 모두 보유 기간 파기 SQL(20261204220000, PR #209)에서 서버 트리거가 채운다. 적용 전 서버에는 없으므로 선택 칸이다.
 * 통합 계획: types/index.ts 소유 작업에서 Employee.resigned_at, StoreMember.left_at으로 옮기고 이 파일을 지운다.
 */
export type EmployeeWithResignedAt = Employee & {
  /** 퇴사(비활성) 처리 시각. 비활성인데 비어 있으면 서버 적용 전 퇴사라 시각을 모른다. */
  resigned_at?: string | null;
};

export type StoreMemberWithLeftAt = StoreMember & {
  /** 같은 매장·계정의 직원 행이 모두 지워졌거나 계정 연결이 끊긴 시각. 있으면 매장을 떠난 사람이다. */
  left_at?: string | null;
};

export interface LeftStoreMember {
  member: StoreMemberWithLeftAt;
  /** 화면에 보일 이름 */
  name: string;
  /** 떠난 시각(ISO). 모르면 null */
  leftAt: string | null;
}

export interface MembersByTenure {
  current: StoreMemberWithLeftAt[];
  left: LeftStoreMember[];
}
