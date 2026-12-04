/**
 * 제목 있는 아래 시트(시안 WORK v2·S25 하루 시트 공통): 흰 시트, 왼쪽 큰 제목 + 오른쪽 닫기, 길면 안에서 스크롤.
 * `onBack`을 주면 같은 시트 안 다음 단계로 본다(시안 ATT v1 S50 고치기): 제목 왼쪽에 뒤로(‹)를 두고 닫기는 숨기며,
 * 덮개 누르기·Android 뒤로 단추도 뒤로로 처리한다.
 * `dirty`가 true면 닫기·덮개 누르기·Android 뒤로 단추로 닫을 때 '적은 내용을 버릴까요?'를 먼저 묻는다(UX 검토 2번).
 */
import { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { Spacing } from '../../../constants/designTokens';
import { AppIcon } from '../../icons/AppIcon';
import { SheetModal } from './SheetModal';
import { confirmDiscard } from '../../utils/confirmDiscard';

/** 시트 최대 높이(창 높이 대비). 키보드가 뜨면 이보다 더 줄어든다. */
const MAX_SHEET_RATIO = 0.88;
/** 상태 표시줄 아래 최소 간격 */
const TOP_GAP = 8;

export interface TitledSheetProps {
  visible: boolean;
  title: string;
  onClose: () => void;
  /** 있으면 제목 왼쪽에 뒤로(‹)를 두고 오른쪽 닫기는 숨긴다. 덮개 누르기·Android 뒤로 단추도 이 함수로 간다. */
  onBack?: () => void;
  /** 시트가 완전히 닫힌 뒤(iOS는 모달이 내려간 뒤) 한 번. 닫자마자 다른 시트를 열면 iOS가 새 모달을 띄우지 못하므로 그때 연다. */
  onDismiss?: () => void;
  /**
   * 적던 내용이 있는지. true면 닫기 전에 버릴지 묻고 '버리기'를 고를 때만 onClose를 부른다.
   * 저장 중이거나 저장 뒤 닫을 때는 false로 넘긴다. onBack(같은 시트 안 앞 단계로)에는 묻지 않는다.
   */
  dirty?: boolean;
  /** 본문 아래 고정(스크롤 밖) — 긴 목록에서도 주 버튼이 보이게(S07 재고 확인 시트). */
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * 키보드 회피 뷰가 덮개 전체를 맡고(위쪽은 상태 표시줄만큼 비움) 시트는 남은 공간에 맞춰 줄어든다.
 * 예전에는 시트 높이를 창의 88%로 고정한 채 키보드 높이만큼 밀어 올려, 작은 화면(SE 667pt)에서 제목·닫기가 화면 밖으로 나갔다.
 */
export function TitledSheet({ visible, title, onClose, onBack, onDismiss, dirty = false, footer, children }: TitledSheetProps) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const requestClose = () => { if (dirty) confirmDiscard(onClose); else onClose(); };
  const dismiss = onBack ?? requestClose;
  return <SheetModal visible={visible} onRequestClose={dismiss} onDismiss={onDismiss}>
    <KeyboardAvoidingView testID="titled-sheet-overlay" style={[s.overlay, { paddingTop: insets.top + TOP_GAP }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Pressable style={s.backdrop} accessibilityRole="button" accessibilityLabel={onBack ? '뒤로' : '닫기'} onPress={dismiss} />
      <View testID="titled-sheet" style={[s.sheet, { maxHeight: height * MAX_SHEET_RATIO, paddingBottom: Math.max(insets.bottom, 16) }]}>
        <View style={s.handle} />
        <View style={[s.header, onBack && s.headerWithBack]}>
          {onBack && <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="뒤로" style={s.back} hitSlop={8}>
            <AppIcon name="chevron-back" size={24} color={Colors.black} />
          </Pressable>}
          {title ? <Text style={s.title} accessibilityRole="header" numberOfLines={2}>{title}</Text> : <View style={s.spacer} />}
          {!onBack && <Pressable onPress={requestClose} accessibilityRole="button" accessibilityLabel="닫기" style={s.close} hitSlop={8}>
            <AppIcon name="close" size={24} color={Colors.black} />
          </Pressable>}
        </View>
        <ScrollView testID="titled-sheet-body" style={s.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} bounces={false}>{children}</ScrollView>
        {footer}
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
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, marginBottom: 8 },
  /** 뒤로(‹)와 제목은 붙여 둔다(BackableSheet 사본과 같은 간격) */
  headerWithBack: { gap: 4 },
  spacer: { flex: 1 },
  title: { flex: 1, fontFamily: Fonts.wantedBold, fontSize: 20, lineHeight: 28, color: Colors.black },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginLeft: -10 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -10 },
});
