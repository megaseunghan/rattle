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
  /**
   * resigned: 같은 계정의 직원 행이 남아 있고 모두 퇴사 처리됨.
   * unlinked: 직원 행 없이 서버가 매장에서 빠진 시각(left_at)만 적음(직원 행 삭제·계정 연결 끊김·직원 미연결 멤버).
   */
  kind: 'resigned' | 'unlinked';
  /**
   * 퇴사한 날(employees.resigned_at 중 가장 늦은 값, ISO). 모르면 null.
   * left_at은 #209 적용 전 행에 적용 시각이 채워져 실제 날짜가 아닐 수 있어 날짜로 쓰지 않는다(분류에만 쓴다).
   */
  leftAt: string | null;
}

export interface MembersByTenure {
  current: StoreMemberWithLeftAt[];
  left: LeftStoreMember[];
}
