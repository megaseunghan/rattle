/** 출퇴근 정정 요청 알림 카드(홈 겹친 알림·알림 탭 확인할 일). 순수 함수라 화면 없이 검사한다. */
import type { AlertCardItem } from '../../home/alerts/AlertCard';

/** 이름은 세 명까지, 나머지는 '외 n명'. */
export function correctionNames(names: readonly string[]): string {
  return names.slice(0, 3).join(', ') + (names.length > 3 ? ` 외 ${names.length - 3}명` : '');
}

/** 요청이 없거나 불러오지 못했으면 카드를 만들지 않는다. 처리하면 사라지므로 닫기 없음. */
export function correctionRequestCards(count: number, names: readonly string[], onOpen: () => void): AlertCardItem[] {
  if (count <= 0) return [];
  const who = correctionNames(names);
  return [{
    key: 'attendance-corrections', title: `출퇴근 정정 요청 ${count}건이 왔어요`, description: `${who ? `${who} · ` : ''}확인하기`,
    actionHint: '정정 요청을 확인하고 승인하거나 반려해요', onPress: onOpen,
  }];
}

/** 정정 요청을 불러오지 못하면 '없음'으로 보이지 않게 다시 불러오기 카드를 둔다. */
export function correctionFailureCards(onRetry: () => void): AlertCardItem[] {
  return [{
    key: 'attendance-corrections-failed', title: '출퇴근 정정 요청을 불러오지 못했어요', description: '정정 요청 · 다시 불러오기',
    actionHint: '정정 요청을 다시 불러와요', onPress: onRetry,
  }];
}
