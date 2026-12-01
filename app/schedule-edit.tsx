/** 근무표 편집(SCHED). 관리 권한 경로 차단은 ApplicationRoot, 쓰기 권한은 서버 RPC가 검사한다. ?requests=1이면 신청 시트를 바로 연다. */
import { useLocalSearchParams } from 'expo-router';
import { ScheduleEditScreen } from '../lib/components/work/schedule-edit/ScheduleEditScreen';

export default function ScheduleEditRoute() {
  const { requests } = useLocalSearchParams<{ requests?: string | string[] }>();
  return <ScheduleEditScreen openRequests={requests === '1'} />;
}
