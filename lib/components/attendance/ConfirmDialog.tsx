/** 출퇴근 화면의 가운데 확인 창(시안 ATT v1): 제목·설명 + [닫기 | 주 행동]. 정정 요청 취소·매장폰 해제에 쓴다. */
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { Type } from '../../../constants/designTokens';

export interface ConfirmDialogProps {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDialog({ visible, title, message, confirmLabel, onConfirm, onClose }: ConfirmDialogProps) {
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
    <View style={s.shade}>
      <View style={s.card} accessibilityViewIsModal>
        <Text style={s.title} accessibilityRole="header">{title}</Text>
        <Text style={s.message}>{message}</Text>
        <View style={s.row}>
          <Pressable accessibilityRole="button" style={[s.button, s.gray]} onPress={onClose}><Text style={[s.label, s.grayLabel]}>닫기</Text></Pressable>
          <Pressable accessibilityRole="button" style={[s.button, s.primary]} onPress={onConfirm}><Text style={s.label}>{confirmLabel}</Text></Pressable>
        </View>
      </View>
    </View>
  </Modal>;
}

const s = StyleSheet.create({
  shade: { flex: 1, backgroundColor: Colors.overlaySheet, alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 327, backgroundColor: Colors.white, borderRadius: 22, paddingTop: 24, paddingHorizontal: 20, paddingBottom: 16 },
  title: { fontFamily: Fonts.wantedBold, fontSize: 18, lineHeight: 25, color: Colors.black },
  message: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 22, color: Colors.gray600, marginTop: 6 },
  row: { flexDirection: 'row', gap: 8, marginTop: 20 },
  button: { flex: 1, minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  gray: { backgroundColor: Colors.gray100 },
  primary: { backgroundColor: Colors.action },
  label: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.white },
  grayLabel: { color: Colors.gray700 },
});
