/* design-system: DESIGN.md · 대표 이미지(2026-12-05) — S33 내 정보 맨 위 큰 동그라미(88pt) + 오른쪽 아래 카메라 표시.
 * 누르면 아래 시트(사진 고르기·사진 찍기·지우기) → 자르기 화면 → 올리기. 결과는 창이 아니라 화면 안 안내(onResult)로 알린다. */
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { useAuth } from '../../contexts/AuthContext';
import { useMyAvatar } from '../../hooks/useAvatars';
import { useScopedWriteGuard } from '../../hooks/useScopedWriteGuard';
import { measureAvatarPhoto, pickAvatarPhoto, prepareAvatarBytes, type AvatarPhotoSource } from '../../media/avatarPhoto';
import type { AvatarCropRect } from '../../media/avatarCrop';
import { getErrorMessage } from '../../utils/error';
import { Avatar } from '../ui/Avatar';
import { TitledSheet } from '../ui/TitledSheet';
import { AvatarCropModal, type AvatarCropPhoto } from './AvatarCropModal';

export const AVATAR_SIZE = 88;
const CHANGE_FAILED = '대표 이미지를 바꾸지 못했어요. 다시 시도해 주세요.';
const REMOVE_FAILED = '대표 이미지를 지우지 못했어요. 다시 시도해 주세요.';
const PREVIEW_BLOCKED = '역할 미리보기 중에는 저장할 수 없어요.';

export type AccountAvatarResult = { kind: 'saved' | 'error'; text: string } | null;

interface AccountAvatarProps {
  name: string;
  /** 결과 안내(null이면 지운다). 작업 중 계정이 바뀌었으면 부르지 않는다. */
  onResult: (result: AccountAvatarResult) => void;
}

