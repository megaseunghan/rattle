/**
 * 내 근무 맨 아래 '내 기록' 바로가기. 예전 내 근무 메뉴의 본인 입구(근무 요일 변경 요청·급여 명세서·정정 요청 내역)를 남긴다.
 * 본인 직원 기록이 있는 사람(직원·파트타이머·점장, 직원 기록이 있는 사장)에게만 보인다.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { CardStyle, Type } from '../../../constants/designTokens';
import { AppIcon } from '../../icons/AppIcon';

const LINKS: { label: string; href: Href }[] = [
  { label: '근무 요일 바꾸기 요청', href: '/mypage/schedule' },
  { label: '급여 명세서', href: '/mypage/payslip' },
  { label: '출퇴근 정정 요청 내역', href: '/attendance/corrections' },
];

export function MyLinks() {
  return <View style={s.card} testID="my-work-links">
    <Text style={s.title} accessibilityRole="header">내 기록</Text>
    {LINKS.map((link, index) => <Pressable key={link.label} accessibilityRole="button" onPress={() => router.push(link.href)}
      style={({ pressed }) => [s.row, index > 0 && s.border, pressed && s.pressed]}>
      <Text style={s.label}>{link.label}</Text>
      <AppIcon name="chevron-forward" size={18} color={Colors.gray400} />
    </Pressable>)}
  </View>;
}

const s = StyleSheet.create({
  card: { ...CardStyle, paddingHorizontal: 18, paddingTop: 14, paddingBottom: 4 },
  title: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.gray500, marginBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 52 },
  border: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  pressed: { opacity: 0.6 },
  label: { fontFamily: Fonts.wantedMedium, fontSize: Type.md, color: Colors.black },
});
