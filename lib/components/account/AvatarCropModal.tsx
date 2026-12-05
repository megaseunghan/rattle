/* design-system: DESIGN.md · 대표 이미지 자르기(2026-12-05) — 검은 바탕, 정사각 영역 안 동그라미 안내선, 동그라미 밖은 어둡게.
 * 한 손가락으로 옮기고 두 손가락으로 키운다(1~4배). 사진이 동그라미를 항상 다 덮도록 처음부터 이동을 제한한다. */
import { useEffect } from 'react';
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { Image } from 'expo-image';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { Spacing } from '../../../constants/designTokens';
import { Button } from '../ui/Button';
import {
  avatarBaseScale, avatarMaxTranslate, clampAvatarScale, clampAvatarTranslate, computeAvatarCrop, type AvatarCropRect,
} from '../../media/avatarCrop';

export interface AvatarCropPhoto { uri: string; width: number; height: number }

interface AvatarCropModalProps {
  /** 자를 사진. null이면 닫혀 있다. */
  photo: AvatarCropPhoto | null;
  onCancel: () => void;
  onConfirm: (crop: AvatarCropRect) => void;
}

const TOP_BAR = 56;
/** 아래 안내 한 줄 + 버튼 + 여백. */
const BOTTOM_AREA = 132;
const MIN_VIEWPORT = 200;

export function AvatarCropModal({ photo, onCancel, onConfirm }: AvatarCropModalProps) {
  // Android 뒤로가기는 취소.
  return <Modal visible={!!photo} animationType="slide" presentationStyle="fullScreen" statusBarTranslucent onRequestClose={onCancel}>
    {photo && <CropBody key={photo.uri} photo={photo} onCancel={onCancel} onConfirm={onConfirm} />}
  </Modal>;
}

function CropBody({ photo, onCancel, onConfirm }: { photo: AvatarCropPhoto; onCancel: () => void; onConfirm: (crop: AvatarCropRect) => void }) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // 한 변은 화면 너비. 작은 화면·가로에서는 위아래 버튼이 가려지지 않게 줄인다.
  const viewport = Math.max(MIN_VIEWPORT, Math.min(width, height - insets.top - insets.bottom - TOP_BAR - BOTTOM_AREA));
  const base = avatarBaseScale(photo.width, photo.height, viewport);
  const imageWidth = photo.width, imageHeight = photo.height;

  const scale = useSharedValue(1), startScale = useSharedValue(1);
  const translateX = useSharedValue(0), translateY = useSharedValue(0);
  const startX = useSharedValue(0), startY = useSharedValue(0);
  // 화면 크기가 바뀌면(회전 등) 처음 자리로 돌린다(한계가 달라진다).
  useEffect(() => { scale.value = 1; translateX.value = 0; translateY.value = 0; }, [viewport, scale, translateX, translateY]);

  const pan = Gesture.Pan()
    .onStart(() => { startX.value = translateX.value; startY.value = translateY.value; })
    .onUpdate(event => {
      const max = avatarMaxTranslate(imageWidth, imageHeight, viewport, scale.value);
      translateX.value = clampAvatarTranslate(startX.value + event.translationX, max.x);
      translateY.value = clampAvatarTranslate(startY.value + event.translationY, max.y);
    });
  const pinch = Gesture.Pinch()
    .onStart(() => { startScale.value = scale.value; })
    .onUpdate(event => {
      const next = clampAvatarScale(startScale.value * event.scale);
      const max = avatarMaxTranslate(imageWidth, imageHeight, viewport, next);
      scale.value = next;
      // 줄이면 한계도 줄어들므로 이동 거리를 함께 당긴다(사진 밖이 보이지 않게).
      translateX.value = clampAvatarTranslate(translateX.value, max.x);
      translateY.value = clampAvatarTranslate(translateY.value, max.y);
    });
  const gesture = Gesture.Simultaneous(pan, pinch);
  // 옮긴 뒤 키운다(이동 거리는 배율에 곱해지지 않는다). 계산식(avatarCrop)과 같은 순서다.
  const imageStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }, { translateY: translateY.value }, { scale: scale.value }],
  }));

  function confirm() {
    onConfirm(computeAvatarCrop({
      imageWidth, imageHeight, viewport, scale: scale.value, translateX: translateX.value, translateY: translateY.value,
    }));
  }

  const shownWidth = imageWidth * base, shownHeight = imageHeight * base;
  // 동그라미 밖을 어둡게: 가운데가 뚫린 두꺼운 테두리 동그라미로 정사각 영역의 네 귀퉁이를 덮는다.
  const ring = viewport;
  return <GestureHandlerRootView style={styles.root}>
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, 16), paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View style={styles.bar}>
        <Pressable onPress={onCancel} accessibilityRole="button" accessibilityLabel="취소" hitSlop={8}
          style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}>
          <Text style={styles.cancelText}>취소</Text>
        </Pressable>
        <Text style={styles.title} accessibilityRole="header">사진 맞추기</Text>
        <View style={styles.cancel} />
      </View>
      <View style={styles.stage}>
        <GestureDetector gesture={gesture}>
          <View style={[styles.viewport, { width: viewport, height: viewport }]} accessible accessibilityLabel="사진 맞추기 영역"
            accessibilityHint="한 손가락으로 옮기고 두 손가락으로 키워요">
            <Animated.View style={[{ width: shownWidth, height: shownHeight }, imageStyle]} pointerEvents="none">
              <Image source={{ uri: photo.uri }} style={StyleSheet.absoluteFill} contentFit="fill" accessible={false} />
            </Animated.View>
            <View pointerEvents="none" style={[styles.ring, {
              left: -ring, top: -ring, width: viewport + ring * 2, height: viewport + ring * 2, borderRadius: viewport / 2 + ring, borderWidth: ring,
            }]} />
            <View pointerEvents="none" style={[styles.guide, { left: 0, top: 0, width: viewport, height: viewport, borderRadius: viewport / 2 }]} />
          </View>
        </GestureDetector>
      </View>
      <View style={styles.bottom}>
        <Text style={styles.note}>대표 이미지는 다른 Rattle 사용자에게 보여요.</Text>
        <Button label="이 사진으로 하기" onPress={confirm} />
      </View>
    </View>
  </GestureHandlerRootView>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.gray900 },
  bar: { height: TOP_BAR, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8 },
  cancel: { minWidth: 64, minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 10 },
  cancelText: { fontFamily: Fonts.wantedMedium, fontSize: 16, color: Colors.white },
  pressed: { opacity: 0.6 },
  title: { fontFamily: Fonts.wantedBold, fontSize: 17, color: Colors.white },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  viewport: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  ring: { position: 'absolute', borderColor: Colors.scrimStrong },
  guide: { position: 'absolute', borderWidth: 1, borderColor: Colors.white },
  bottom: { paddingHorizontal: Spacing.screenX, paddingTop: 12, gap: 14 },
  note: { fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 20, color: Colors.gray300, textAlign: 'center' },
});
