/** 제목 있는 아래 시트(시안 WORK v2·S25 하루 시트 공통): 흰 시트, 왼쪽 큰 제목 + 오른쪽 닫기, 길면 안에서 스크롤. */
import { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { Spacing } from '../../../constants/designTokens';
import { AppIcon } from '../../icons/AppIcon';
import { SheetModal } from './SheetModal';

/** onDismiss: 시트가 완전히 닫힌 뒤(iOS는 모달이 내려간 뒤) 한 번. 닫자마자 다른 시트를 열면 iOS가 새 모달을 띄우지 못하므로 그때 연다. */
export function TitledSheet({ visible, title, onClose, onDismiss, children }: { visible: boolean; title: string; onClose: () => void; onDismiss?: () => void; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  return <SheetModal visible={visible} onRequestClose={onClose} onDismiss={onDismiss}>
    <View style={s.overlay}>
      <Pressable style={s.backdrop} accessibilityRole="button" accessibilityLabel="닫기" onPress={onClose} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[s.sheet, { maxHeight: height * 0.88, paddingBottom: Math.max(insets.bottom, 16) }]}>
        <View style={s.handle} />
        <View style={s.header}>
          <Text style={s.title} accessibilityRole="header" numberOfLines={2}>{title}</Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="닫기" style={s.close} hitSlop={8}>
            <AppIcon name="close" size={24} color={Colors.black} />
          </Pressable>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} bounces={false}>{children}</ScrollView>
      </View>
      </KeyboardAvoidingView>
    </View>
  </SheetModal>;
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: Colors.overlaySheet, justifyContent: 'flex-end' },
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  sheet: { backgroundColor: Colors.white, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 10, paddingHorizontal: Spacing.screenX },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: Colors.gray200, alignSelf: 'center', marginBottom: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, marginBottom: 8 },
  title: { flex: 1, fontFamily: Fonts.wantedBold, fontSize: 20, lineHeight: 28, color: Colors.black },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -10 },
});
