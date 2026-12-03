/**
 * 내 근무 하루 시트 → 고치기 시트(시안 ATT v1 S50): 같은 아래 시트 안에서 내용만 바뀌고, 고치기에서는 제목 왼쪽 뒤로(‹)로 하루 시트에 돌아온다.
 * 공통 `TitledSheet`(lib/components/ui)와 같은 모양·키보드 처리에 '뒤로'만 더한 사본이다.
 * TODO(공용 변경 필요): TitledSheet가 `onBack`을 받으면 이 파일을 지우고 WorkSheet로 되돌린다.
 */
import { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Spacing } from '../../../../constants/designTokens';
import { AppIcon } from '../../../icons/AppIcon';
import { SheetModal } from '../../ui/SheetModal';

/** 시트 최대 높이(창 높이 대비). TitledSheet와 같다 */
const MAX_SHEET_RATIO = 0.88;
const TOP_GAP = 8;

export interface BackableSheetProps {
  visible: boolean;
  title: string;
  onClose: () => void;
  /** 있으면 제목 왼쪽에 뒤로(‹)를 두고 오른쪽 닫기는 숨긴다 */
  onBack?: () => void;
  children: ReactNode;
}

export function BackableSheet({ visible, title, onClose, onBack, children }: BackableSheetProps) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  return <SheetModal visible={visible} onRequestClose={onBack ?? onClose}>
    <KeyboardAvoidingView testID="titled-sheet-overlay" style={[s.overlay, { paddingTop: insets.top + TOP_GAP }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Pressable style={s.backdrop} accessibilityRole="button" accessibilityLabel={onBack ? '뒤로' : '닫기'} onPress={onBack ?? onClose} />
      <View testID="titled-sheet" style={[s.sheet, { maxHeight: height * MAX_SHEET_RATIO, paddingBottom: Math.max(insets.bottom, 16) }]}>
        <View style={s.handle} />
        <View style={s.header}>
          {onBack && <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="뒤로" style={s.back} hitSlop={8}>
            <AppIcon name="chevron-back" size={24} color={Colors.black} />
          </Pressable>}
          <Text style={s.title} accessibilityRole="header" numberOfLines={2}>{title}</Text>
          {!onBack && <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="닫기" style={s.close} hitSlop={8}>
            <AppIcon name="close" size={24} color={Colors.black} />
          </Pressable>}
        </View>
        <ScrollView testID="titled-sheet-body" style={s.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} bounces={false}>{children}</ScrollView>
      </View>
    </KeyboardAvoidingView>
  </SheetModal>;
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: Colors.overlaySheet, justifyContent: 'flex-end' },
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  sheet: { flexShrink: 1, backgroundColor: Colors.white, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 10, paddingHorizontal: Spacing.screenX },
  body: { flexGrow: 0, flexShrink: 1 },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: Colors.gray200, alignSelf: 'center', marginBottom: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48, marginBottom: 8 },
  title: { flex: 1, fontFamily: Fonts.wantedBold, fontSize: 20, lineHeight: 28, color: Colors.black },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginLeft: -10 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -10 },
});
