/* design-system: DESIGN.md 「회색 바탕·글래스 없음 적용」 — 매장 목록 화면(app/(auth)/select-store.tsx) 조각.
 * 확정 시안 2026-12-04(노션 '홈·마이페이지·더보기' 「더보기 정리 + 매장 목록 화면」): 흰 카드 한 장에 매장 줄(머리글자·이름·내 역할),
 * 지금 매장은 맨 위 '지금 매장' + ✓, 추가·참여는 한 카드에 두 줄, 맨 아래 작은 회색 글자 로그아웃·회원 탈퇴. */
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { AppIcon } from '../../icons/AppIcon';
import { Colors, glassTintForStore } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { Button } from '../ui';
import { ROLE_LABELS } from '../more/moreMenu';
import type { StoreRole } from '../../../types';

type IconName = keyof typeof AppIcon.glyphMap;

export interface StoreListItem { id: string; name: string; role: StoreRole | null; current: boolean }

/** 지금 매장을 맨 위로 올리고 나머지는 받은 순서를 지킨다. */
export function orderStoresForList<T extends { id: string }>(stores: readonly T[], currentId: string | null | undefined): T[] {
  const current = stores.filter(item => item.id === currentId);
  return [...current, ...stores.filter(item => item.id !== currentId)];
}

export function SectionCaption({ children }: { children: string }) {
  return <Text style={styles.caption} accessibilityRole="header">{children}</Text>;
}

export function StoreRows({ items, onSelect }: { items: StoreListItem[]; onSelect: (id: string) => void }) {
  return <View style={styles.card}>
    {items.map((item, index) => {
      const role = item.role ? ROLE_LABELS[item.role] ?? '' : '';
      const label = [item.name, role, item.current ? '지금 매장' : ''].filter(Boolean).join(', ');
      return <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: item.current }}
        onPress={() => onSelect(item.id)} testID={`store-row-${item.id}`}
        style={({ pressed }) => [styles.storeRow, index > 0 && styles.rowBorder, pressed && styles.pressed]}>
        <View style={[styles.initial, { backgroundColor: glassTintForStore(item.id) }]}>
          <Text style={styles.initialText}>{item.name.slice(0, 1)}</Text>
        </View>
        <View style={styles.textWrap}>
          <Text style={styles.storeName} numberOfLines={1}>{item.name}</Text>
          {!!role && <Text style={styles.sub}>{role}</Text>}
        </View>
        {item.current
          ? <><Text style={styles.currentChip}>지금 매장</Text><AppIcon name="checkmark-circle" size={22} color={Colors.primary} /></>
          : <AppIcon name="chevron-forward" size={16} color={Colors.gray400} />}
      </Pressable>;
    })}
  </View>;
}

interface ActionRowSpec { key: string; title: string; description: string; icon: IconName; primary?: boolean; onPress: () => void }

/** 새 매장 추가·기존 매장 참여. large는 매장이 하나도 없을 때(첫 화면) 쓰는 큰 모양이다. */
export function StoreActionRows({ rows, large = false }: { rows: ActionRowSpec[]; large?: boolean }) {
  return <View style={styles.card}>
    {rows.map((row, index) => <Pressable key={row.key} accessibilityRole="button" accessibilityLabel={row.title} accessibilityHint={row.description}
      onPress={row.onPress} style={({ pressed }) => [styles.actionRow, large && styles.actionRowLarge, index > 0 && styles.rowBorder,
        large && row.primary && styles.actionPrimary, index === 0 && styles.firstRow, index === rows.length - 1 && styles.lastRow, pressed && styles.pressed]}>
      <View style={[styles.actionIcon, row.primary && styles.actionIconPrimary]}>
        <AppIcon name={row.icon} size={20} color={row.primary ? Colors.primary : Colors.gray600} />
      </View>
      <View style={styles.textWrap}>
        <Text style={[styles.actionTitle, large && styles.actionTitleLarge]}>{row.title}</Text>
        <Text style={styles.sub}>{row.description}</Text>
      </View>
      <AppIcon name="chevron-forward" size={16} color={Colors.gray400} />
    </Pressable>)}
  </View>;
}

export function DeletedStoreRows({ stores, deadline, restoringId, canRestore, onRestore }: {
  stores: { id: string; name: string; purgeAfter: string }[];
  deadline: (value: string) => string;
  restoringId: string | null;
  canRestore: boolean;
  onRestore: (id: string) => void;
}) {
  return <View style={styles.card}>
    {stores.map((item, index) => <View key={item.id} style={[styles.deletedRow, index > 0 && styles.rowBorder]}>
      <View style={styles.textWrap}>
        <Text style={styles.storeName} numberOfLines={1}>{item.name}</Text>
        <Text style={styles.sub}>{deadline(item.purgeAfter)}까지 복구할 수 있어요</Text>
      </View>
      <View style={styles.restoreAction}>
        <Button label="복구" variant="secondary" onPress={() => onRestore(item.id)} loading={restoringId === item.id} disabled={!!restoringId || !canRestore} />
      </View>
    </View>)}
  </View>;
}

/** 맨 아래 작은 회색 글자(더보기 맨 아래와 같은 모양). */
export function FooterLinks({ links }: { links: { label: string; onPress: () => void }[] }) {
  const items: ReactNode[] = [];
  links.forEach((link, index) => {
    if (index > 0) items.push(<Text key={`dot-${index}`} style={styles.dot} accessible={false}>·</Text>);
    items.push(<Pressable key={link.label} accessibilityRole="button" onPress={link.onPress} style={styles.link}>
      <Text style={styles.linkText}>{link.label}</Text>
    </Pressable>);
  });
  return <View style={styles.links}>{items}</View>;
}

const styles = StyleSheet.create({
  caption: { fontSize: 13, fontFamily: Fonts.wantedSemiBold, color: Colors.gray500, paddingHorizontal: 4, marginBottom: -4 },
  card: { backgroundColor: Colors.white, borderRadius: 20, overflow: 'hidden' },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  pressed: { backgroundColor: Colors.gray50 },
  storeRow: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  initial: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  initialText: { fontSize: 16, fontFamily: Fonts.wantedBold, color: Colors.gray700 },
  textWrap: { flex: 1, minWidth: 0, gap: 3 },
  storeName: { fontSize: 16, fontFamily: Fonts.wantedSemiBold, color: Colors.black },
  sub: { fontSize: 13, fontFamily: Fonts.wantedRegular, color: Colors.gray500, lineHeight: 18 },
  currentChip: { fontSize: 12, fontFamily: Fonts.wantedSemiBold, color: Colors.action, backgroundColor: Colors.tinted, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  actionRow: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  actionRowLarge: { minHeight: 84 },
  actionPrimary: { backgroundColor: Colors.tinted },
  firstRow: { borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  lastRow: { borderBottomLeftRadius: 20, borderBottomRightRadius: 20 },
  actionIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.gray100 },
  actionIconPrimary: { backgroundColor: Colors.white },
  actionTitle: { fontSize: 15, fontFamily: Fonts.wantedSemiBold, color: Colors.black },
  actionTitleLarge: { fontSize: 16 },
  deletedRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  restoreAction: { width: 88, flexShrink: 0 },
  links: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', paddingTop: 4 },
  link: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 },
  linkText: { fontSize: 12, fontFamily: Fonts.wantedMedium, color: Colors.gray500 },
  dot: { fontSize: 12, color: Colors.gray400 },
});
