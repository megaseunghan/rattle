/* design-system: DESIGN.md 「탭 구조·주요 화면 시안 확정 · 2026-11-30」 — 더보기 '로그아웃' 확인 바텀시트.
 * 매장 시트와 같은 아래 시트(BottomSheet). 실패하면 시트 안에 안내하고 그대로 다시 누를 수 있다. */
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BottomSheet } from '../ui/BottomSheet';
import { Button } from '../ui/Button';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';

interface LogoutSheetProps {
  visible: boolean;
  onClose: () => void;
  /** 로그아웃을 실행한다. 실패하면 throw. */
  onConfirm: () => Promise<void>;
}

export function LogoutSheet({ visible, onClose, onConfirm }: LogoutSheetProps) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  function close() {
    if (busy) return;
    setFailed(false);
    onClose();
  }
  async function confirm() {
    setBusy(true);
    setFailed(false);
    try {
      await onConfirm();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return <BottomSheet visible={visible} onClose={close} title="로그아웃할까요?">
    <Text style={styles.body}>다시 들어오려면 로그인해야 해요.</Text>
    {failed && <Text style={styles.error} accessibilityLiveRegion="polite">로그아웃하지 못했어요. 다시 시도해 주세요.</Text>}
    <View style={styles.actions}>
      <Button testID="logout-confirm" label="로그아웃" onPress={confirm} loading={busy} />
      <Button label="닫기" variant="secondary" onPress={close} disabled={busy} />
    </View>
  </BottomSheet>;
}

const styles = StyleSheet.create({
  body: { fontSize: 15, fontFamily: Fonts.wantedMedium, color: Colors.gray600, marginTop: -8 },
  error: { fontSize: 14, fontFamily: Fonts.wantedMedium, color: Colors.negative, marginTop: 12 },
  actions: { gap: 8, marginTop: 24 },
});
