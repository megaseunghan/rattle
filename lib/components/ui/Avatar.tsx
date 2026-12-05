/* design-system: DESIGN.md · 대표 이미지(2026-12-05) — 사진이 있으면 동그라미 사진, 없거나 못 불러오면 이름 첫 글자 동그라미. */
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import type { AvatarSource } from '../../types/avatar';

export interface AvatarProps {
  name: string;
  source?: AvatarSource | null;
  size?: number;
}

/** 이름 첫 글자(이모지·결합 문자도 한 글자로). 비면 '?'. */
export function avatarInitial(name: string): string {
  return Array.from(name.trim())[0] ?? '?';
}

/** 장식이라 읽어 주지 않는다(옆의 이름을 읽는다). */
export function Avatar({ name, source, size = 28 }: AvatarProps) {
  // 못 불러온 주소를 기억한다. 주소가 새로 오면(서명 주소 갱신·새 버전) 다시 그려 본다.
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const circle = { width: size, height: size, borderRadius: size / 2 };
  const showPhoto = !!source && source.uri !== failedUri;
  return <View style={[styles.circle, circle]} accessible={false} importantForAccessibility="no-hide-descendants" testID="avatar">
    {/* 사진을 받는 동안에는 첫 글자가 보이고, 받으면 사진이 덮는다. */}
    <Text style={[styles.initial, { fontSize: Math.round(size * 0.46) }]} accessible={false}>{avatarInitial(name)}</Text>
    {showPhoto && <Image testID="avatar-photo" source={{ uri: source.uri, cacheKey: source.cacheKey }} style={[StyleSheet.absoluteFill, circle]}
      contentFit="cover" cachePolicy="memory-disk" accessible={false} onError={() => setFailedUri(source.uri)} />}
  </View>;
}

const styles = StyleSheet.create({
  circle: { backgroundColor: Colors.tinted, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', flexShrink: 0 },
  initial: { fontFamily: Fonts.wantedBold, color: Colors.action },
});
