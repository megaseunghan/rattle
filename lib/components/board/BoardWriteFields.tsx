/* design-system: 확정 시안 board-v2 글쓰기(C-07·C-08 · 2026-12-05) — 글 종류 칩, 사진 칸, 공지·건의 옵션. */
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import {
  BOARD_AUDIENCE_LABELS, BOARD_KIND_LABELS, BOARD_PHOTO_MAX, type BoardAudience, type BoardKind,
} from '../../types/board';
import { BoardCard } from './boardUi';

/** 글 종류 칩(고른 칩은 연파랑 + 파란 테두리). */
export function BoardKindPicker({ kinds, value, onChange }: { kinds: readonly BoardKind[]; value: BoardKind; onChange: (kind: BoardKind) => void }) {
  return <View style={styles.kinds} accessibilityRole="radiogroup" accessibilityLabel="글 종류">
    {kinds.map(kind => {
      const selected = kind === value;
      return <Pressable key={kind} accessibilityRole="radio" accessibilityLabel={BOARD_KIND_LABELS[kind]} accessibilityState={{ selected }}
        onPress={() => onChange(kind)} style={({ pressed }) => [styles.kind, selected && styles.kindSelected, pressed && styles.pressed]}>
        <Text style={[styles.kindText, selected && styles.kindTextSelected]}>{BOARD_KIND_LABELS[kind]}</Text>
      </Pressable>;
    })}
  </View>;
}

interface PhotoCardProps {
  uris: readonly string[];
  busy: boolean;
  onPick: (source: 'library' | 'camera') => void;
  onRemove: (uri: string) => void;
  /** 최대 장수. 기본은 게시판 10장(FAQ는 5장). */
  max?: number;
}

export function BoardPhotoCard({ uris, busy, onPick, onRemove, max = BOARD_PHOTO_MAX }: PhotoCardProps) {
  const full = uris.length >= max;
  const disabled = busy || full;
  return <BoardCard style={styles.photoCard}>
    <View style={styles.photoHead}>
      <Text style={styles.photoTitle}>사진</Text>
      <Text style={styles.photoCount} accessibilityLabel={`사진 ${uris.length}장, 최대 ${max}장`}>{uris.length} / {max}</Text>
    </View>
    <View style={styles.sources}>
      {(['library', 'camera'] as const).map(source => <Pressable key={source} accessibilityRole="button" disabled={disabled}
        accessibilityLabel={source === 'library' ? '앨범에서 사진 고르기' : '사진 찍기'} accessibilityState={{ disabled }}
        onPress={() => onPick(source)} style={({ pressed }) => [styles.source, disabled && styles.sourceDisabled, pressed && styles.pressed]}>
        <AppIcon name={source === 'library' ? 'image-outline' : 'camera-outline'} size={18} color={Colors.gray700} accessible={false} />
        <Text style={styles.sourceText}>{source === 'library' ? '앨범' : '촬영'}</Text>
      </Pressable>)}
    </View>
    {uris.length > 0 && <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.thumbs} contentContainerStyle={styles.thumbsContent}>
      {uris.map((uri, index) => <View key={uri} style={styles.thumb}>
        <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" accessible accessibilityLabel={`붙인 사진 ${index + 1}`} />
        <Pressable accessibilityRole="button" accessibilityLabel={`사진 ${index + 1} 빼기`} disabled={busy} onPress={() => onRemove(uri)} hitSlop={8} style={styles.thumbRemove}>
          <View style={styles.thumbRemoveDot}><AppIcon name="close" size={12} color={Colors.white} accessible={false} /></View>
        </Pressable>
      </View>)}
    </ScrollView>}
  </BoardCard>;
}

export function BoardSwitchRow({ label, description, value, onChange, disabled, first }: {
  label: string; description?: string; value: boolean; onChange: (value: boolean) => void; disabled?: boolean; first?: boolean;
}) {
  return <View style={[styles.optionRow, !first && styles.optionBorder]}>
    <View style={styles.optionText}>
      <Text style={styles.optionLabel}>{label}</Text>
      {!!description && <Text style={styles.optionDesc}>{description}</Text>}
    </View>
    <Switch accessibilityLabel={label} accessibilityHint={description} value={value} disabled={disabled} onValueChange={onChange}
      trackColor={{ false: Colors.gray200, true: Colors.primary }} thumbColor={Colors.white} />
  </View>;
}

const AUDIENCES: readonly BoardAudience[] = ['all', 'staff', 'part_timer'];

