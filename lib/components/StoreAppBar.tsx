/* design-system: DESIGN.md 「탭 구조·주요 화면 시안 확정 · 2026-11-30」 — 상단 바.
 * 바탕과 같은 회색의 평평한 56pt 줄(2026-11-28). ≡ 서랍 버튼은 없다.
 * 홈은 오름이(basic 28pt, 2026-12-05) + 매장 이름, 다른 화면은 경로식 '매장 이름 › 화면 이름', 더보기는 '매장 이름 ⌄'(눌러 매장 바꾸기). */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { AppIcon } from '../icons/AppIcon';
import { Oreumi } from './brand/Oreumi';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';

interface StoreAppBarProps {
  /** 매장 이름(전체 매장 대시보드면 '전체 매장'). */
  name: string;
  /** 화면 이름. 있으면 '매장 이름 › 화면 이름'으로 보인다. */
  title?: string;
  unreadCount?: number;
  /** 없으면 알림 버튼 자리를 비워 둔다(입력 화면처럼 다른 데로 나가지 않게 할 때). */
  onNotifications?: () => void;
  /** 바로가기·상세 화면: 왼쪽 ‹ 뒤로. */
  onBack?: () => void;
  /** 더보기 탭: 매장 이름을 눌러 매장을 바꾼다. */
  onStorePress?: () => void;
  /** 알림 왼쪽 작은 +(S07 재고·레시피 추가 입구). label은 화면 읽기용. */
  action?: { label: string; onPress: () => void };
}

/** 홈 상단 바 로고 자리의 오름이 크기(pt). 64pt 미만이라 작은 크기용 얼굴이 쓰인다. */
const LOGO_SIZE = 28;

type Focus = 'back' | 'store' | 'action' | 'notifications' | null;

/** The tab shell owns this toolbar: it stays in place while only page contents move. */
export function StoreAppBar({ name, title, unreadCount = 0, onNotifications, onBack, onStorePress, action }: StoreAppBarProps) {
  const [focused, setFocused] = useState<Focus>(null);
  const focusProps = (key: Exclude<Focus, null>) => ({ onFocus: () => setFocused(key), onBlur: () => setFocused(null) });
  return <View style={styles.bar}>
    {onBack ? <Pressable onPress={onBack} {...focusProps('back')} accessibilityRole="button" accessibilityLabel="뒤로가기"
      style={({ pressed }) => [styles.button, pressed && styles.pressed, focused === 'back' && styles.focused]}>
      <AppIcon name="chevron-back" size={24} color={Colors.gray700} accessible={false} />
    </Pressable> : <View style={styles.spacer} />}
    {action && <View style={styles.spacer} />}
    {onStorePress ? <Pressable onPress={onStorePress} {...focusProps('store')} accessibilityRole="button" accessibilityLabel={`${name}, 매장 바꾸기`}
      style={({ pressed }) => [styles.center, styles.storeButton, pressed && styles.pressed, focused === 'store' && styles.focused]}>
      <Text style={styles.name} numberOfLines={1} ellipsizeMode="tail" accessible={false}>{name}</Text>
      <AppIcon name="chevron-down" size={18} color={Colors.gray600} accessible={false} />
    </Pressable> : title ? <View style={styles.center} accessible accessibilityRole="header" accessibilityLabel={`${name}, ${title}`}>
      <Text style={styles.trail} numberOfLines={1} ellipsizeMode="tail" accessible={false}>{name}</Text>
      <AppIcon name="chevron-forward" size={14} color={Colors.gray400} accessible={false} />
      <Text style={styles.name} numberOfLines={1} accessible={false}>{title}</Text>
    </View> : <View style={styles.center} accessible accessibilityLabel={`Rattle, ${name}`}>
      <View style={styles.logo}><Oreumi expression="basic" size={LOGO_SIZE} decorative /></View>
      <Text style={styles.name} numberOfLines={1} ellipsizeMode="tail" accessible={false}>{name}</Text>
    </View>}
    {action && <Pressable onPress={action.onPress} {...focusProps('action')} accessibilityRole="button" accessibilityLabel={action.label}
      style={({ pressed }) => [styles.button, pressed && styles.pressed, focused === 'action' && styles.focused]}>
      <AppIcon name="add" size={26} color={Colors.gray700} accessible={false} />
    </Pressable>}
    {onNotifications ? <Pressable onPress={onNotifications} {...focusProps('notifications')}
      style={({ pressed }) => [styles.button, pressed && styles.pressed, focused === 'notifications' && styles.focused]}
      accessibilityLabel={unreadCount > 0 ? `알림, 읽지 않은 알림 ${unreadCount}개` : '알림'} accessibilityRole="button">
      <AppIcon name="notifications-outline" size={24} color={Colors.gray700} accessible={false} />
      {unreadCount > 0 && <View style={styles.dot} accessible={false} />}
    </Pressable> : <View style={styles.spacer} />}
  </View>;
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8, height: 56, backgroundColor: Colors.homeCanvas },
  center: { flex: 1, minWidth: 0, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 6 },
  storeButton: { flex: 0, flexShrink: 1, alignSelf: 'center', minHeight: 44, paddingHorizontal: 10, borderRadius: 14, borderWidth: 2, borderColor: 'transparent' },
  spacer: { width: 44, height: 44, flexShrink: 0 },
  button: { width: 44, height: 44, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: 14, borderWidth: 2, borderColor: 'transparent' },
  pressed: { backgroundColor: Colors.tinted },
  focused: { borderColor: Colors.action },
  logo: { width: LOGO_SIZE, height: LOGO_SIZE, flexShrink: 0 },
  trail: { flexShrink: 1, minWidth: 0, fontSize: 16, fontFamily: Fonts.wantedMedium, color: Colors.gray600 },
  name: { flexShrink: 1, minWidth: 0, fontSize: 16, fontFamily: Fonts.wantedBold, color: Colors.black },
  dot: { position: 'absolute', top: 7, right: 7, width: 8, height: 8, borderRadius: 4, backgroundColor: Colors.negative, borderWidth: 1.5, borderColor: Colors.white },
});
