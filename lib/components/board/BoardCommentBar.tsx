/* design-system: 확정 시안 board-v2 댓글(C-02 · 2026-12-05) — 맨 아래 댓글 입력칸. 답글·고치기 중이면 입력칸 위에 한 줄로 알린다. */
import { forwardRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type NativeSyntheticEvent, type TextInputSelectionChangeEventData } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { BOARD_COMMENT_MAX } from '../../types/board';

export type BoardCommentMode = { type: 'reply'; name: string } | { type: 'edit' } | null;

interface Props {
  value: string;
  onChangeText: (text: string) => void;
  mode: BoardCommentMode;
  onCancelMode: () => void;
  sending: boolean;
  onSend: () => void;
  bottomInset: number;
  /** 사람을 고른 직후 한 번만 커서를 옮긴다(계속 강제하면 iOS 한글 조합이 깨진다). */
  selection?: { start: number; end: number };
  onSelectionChange?: (event: NativeSyntheticEvent<TextInputSelectionChangeEventData>) => void;
  /** 입력칸 바로 위에 붙는 '부를 사람' 목록. 입력칸 안에는 색을 넣지 않는다. */
  picker?: ReactNode;
}

export const BoardCommentBar = forwardRef<TextInput, Props>(function BoardCommentBar(
  { value, onChangeText, mode, onCancelMode, sending, onSend, bottomInset, selection, onSelectionChange, picker }, ref,
) {
  const canSend = value.trim().length > 0 && !sending;
  return <>{picker}<View style={[styles.bar, { paddingBottom: Math.max(bottomInset, 8) }]}>
    {mode && <View style={styles.mode}>
      <Text style={styles.modeText} numberOfLines={1} accessibilityLiveRegion="polite">
        {mode.type === 'reply' ? <><Text style={styles.modeName}>{mode.name}</Text>님에게 답글 다는 중</> : '댓글 고치는 중'}
      </Text>
      <Pressable accessibilityRole="button" accessibilityLabel={mode.type === 'reply' ? '답글 그만두기' : '고치기 그만두기'} onPress={onCancelMode}
        style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}>
        <AppIcon name="close" size={16} color={Colors.gray500} accessible={false} />
      </Pressable>
    </View>}
    <View style={styles.row}>
      <TextInput ref={ref} style={styles.input} value={value} onChangeText={onChangeText} selection={selection} onSelectionChange={onSelectionChange}
        multiline maxLength={BOARD_COMMENT_MAX}
        placeholder="댓글을 적어 주세요" placeholderTextColor={Colors.gray400} accessibilityLabel="댓글" editable={!sending} />
      <Pressable accessibilityRole="button" accessibilityLabel={mode?.type === 'edit' ? '댓글 고치기' : '댓글 올리기'} disabled={!canSend}
        accessibilityState={{ disabled: !canSend, busy: sending }} onPress={onSend} style={({ pressed }) => [styles.send, pressed && styles.pressed]}>
        <Text style={[styles.sendText, !canSend && styles.sendDisabled]}>{mode?.type === 'edit' ? '고치기' : '올리기'}</Text>
      </Pressable>
    </View>
  </View></>;
});

const styles = StyleSheet.create({
  bar: { backgroundColor: Colors.white, borderTopWidth: 1, borderTopColor: Colors.homeBorder, paddingTop: 8, paddingLeft: 16, paddingRight: 8 },
  mode: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 4 },
  modeText: { flex: 1, minWidth: 0, fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  modeName: { fontFamily: Fonts.wantedSemiBold, color: Colors.gray700 },
  cancel: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 4 },
  input: {
    flex: 1, minHeight: 44, maxHeight: 120, borderRadius: 22, backgroundColor: Colors.gray100, paddingHorizontal: 16, paddingTop: 11, paddingBottom: 11,
    fontFamily: Fonts.wantedRegular, fontSize: 15, lineHeight: 22, color: Colors.black,
  },
  send: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center', flexShrink: 0 },
  sendText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.action },
  sendDisabled: { color: Colors.gray300 },
  pressed: { opacity: 0.6 },
});