export function AccountAvatar({ name, onResult }: AccountAvatarProps) {
  const { user } = useAuth();
  const { source, change, remove, busy } = useMyAvatar();
  const canWrite = useScopedWriteGuard([]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [photo, setPhoto] = useState<AvatarCropPhoto | null>(null);
  const [preparing, setPreparing] = useState(false);
  /** 시트가 다 내려간 뒤 할 일(iOS는 시트가 떠 있으면 사진 고르기·알림 창을 띄우지 못한다). */
  const afterSheet = useRef<(() => void) | null>(null);
  /** '이 사진으로 하기'를 빠르게 두 번 눌러도 한 번만 올린다(다시 그려지기 전의 누름을 막는다). */
  const applying = useRef(false);
  const mounted = useRef(true);
  const userIdRef = useRef(user?.id);
  userIdRef.current = user?.id;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // 계정이 바뀌면 열려 있던 시트·자르기 화면을 닫는다(남의 계정에 올리지 않게).
  useEffect(() => { setSheetOpen(false); setPhoto(null); afterSheet.current = null; }, [user?.id]);

  const working = busy || preparing;
  const isCurrent = (startedFor: string | undefined) => mounted.current && !!startedFor && userIdRef.current === startedFor;
  const report = (startedFor: string | undefined, result: AccountAvatarResult) => { if (isCurrent(startedFor)) onResult(result); };

  function openSheet() {
    if (working) return;
    onResult(null);
    if (!canWrite()) { onResult({ kind: 'error', text: PREVIEW_BLOCKED }); return; }
    setSheetOpen(true);
  }
  function choose(action: () => void) {
    afterSheet.current = action;
    setSheetOpen(false);
  }
  function onSheetDismiss() {
    const action = afterSheet.current;
    afterSheet.current = null;
    action?.();
  }

  async function pick(kind: AvatarPhotoSource) {
    const startedFor = user?.id;
    setPreparing(true);
    try {
      const uri = await pickAvatarPhoto(kind);
      if (!uri || !isCurrent(startedFor)) return;
      const size = await measureAvatarPhoto(uri);
      if (isCurrent(startedFor)) setPhoto({ uri, ...size });
    } catch (error: unknown) {
      report(startedFor, { kind: 'error', text: getErrorMessage(error, CHANGE_FAILED) });
    } finally {
      if (mounted.current) setPreparing(false);
    }
  }

  async function apply(crop: AvatarCropRect) {
    const current = photo;
    if (!current || working || applying.current) return;
    applying.current = true;
    const startedFor = user?.id;
    setPhoto(null); setPreparing(true);
    try {
      if (!canWrite()) { report(startedFor, { kind: 'error', text: PREVIEW_BLOCKED }); return; }
      const bytes = await prepareAvatarBytes(current.uri, crop, { width: current.width, height: current.height });
      if (!isCurrent(startedFor)) return;
      await change(bytes);
      report(startedFor, { kind: 'saved', text: '대표 이미지를 바꿨어요' });
    } catch (error: unknown) {
      report(startedFor, { kind: 'error', text: getErrorMessage(error, CHANGE_FAILED) });
    } finally {
      applying.current = false;
      if (mounted.current) setPreparing(false);
    }
  }

  async function erase() {
    const startedFor = user?.id;
    try {
      if (!canWrite()) { report(startedFor, { kind: 'error', text: PREVIEW_BLOCKED }); return; }
      await remove();
      report(startedFor, { kind: 'saved', text: '대표 이미지를 지웠어요' });
    } catch (error: unknown) {
      report(startedFor, { kind: 'error', text: getErrorMessage(error, REMOVE_FAILED) });
    }
  }
  function confirmErase() {
    Alert.alert('대표 이미지를 지울까요?', undefined, [
      { text: '닫기', style: 'cancel' },
      { text: '지우기', style: 'destructive', onPress: () => { void erase(); } },
    ]);
  }

  return <View style={styles.wrap}>
    <Pressable accessibilityRole="button" accessibilityLabel="대표 이미지 바꾸기" accessibilityState={{ disabled: working, busy: working }}
      disabled={working} onPress={openSheet} style={({ pressed }) => [styles.button, pressed && styles.pressed]} testID="account-avatar">
      <Avatar name={name} source={source} size={AVATAR_SIZE} />
      {working && <View style={styles.progress} accessible={false}><ActivityIndicator color={Colors.white} /></View>}
      <View style={styles.camera} accessible={false}>
        <AppIcon name="camera" size={16} color={Colors.gray700} accessible={false} />
      </View>
    </Pressable>
    <TitledSheet visible={sheetOpen} title="대표 이미지" onClose={() => setSheetOpen(false)} onDismiss={onSheetDismiss}>
      <SheetRow label="사진 고르기" first onPress={() => choose(() => { void pick('library'); })} />
      <SheetRow label="사진 찍기" onPress={() => choose(() => { void pick('camera'); })} />
      {!!source && <SheetRow label="지우기" danger onPress={() => choose(confirmErase)} />}
    </TitledSheet>
    <AvatarCropModal photo={photo} onCancel={() => setPhoto(null)} onConfirm={crop => { void apply(crop); }} />
  </View>;
}

function SheetRow({ label, danger, first, onPress }: { label: string; danger?: boolean; first?: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={({ pressed }) => [styles.row, !first && styles.rowBorder, pressed && styles.pressed]}>
    <Text style={[styles.rowLabel, danger && styles.rowDanger]}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', paddingTop: 8, paddingBottom: 4 },
  button: { width: AVATAR_SIZE, height: AVATAR_SIZE, borderRadius: AVATAR_SIZE / 2 },
  pressed: { opacity: 0.7 },
  progress: {
    position: 'absolute', top: 0, left: 0, width: AVATAR_SIZE, height: AVATAR_SIZE, borderRadius: AVATAR_SIZE / 2,
    backgroundColor: Colors.scrimStrong, alignItems: 'center', justifyContent: 'center',
  },
  camera: {
    position: 'absolute', right: -2, bottom: -2, width: 30, height: 30, borderRadius: 15, backgroundColor: Colors.white,
    borderWidth: 1, borderColor: Colors.homeBorder, alignItems: 'center', justifyContent: 'center',
  },
  row: { minHeight: 56, justifyContent: 'center' },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  rowLabel: { fontFamily: Fonts.wantedMedium, fontSize: 16, color: Colors.black },
  rowDanger: { color: Colors.negative },
});
