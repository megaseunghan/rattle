/* design-system: DESIGN.md — 매장 삭제 확인창(S39 v2): 7일 되살리기·기록 내려받기·이름+'삭제하기'를 똑같이 적어야 삭제. 판단은 화면이 하고 여기는 보여 주기만. */
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { Button } from '../ui';
import { objectParticle } from '../store-setup/format';

export interface StoreDeleteDialogProps {
  visible: boolean;
  storeName: string;
  expectedPhrase: string;
  phrase: string;
  onPhraseChange: (value: string) => void;
  deleting: boolean;
  exporting: boolean;
  /** 문구가 맞고 대상이 지금 매장일 때만 true. */
  canDelete: boolean;
  onExport: () => void;
  onClose: () => void;
  onDelete: () => void;
}

const POINTS = [
  '모든 구성원이 바로 이 매장을 볼 수 없어요.',
  '7일 안에는 매장 선택 화면에서 되살릴 수 있어요.',
  '7일이 지나면 직원·급여·매출 기록이 모두 지워져요.',
  'POS가 연결된 매장은 먼저 연결을 끊어 주세요.',
];

export function StoreDeleteDialog({ visible, storeName, expectedPhrase, phrase, onPhraseChange, deleting, exporting, canDelete, onExport, onClose, onDelete }: StoreDeleteDialogProps) {
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
    <KeyboardAvoidingView style={s.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} />
      <View style={s.dialog} accessibilityViewIsModal onAccessibilityEscape={onClose}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
          <Text accessibilityRole="header" style={s.title}>‘{storeName}’{objectParticle(storeName)} 삭제할까요?</Text>
          <View style={s.points}>{POINTS.map(point => <Text key={point} style={s.point}>· {point}</Text>)}</View>
          <Text style={s.body}>임금대장은 3년 동안 보관해야 해요. 지우기 전에 기록을 내려받아 두세요.</Text>
          <Button label={exporting ? '기록 만드는 중…' : '급여·근무 기록 내려받기'} variant="secondary" onPress={onExport} loading={exporting} disabled={deleting} />
          <Text style={s.body}>아래에 <Text style={s.strong}>{expectedPhrase}</Text>를 똑같이 적어 주세요.</Text>
          <View style={[s.underline, !!phrase && s.underlineOn]}>
            <TextInput accessibilityLabel="삭제 확인 문구" value={phrase} onChangeText={onPhraseChange} editable={!deleting}
              placeholder={expectedPhrase} placeholderTextColor={Colors.gray300} autoCapitalize="none" autoCorrect={false} style={s.input} />
          </View>
          <View style={s.actions}>
            <View style={s.action}><Button label="닫기" variant="secondary" onPress={onClose} disabled={deleting} /></View>
            <View style={s.action}><Button label="삭제하기" variant="danger" onPress={onDelete} loading={deleting} disabled={!canDelete} /></View>
          </View>
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

const s = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20, backgroundColor: Colors.overlay },
  dialog: { width: '100%', maxWidth: 360, maxHeight: '90%', backgroundColor: Colors.white, borderRadius: 20, overflow: 'hidden' },
  content: { padding: 24, gap: 14 },
  title: { fontFamily: Fonts.wantedBold, fontSize: 18, lineHeight: 26, color: Colors.black },
  points: { gap: 4 },
  point: { fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 21, color: Colors.gray600 },
  body: { fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 21, color: Colors.gray600 },
  strong: { fontFamily: Fonts.wantedBold, color: Colors.black },
  underline: { minHeight: 48, borderBottomWidth: 2, borderBottomColor: Colors.gray200, justifyContent: 'center' },
  underlineOn: { borderBottomColor: Colors.primary },
  input: { minHeight: 44, paddingVertical: 8, paddingHorizontal: 0, fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.black },
  actions: { flexDirection: 'row', gap: 8, marginTop: 6 },
  action: { flex: 1 },
});
