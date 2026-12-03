import { Redirect } from 'expo-router';

/**
 * S17 요청함 — 이동 화면(사용자 결정 2026-12-03 RQ-34).
 * 스케줄 변경 신청은 근무표 편집의 신청 목록에서 비교·승인·반려한다(2026-12-01 Q5).
 * 예전 알림·링크로 들어와도 길을 잃지 않게 주소만 남기고 그곳으로 보낸다. 권한은 근무표 편집 경로 차단이 그대로 판단한다.
 */
export default function RequestApprovalsRedirect() {
  return <Redirect href="/schedule-edit?requests=1" />;
}
