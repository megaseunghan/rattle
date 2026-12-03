import { Redirect } from 'expo-router';

/**
 * S19 근무시간 안내 — 이동 화면(사용자 결정 2026-12-03 RQ-34).
 * 근무시간은 QR 출퇴근으로 저절로 기록되고 내 근무 탭에서 본다. 예전 링크로 들어오면 내 근무 탭으로 보낸다.
 */
export default function WorkMinutesRedirect() {
  return <Redirect href={{ pathname: '/(tabs)', params: { targetTab: 'work', homeScope: 'store' } }} />;
}
