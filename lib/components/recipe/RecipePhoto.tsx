/* design-system: S07 v2 확정(2026-11-30) — 레시피 사진 자리: 사진, 없으면 회색 '사진 없어요', 못 불러오면 회색 안내(빈 사진을 정상으로 꾸미지 않음). */
import { useState } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Image } from 'expo-image';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';

export interface RecipePhotoProps {
  path: string | null | undefined;
  url: string | undefined;
  /** 서명 주소 받기가 실패했는지 */
  failed: boolean;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
}

export function RecipePhoto({ path, url, failed, style, compact = false }: RecipePhotoProps) {
  const [broken, setBroken] = useState<string | null>(null);
  const iconSize = compact ? 18 : 24;
  if (path && url && broken !== url) {
    return <View style={[s.frame, style]} accessible={false}>
      <Image source={{ uri: url }} style={StyleSheet.absoluteFill} contentFit="cover" transition={120}
        cachePolicy="memory-disk" recyclingKey={path} onError={() => setBroken(url)} accessible={false} />
    </View>;
  }
  const missing = !path;
  const waiting = !!path && !url && !failed;
  return <View style={[s.frame, s.empty, style]} accessible={false}>
    {!waiting && <>
      <AppIcon name={missing ? 'camera-outline' : 'image-outline'} size={iconSize} color={Colors.gray400} accessible={false} />
      <Text style={[s.emptyText, compact && s.emptyTextCompact]}>{missing ? '사진 없어요' : '사진을 못 불러왔어요'}</Text>
    </>}
  </View>;
}

const s = StyleSheet.create({
  frame: { width: '100%', aspectRatio: 4 / 3, borderRadius: 16, overflow: 'hidden', backgroundColor: Colors.gray100 },
  empty: { alignItems: 'center', justifyContent: 'center', gap: 6 },
  emptyText: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray500 },
  emptyTextCompact: { fontSize: 13 },
});
