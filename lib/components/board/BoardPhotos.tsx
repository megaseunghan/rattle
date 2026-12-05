/* design-system: 확정 시안 board-v2(2026-12-05) — 글 보기의 사진 줄과 크게 보기. */
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import type { BoardPhoto } from '../../types/board';
import { boardPhotoSource } from './boardPhotoSource';

interface Props {
  photos: readonly BoardPhoto[];
  urls: Record<string, string>;
}

/** 사진이 한 장이면 폭을 꽉 채우고, 여러 장이면 옆으로 넘긴다. 누르면 크게 본다. */
export function BoardPhotoStrip({ photos, urls }: Props) {
  const [viewing, setViewing] = useState<number | null>(null);
  if (!photos.length) return null;
  const single = photos.length === 1;
  const items = photos.map((photo, index) => <Pressable key={photo.id} accessibilityRole="imagebutton"
    accessibilityLabel={`사진 ${index + 1}/${photos.length}, 크게 보기`} onPress={() => setViewing(index)} style={[styles.frame, single && styles.single]}>
    {urls[photo.path]
      ? <Image source={boardPhotoSource(photo.path, urls[photo.path])} style={StyleSheet.absoluteFill} contentFit="cover" transition={120} cachePolicy="memory-disk" recyclingKey={photo.path} accessible={false} />
      : <AppIcon name="image-outline" size={24} color={Colors.gray400} accessible={false} />}
  </Pressable>);
  return <>
    {single ? items : <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
      style={styles.strip} contentContainerStyle={styles.stripContent}>{items}</ScrollView>}
    <BoardPhotoViewer photos={photos} urls={urls} index={viewing} onClose={() => setViewing(null)} />
  </>;
}

function BoardPhotoViewer({ photos, urls, index, onClose }: Props & { index: number | null; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [current, setCurrent] = useState(0);
  const visible = index != null;
  return <Modal visible={visible} animationType="fade" presentationStyle="fullScreen" statusBarTranslucent onRequestClose={onClose}
    onShow={() => setCurrent(index ?? 0)}>
    <View style={styles.viewer} accessibilityViewIsModal>
      {visible && <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
        contentOffset={{ x: (index ?? 0) * width, y: 0 }} scrollEventThrottle={64}
        onScroll={event => setCurrent(Math.round(event.nativeEvent.contentOffset.x / Math.max(width, 1)))}>
        {photos.map(photo => <View key={photo.id} style={{ width, height }}>
          {!!urls[photo.path] && <Image source={boardPhotoSource(photo.path, urls[photo.path])} style={StyleSheet.absoluteFill} contentFit="contain" cachePolicy="memory-disk" accessible={false} />}
        </View>)}
      </ScrollView>}
      <View style={[styles.viewerBar, { top: insets.top }]}>
        <Text style={styles.viewerCount} accessibilityLiveRegion="polite">{Math.min(current + 1, photos.length)} / {photos.length}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="닫기" onPress={onClose} style={styles.viewerClose}>
          <AppIcon name="close" size={26} color={Colors.white} accessible={false} />
        </Pressable>
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  strip: { marginHorizontal: -16, flexGrow: 0 },
  stripContent: { paddingHorizontal: 16, gap: 8 },
  frame: { width: 240, height: 180, borderRadius: 16, overflow: 'hidden', backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center' },
  single: { width: '100%', height: 220 },
  viewer: { flex: 1, backgroundColor: Colors.black },
  viewerBar: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 20, paddingRight: 8, minHeight: 48 },
  viewerCount: { fontFamily: Fonts.geistMedium, fontSize: 15, color: Colors.white },
  viewerClose: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
});
