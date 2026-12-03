/* design-system: DESIGN.md 인건비(S05) — 명세 작성은 긴 입력이라 새 화면(전체 화면 모달)으로 연다(2026-11-30 확정: "긴 입력은 새 화면").
 * 라우트를 새로 만들지 않고 인건비 화면 안에서 연다(화면 목록·명세 ID를 늘리지 않음). 적던 공제가 있으면 나가기 전에 묻는다. */
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors } from '../../../constants/colors';
import { AppBar } from '../ui';
import { PayrollSlip, type PayrollSlipProps } from './PayrollSlip';

interface Props extends Omit<PayrollSlipProps, 'onDirtyChange'> {
  visible: boolean;
  onClose: () => void;
  /** 근무시간 입력처럼 이 화면 위에 띄울 것(같은 모달 안에 두어야 iOS에서 겹쳐 뜬다) */
  overlay?: ReactNode;
}

export function PayrollSlipModal({ visible, onClose, overlay, ...slip }: Props) {
  const [dirty, setDirty] = useState(false);
  const asking = useRef(false);
  const onDirtyChange = useCallback((value: boolean) => setDirty(value), []);
  function requestClose() {
    if (slip.isSavingDeductions) return;
    if (!dirty) { onClose(); return; }
    if (asking.current) return;
    asking.current = true;
    Alert.alert('저장하지 않고 나갈까요?', '적던 공제는 반영되지 않아요.', [
      { text: '계속 적기', style: 'cancel', onPress: () => { asking.current = false; } },
      { text: '나가기', style: 'destructive', onPress: () => { asking.current = false; onClose(); } },
    ]);
  }
  const month = Number(slip.yearMonth.slice(5, 7));
  return <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={requestClose}>
    <SafeAreaView style={s.page} edges={['top', 'left', 'right']}>
      <AppBar title={`${slip.employee.name} · ${month}월 급여 명세`} onBack={requestClose} />
      <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
          <View style={s.card}><PayrollSlip {...slip} onDirtyChange={onDirtyChange} /></View>
        </ScrollView>
      </KeyboardAvoidingView>
      {overlay}
    </SafeAreaView>
  </Modal>;
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: Colors.homeCanvas },
  flex: { flex: 1 },
  scroll: { padding: 20, paddingBottom: 48 },
  card: { backgroundColor: Colors.white, borderRadius: 20, paddingVertical: 18, paddingHorizontal: 20 },
});
