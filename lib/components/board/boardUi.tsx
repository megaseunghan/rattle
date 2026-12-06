/* design-system: DESIGN.md(회색 바탕·흰 카드) · 확정 시안 board-v2(2026-12-05) — 게시판 화면 공통 조각. */
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { SheetModal } from '../ui/SheetModal';
import { Avatar } from '../ui/Avatar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BOARD_KIND_LABELS, type BoardKind } from '../../types/board';
import type { AvatarSource } from '../../types/avatar';

const DAY_MS = 24 * 60 * 60 * 1000;

/** 목록용 짧은 시각: 방금 · n분 전 · n시간 전 · 어제 · 12월 3일. */
export function formatBoardTime(iso: string, now: number = Date.now()): string {
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return '';
  const diff = Math.max(0, now - time);
  if (diff < 60_000) return '방금';
  if (diff < 60 * 60_000) return `${Math.floor(diff / 60_000)}분 전`;
  if (diff < DAY_MS) return `${Math.floor(diff / (60 * 60_000))}시간 전`;
  if (diff < 2 * DAY_MS) return '어제';
  const date = new Date(time);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return `${sameYear ? '' : `${date.getFullYear()}년 `}${date.getMonth() + 1}월 ${date.getDate()}일`;
}

/** 글 보기용 시각: 12월 5일 오후 3:10. */
export function formatBoardDateTime(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${date.getMonth() + 1}월 ${date.getDate()}일 ${hours < 12 ? '오전' : '오후'} ${hours % 12 === 0 ? 12 : hours % 12}:${minutes}`;
}

/** 운영자가 게시판 쓰기를 막았을 때 안내 문구. until이 없으면 풀 때까지다. until 시각부터 풀리므로 그 직전 날짜를 보인다(자정이면 전날). */
export function boardWriteBlockMessage(until: string | null): string {
  const date = until ? new Date(new Date(until).getTime() - 1) : null;
  if (!date || !Number.isFinite(date.getTime())) return '글과 댓글을 쓸 수 없어요.';
  return `${date.getMonth() + 1}월 ${date.getDate()}일까지 글과 댓글을 쓸 수 없어요.`;
}

export type BoardChipTone = 'gray' | 'notice' | 'must' | 'line' | 'hidden';

export function BoardChip({ label, tone = 'gray' }: { label: string; tone?: BoardChipTone }) {
  return <View style={[styles.chip, chipTones[tone]]}>
    <Text style={[styles.chipText, chipTextTones[tone]]} numberOfLines={1}>{label}</Text>
  </View>;
}

/** 글 종류 칩. 공지만 파란 바탕이다. */
export function BoardKindChip({ kind }: { kind: BoardKind }) {
  return <BoardChip label={BOARD_KIND_LABELS[kind]} tone={kind === 'notice' ? 'notice' : 'gray'} />;
}

/** 글쓴이 동그라미: 대표 이미지가 있으면 사진, 없으면 이름 첫 글자. */
export function BoardAvatar({ name, size = 28, source }: { name: string; size?: number; source?: AvatarSource | null }) {
  return <Avatar name={name} size={size} source={source} />;
}

interface BoardAppBarProps {
  /** 매장 이름(있으면 '매장 › 화면'으로 보인다). */
  trail?: string;
  title: string;
  onBack: () => void;
  /** 오른쪽 글자 버튼(예: 글쓰기). */
  action?: { label: string; onPress: () => void; disabled?: boolean };
  /** 오른쪽 ⋯ 버튼. */
  onMenu?: () => void;
}

export function BoardAppBar({ trail, title, onBack, action, onMenu }: BoardAppBarProps) {
  return <View style={styles.bar}>
    <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="뒤로가기" style={({ pressed }) => [styles.iconButton, pressed && styles.iconPressed]}>
      <AppIcon name="chevron-back" size={24} color={Colors.gray700} accessible={false} />
    </Pressable>
    <View style={styles.barTitle} accessible accessibilityRole="header" accessibilityLabel={trail ? `${trail}, ${title}` : title}>
      {!!trail && <Text style={styles.barTrail} numberOfLines={1} accessible={false}>{trail}</Text>}
      {!!trail && <AppIcon name="chevron-forward" size={14} color={Colors.gray400} accessible={false} />}
      <Text style={styles.barName} numberOfLines={1} accessible={false}>{title}</Text>
    </View>
    {action && <Pressable onPress={action.onPress} disabled={action.disabled} accessibilityRole="button" accessibilityLabel={action.label}
      accessibilityState={{ disabled: !!action.disabled }} style={({ pressed }) => [styles.textAction, pressed && styles.textActionPressed]}>
      <Text style={[styles.textActionLabel, action.disabled && styles.textActionDisabled]}>{action.label}</Text>
    </Pressable>}
    {onMenu && <Pressable onPress={onMenu} accessibilityRole="button" accessibilityLabel="더 보기" style={({ pressed }) => [styles.iconButton, pressed && styles.iconPressed]}>
      <AppIcon name="ellipsis-horizontal" size={22} color={Colors.gray700} accessible={false} />
    </Pressable>}
    {!action && !onMenu && <View style={styles.iconButton} />}
  </View>;
}

export interface BoardMenuItem { key: string; label: string; danger?: boolean; onPress: () => void }

/** ⋯ 메뉴 시트. 고른 뒤에는 시트가 닫히고 나서 동작한다(iOS는 시트 위에 알림 창을 못 띄운다). */
export function BoardMenuSheet({ visible, items, onClose }: { visible: boolean; items: readonly BoardMenuItem[]; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return <SheetModal visible={visible} onRequestClose={onClose}>
    <View style={styles.overlay}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="닫기" />
      <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
        <View style={styles.grab} />
        {items.map((item, index) => <Pressable key={item.key} accessibilityRole="button" accessibilityLabel={item.label} onPress={item.onPress}
          style={({ pressed }) => [styles.menuRow, index > 0 && styles.menuBorder, pressed && styles.rowPressed]}>
          <Text style={[styles.menuLabel, item.danger && styles.menuDanger]}>{item.label}</Text>
        </Pressable>)}
      </View>
    </View>
  </SheetModal>;
}

/** 흰 카드. */
export function BoardCard({ children, style }: { children: ReactNode; style?: object }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

const chipTones = StyleSheet.create({
  gray: { backgroundColor: Colors.gray100 },
  notice: { backgroundColor: Colors.bg },
  must: { backgroundColor: Colors.action },
  line: { backgroundColor: 'transparent', borderWidth: 1, borderColor: Colors.gray300, paddingVertical: 2, paddingHorizontal: 7 },
  hidden: { backgroundColor: Colors.gray200 },
});
const chipTextTones = StyleSheet.create({
  gray: { color: Colors.gray600 },
  notice: { color: Colors.action },
  must: { color: Colors.white },
  line: { color: Colors.gray600 },
  hidden: { color: Colors.gray600 },
});

const styles = StyleSheet.create({
  chip: { borderRadius: 8, paddingVertical: 3, paddingHorizontal: 8, flexShrink: 0 },
  chipText: { fontFamily: Fonts.wantedSemiBold, fontSize: 12, lineHeight: 16 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 56, paddingHorizontal: 8, backgroundColor: Colors.homeCanvas },
  iconButton: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  iconPressed: { backgroundColor: Colors.tinted },
  barTitle: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4 },
  barTrail: { flexShrink: 1, minWidth: 0, fontFamily: Fonts.wantedMedium, fontSize: 17, color: Colors.gray500 },
  barName: { flexShrink: 0, fontFamily: Fonts.wantedBold, fontSize: 17, color: Colors.black },
  textAction: { minHeight: 44, paddingHorizontal: 12, borderRadius: 10, justifyContent: 'center', flexShrink: 0 },
  textActionPressed: { backgroundColor: Colors.tinted },
  textActionLabel: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.action },
  textActionDisabled: { color: Colors.gray300 },
  overlay: { flex: 1, backgroundColor: Colors.overlaySheet, justifyContent: 'flex-end' },
  sheet: { backgroundColor: Colors.white, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 12, paddingHorizontal: 20 },
  grab: { width: 36, height: 4, borderRadius: 2, backgroundColor: Colors.gray200, alignSelf: 'center', marginBottom: 10 },
  menuRow: { minHeight: 56, justifyContent: 'center' },
  menuBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  menuLabel: { fontFamily: Fonts.wantedMedium, fontSize: 16, color: Colors.black },
  menuDanger: { color: Colors.negative },
  rowPressed: { opacity: 0.6 },
  card: { backgroundColor: Colors.white, borderRadius: 20, overflow: 'hidden' },
});