export function BoardAudiencePicker({ value, onChange, disabled }: { value: BoardAudience; onChange: (value: BoardAudience) => void; disabled?: boolean }) {
  return <View style={styles.optionGroup}>
    <Text style={styles.optionLabel}>받는 사람</Text>
    <View style={styles.segment} accessibilityRole="radiogroup" accessibilityLabel="받는 사람">
      {AUDIENCES.map(audience => {
        const selected = audience === value;
        return <Pressable key={audience} accessibilityRole="radio" accessibilityLabel={BOARD_AUDIENCE_LABELS[audience]} accessibilityState={{ selected, disabled: !!disabled }}
          disabled={disabled} onPress={() => onChange(audience)} style={[styles.segmentItem, selected && styles.segmentSelected]}>
          <Text style={[styles.segmentText, selected && styles.segmentTextSelected]}>{BOARD_AUDIENCE_LABELS[audience]}</Text>
        </Pressable>;
      })}
    </View>
  </View>;
}

export interface BoardStoreOption { id: string; name: string; current: boolean }

/** 올릴 매장. 지금 매장은 늘 들어간다. */
export function BoardStorePicker({ stores, selected, onToggle, disabled }: {
  stores: readonly BoardStoreOption[]; selected: ReadonlySet<string>; onToggle: (id: string) => void; disabled?: boolean;
}) {
  return <View style={[styles.optionGroup, styles.optionBorder]}>
    <Text style={styles.optionLabel}>올릴 매장 <Text style={styles.storeCount}>{selected.size}곳</Text></Text>
    <View>
      {stores.map(store => {
        const checked = selected.has(store.id);
        const locked = store.current || !!disabled;
        return <Pressable key={store.id} accessibilityRole="checkbox" accessibilityLabel={store.current ? `${store.name}, 지금 매장` : store.name}
          accessibilityState={{ checked, disabled: locked }} disabled={locked} onPress={() => onToggle(store.id)}
          style={({ pressed }) => [styles.storeRow, pressed && styles.pressed]}>
          <View style={[styles.checkbox, checked && styles.checkboxOn]}>{checked && <AppIcon name="checkmark" size={14} color={Colors.white} accessible={false} />}</View>
          <Text style={styles.storeName} numberOfLines={1}>{store.name}</Text>
          {store.current && <Text style={styles.storeNote}>지금 매장</Text>}
        </Pressable>;
      })}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  kinds: { flexDirection: 'row', gap: 8 },
  kind: { flex: 1, minHeight: 44, borderRadius: 22, backgroundColor: Colors.white, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: 'transparent', paddingHorizontal: 4 },
  kindSelected: { backgroundColor: Colors.tinted, borderColor: Colors.primary },
  kindText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.gray600 },
  kindTextSelected: { color: Colors.action },
  pressed: { opacity: 0.6 },
  photoCard: { paddingTop: 14, paddingBottom: 16, paddingHorizontal: 16 },
  photoHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  photoTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  photoCount: { fontFamily: Fonts.geistMedium, fontSize: 13, color: Colors.gray500 },
  sources: { flexDirection: 'row', gap: 8, marginTop: 12 },
  source: { flex: 1, minHeight: 48, borderRadius: 12, backgroundColor: Colors.gray100, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  sourceDisabled: { opacity: 0.45 },
  sourceText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.gray700 },
  thumbs: { marginTop: 12, flexGrow: 0 },
  thumbsContent: { gap: 8 },
  thumb: { width: 72, height: 72, borderRadius: 12, overflow: 'hidden', backgroundColor: Colors.gray100 },
  thumbRemove: { position: 'absolute', right: 0, top: 0, width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  thumbRemoveDot: { width: 20, height: 20, borderRadius: 10, backgroundColor: Colors.scrimStrong, alignItems: 'center', justifyContent: 'center' },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 8, paddingLeft: 20, paddingRight: 16 },
  optionBorder: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  optionText: { flex: 1, minWidth: 0 },
  optionLabel: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  optionDesc: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.gray500, marginTop: 2 },
  optionGroup: { paddingVertical: 14, paddingLeft: 20, paddingRight: 16, gap: 10 },
  segment: { flexDirection: 'row', backgroundColor: Colors.gray100, borderRadius: 12, padding: 3 },
  segmentItem: { flex: 1, minHeight: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  segmentSelected: { backgroundColor: Colors.white, shadowColor: Colors.black, shadowOpacity: 0.08, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  segmentText: { fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.gray500 },
  segmentTextSelected: { color: Colors.action },
  storeCount: { fontFamily: Fonts.wantedMedium, fontSize: 13, color: Colors.gray500 },
  storeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  checkbox: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: Colors.gray300, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  checkboxOn: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  storeName: { flexShrink: 1, minWidth: 0, fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.black },
  storeNote: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
});
