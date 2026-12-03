import { useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import { useNavigation } from 'expo-router';

export interface ConfirmLeaveOptions {
  title?: string;
  message?: string;
  discardLabel?: string;
  keepLabel?: string;
  blockLeave?: boolean;
  /**
   * 알림 대신 화면이 직접 묻는다(예: 매입 등록의 임시 저장 시트). 받은 leave()를 부를 때만 원래 이동을 실행한다.
   * 저장 중(blockLeave)에는 부르지 않는다.
   */
  onConfirm?: (leave: () => void) => void;
}

/** 공통 나가기 확인 문구(S29 확정 2026-11-30): 지나친 경어 없이 묻고, 버튼은 나가기 / 계속 적기 두 개다. */
export const LEAVE_CONFIRM_TITLE = '저장하지 않고 나갈까요?';
export const LEAVE_CONFIRM_KEEP = '계속 적기';
export const LEAVE_CONFIRM_DISCARD = '나가기';

/**
 * 스와이프/뒤로가기로 작성 중인 폼이 확인 없이 사라지는 걸 막는다.
 * shouldWarn이 true인 동안 화면을 벗어나려 하면 확인 알림을 띄우고,
 * 저장 성공 등으로 의도적으로 나갈 때는 반환된 bypass()를 네비게이션 직전에 호출한다.
 */
export function useConfirmLeave(shouldWarn: boolean, opts?: ConfirmLeaveOptions) {
  const navigation = useNavigation();
  const bypassRef = useRef(false);
  // 화면이 렌더마다 새 함수를 넘겨도 구독을 다시 걸지 않는다.
  const onConfirm = useRef(opts?.onConfirm);
  onConfirm.current = opts?.onConfirm;
  const hasCustomConfirm = !!opts?.onConfirm;

  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', (e: any) => {
      if (bypassRef.current || !shouldWarn) return;
      e.preventDefault();
      if (opts?.blockLeave) { Alert.alert('저장 중이에요', '처리가 끝난 뒤 이동해 주세요.'); return; }
      const leave = () => navigation.dispatch(e.data.action);
      if (hasCustomConfirm && onConfirm.current) { onConfirm.current(leave); return; }
      Alert.alert(
        opts?.title ?? LEAVE_CONFIRM_TITLE,
        opts?.message ?? '지금 나가면 입력한 내용이 저장되지 않아요.',
        [
          { text: opts?.keepLabel ?? LEAVE_CONFIRM_KEEP, style: 'cancel' },
          { text: opts?.discardLabel ?? LEAVE_CONFIRM_DISCARD, style: 'destructive', onPress: leave },
        ]
      );
    });
    return unsubscribe;
  }, [navigation, shouldWarn, hasCustomConfirm, opts?.title, opts?.message, opts?.discardLabel, opts?.keepLabel, opts?.blockLeave]);

  return () => { bypassRef.current = true; };
}
