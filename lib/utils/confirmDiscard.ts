import { Alert } from 'react-native';

/**
 * 입력 시트를 닫을 때 적던 내용을 버릴지 묻는 공통 확인창(UX 검토 2·3번, 2026-12-04).
 * 화면을 떠날 때 묻는 문구(useConfirmLeave: '저장하지 않고 나갈까요?')와 남는 버튼 이름 '계속 적기'를 맞췄다.
 */
export const DISCARD_CONFIRM_TITLE = '적은 내용을 버릴까요?';
export const DISCARD_CONFIRM_MESSAGE = '저장하지 않은 내용은 사라져요.';
export const DISCARD_CONFIRM_KEEP = '계속 적기';
export const DISCARD_CONFIRM_DISCARD = '버리기';

/** '버리기'를 고를 때만 onDiscard를 부른다. message는 버리면 생기는 일이 다를 때만 바꾼다. */
export function confirmDiscard(onDiscard: () => void, message: string = DISCARD_CONFIRM_MESSAGE): void {
  Alert.alert(DISCARD_CONFIRM_TITLE, message, [
    { text: DISCARD_CONFIRM_KEEP, style: 'cancel' },
    { text: DISCARD_CONFIRM_DISCARD, style: 'destructive', onPress: onDiscard },
  ]);
}
