/** 회색 안내 한 줄(노랑 없음): 정보 아이콘 + 글 + 오른쪽 파란 행동 글자. 예: 'POS에서 받아 와요 · 오후 3:12 · 새로 받기'. */
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';

export interface LedgerNoteProps {
  text: string;
  actionLabel?: string;
  onAction?: () => void;
  busy?: boolean;
}

export function LedgerNote({ text, actionLabel, onAction, busy = false }: LedgerNoteProps) {
  return <View style={s.note} accessibilityLiveRegion="polite">
    <AppIcon name="information-circle-outline" size={18} color={Colors.gray500} />
    <Text style={s.text}>{text}</Text>
    {actionLabel && onAction && <Pressable onPress={onAction} disabled={busy} accessibilityRole="button"
      accessibilityState={{ disabled: busy, busy }} style={s.action}>
      {busy ? <ActivityIndicator size="small" color={Colors.action} /> : <Text style={s.actionText}>{actionLabel}</Text>}
    </Pressable>}
  </View>;
}

const s = StyleSheet.create({
  note: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: Colors.gray100, borderRadius: 14, paddingLeft: 12, paddingRight: 6, paddingVertical: 4, minHeight: 52 },
  text: { flex: 1, minWidth: 0, paddingVertical: 6, fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 20, color: Colors.gray600 },
  action: { minHeight: 44, minWidth: 44, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  actionText: { fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.action },
});
