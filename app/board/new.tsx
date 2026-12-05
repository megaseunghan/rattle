/**
 * S59 글쓰기·글 고치기 (확정 시안 board-v2 C-07·C-08 · 2026-12-05).
 * 글 종류 칩 → 제목·내용 → 사진(최대 10장) → 공지 옵션(받는 사람·올릴 매장·맨 위에 고정·꼭 확인·댓글 허용) 또는 건의 옵션(사장·점장만 보기).
 * `?id=`가 있으면 고치기: 글 종류와 사진은 그대로 두고 글과 옵션만 바꾼다. 공지를 쓸 수 있는지는 서버가 다시 확인한다.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing } from '../../constants/designTokens';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useBoardPost } from '../../lib/hooks/useBoard';
import { useBoardCompose } from '../../lib/hooks/useBoardCompose';
import { useConfirmLeave } from '../../lib/hooks/useConfirmLeave';
import { useKeyboardScroll } from '../../lib/hooks/useKeyboardScroll';
import { pickBoardPhotos } from '../../lib/media/boardPhoto';
import { getErrorMessage } from '../../lib/utils/error';
import { Button } from '../../lib/components/ui';
import { GrayNotice } from '../../lib/components/notifications/GrayNotice';
import { LoadingSpinner } from '../../lib/components/LoadingSpinner';
import { BoardAppBar, BoardCard, BoardKindChip } from '../../lib/components/board/boardUi';
import {
  BoardAudiencePicker, BoardKindPicker, BoardPhotoCard, BoardStorePicker, BoardSwitchRow, type BoardStoreOption,
} from '../../lib/components/board/BoardWriteFields';
import {
  BOARD_BODY_MAX, BOARD_PHOTO_MAX, BOARD_TITLE_MAX, type BoardAudience, type BoardKind, type BoardPostDetail,
} from '../../lib/types/board';

const ADMIN_KINDS: readonly BoardKind[] = ['notice', 'change', 'suggest', 'free'];
const STAFF_KINDS: readonly BoardKind[] = ['change', 'suggest', 'free'];

interface Form {
  kind: BoardKind;
  title: string;
  body: string;
  audience: BoardAudience;
  isPinned: boolean;
  mustConfirm: boolean;
  adminOnly: boolean;
  allowComments: boolean;
}

function formOf(post: BoardPostDetail): Form {
  return {
    kind: post.kind, title: post.title, body: post.body, audience: post.audience, isPinned: post.is_pinned,
    mustConfirm: post.must_confirm, adminOnly: post.admin_only, allowComments: post.allow_comments,
  };
}

export default function BoardWriteScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  const editId = typeof params.id === 'string' ? params.id : '';
  const editing = !!editId;
  const { store, stores, storeRoles, canManageStore } = useAuth();
  const insets = useSafeAreaInsets();
  // 고치기 화면은 글을 '여는' 곳이 아니라 읽음으로 다시 적지 않는다(글 보기에서 이미 적었다).
  const source = useBoardPost(editId, { markRead: false });
  const { create, update } = useBoardCompose();
  const { scrollRef, focusInput, blurInput, onScroll } = useKeyboardScroll();
  const kinds = canManageStore ? ADMIN_KINDS : STAFF_KINDS;
  const [form, setForm] = useState<Form>(() => ({
    kind: kinds[0], title: '', body: '', audience: 'all', isPinned: false, mustConfirm: false, adminOnly: false, allowComments: true,
  }));
  const original = useRef<Form | null>(null);
  const [photoUris, setPhotoUris] = useState<string[]>([]);
  const [extraStores, setExtraStores] = useState<ReadonlySet<string>>(new Set());
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  // 고치기: 글을 한 번만 채운다(그 뒤 다시 받은 값으로 적던 내용을 덮지 않는다).
  useEffect(() => {
    if (!editing || !source.post || original.current) return;
    original.current = formOf(source.post);
    setForm(original.current);
  }, [editing, source.post]);

  // 지금 매장 말고도 내가 사장·점장인 매장(공지를 같이 올릴 수 있는 곳).
  const storeOptions = useMemo<BoardStoreOption[]>(() => {
    if (!store) return [];
    const manageable = stores.filter(item => item.id !== store.id && (storeRoles[item.id] === 'owner' || storeRoles[item.id] === 'manager'));
    return [{ id: store.id, name: store.name, current: true }, ...manageable.map(item => ({ id: item.id, name: item.name, current: false }))];
  }, [store, stores, storeRoles]);
  const selectedStores = useMemo(() => new Set([...(store ? [store.id] : []), ...extraStores]), [store, extraStores]);
  const storeIds = form.kind === 'notice' && !editing ? [...selectedStores] : store ? [store.id] : [];

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm(previous => ({ ...previous, [key]: value }));
  const title = form.title.trim();
  const lockedScope = editing && !!source.post && !source.post.is_mine;
  const dirty = editing
    ? !!original.current && JSON.stringify(form) !== JSON.stringify(original.current)
    : title.length > 0 || form.body.trim().length > 0 || photoUris.length > 0;
  const canSave = title.length > 0 && !saving && !picking && (!editing || dirty);
  const leave = useConfirmLeave(dirty && !saved, { blockLeave: saving });

  async function pick(from: 'library' | 'camera') {
    if (picking || saving) return;
    setPicking(true);
    try {
      const picked = await pickBoardPhotos(from, BOARD_PHOTO_MAX - photoUris.length);
      if (picked.length) setPhotoUris(previous => [...previous, ...picked.filter(uri => !previous.includes(uri))].slice(0, BOARD_PHOTO_MAX));
    } catch (error) {
      Alert.alert(getErrorMessage(error, '사진을 불러오지 못했어요. 다시 시도해 주세요.'));
    } finally { setPicking(false); }
  }

  async function save() {
    if (!canSave) return;
    setSaving(true);
    try {
      const input = { ...form, title, body: form.body.trim() };
      if (editing) await update(editId, input);
      else await create(storeIds, input, photoUris);
      setSaved(true);
      leave();
      if (router.canGoBack()) router.back(); else router.replace('/board');
    } catch (error) {
      Alert.alert(getErrorMessage(error, editing ? '고치지 못했어요. 다시 시도해 주세요.' : '글을 올리지 못했어요. 다시 시도해 주세요.'));
    } finally { setSaving(false); }
  }

  const header = <BoardAppBar title={editing ? '글 고치기' : '글쓰기'} onBack={() => { if (router.canGoBack()) router.back(); else router.replace('/board'); }} />;
  if (editing && !original.current) {
    return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      {header}
      {source.error || (!source.loading && !source.post)
        ? <View style={styles.notice}><GrayNotice text="글을 불러오지 못했어요." action="다시 시도" onPress={() => { void source.refetch(); }} /></View>
        : <LoadingSpinner fullScreen={false} />}
    </SafeAreaView>;
  }

  const saveLabel = editing ? '저장' : form.kind === 'notice' && storeIds.length > 1 ? `매장 ${storeIds.length}곳에 올리기` : '올리기';
  return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
    {header}
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView ref={scrollRef} onScroll={onScroll} scrollEventThrottle={16} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive"
        contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {editing
          ? <View style={styles.kindFixed}><BoardKindChip kind={form.kind} /></View>
          : <BoardKindPicker kinds={kinds} value={form.kind} onChange={kind => set('kind', kind)} />}
        <BoardCard>
          <TextInput style={styles.title} value={form.title} onChangeText={value => set('title', value)} maxLength={BOARD_TITLE_MAX}
            placeholder="제목" placeholderTextColor={Colors.gray400} accessibilityLabel="제목" editable={!saving} returnKeyType="next" />
          <TextInput style={styles.body} value={form.body} onChangeText={value => set('body', value)} maxLength={BOARD_BODY_MAX} multiline textAlignVertical="top"
            placeholder="내용을 적어 주세요" placeholderTextColor={Colors.gray400} accessibilityLabel="내용" editable={!saving}
            onFocus={event => focusInput(event.currentTarget)} onBlur={blurInput} />
        </BoardCard>
        {!editing && <BoardPhotoCard uris={photoUris} busy={picking || saving} onPick={from => { void pick(from); }}
          onRemove={uri => setPhotoUris(previous => previous.filter(item => item !== uri))} />}
        {form.kind === 'notice' && <BoardCard>
          <BoardAudiencePicker value={form.audience} onChange={value => set('audience', value)} disabled={saving} />
          {!editing && storeOptions.length > 1 && <BoardStorePicker stores={storeOptions} selected={selectedStores} disabled={saving}
            onToggle={id => setExtraStores(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; })} />}
          <BoardSwitchRow label="맨 위에 고정" value={form.isPinned} onChange={value => set('isPinned', value)} disabled={saving} />
          <BoardSwitchRow label="꼭 확인" description="받는 사람이 ‘확인했어요’를 눌러야 해요" value={form.mustConfirm} onChange={value => set('mustConfirm', value)} disabled={saving} />
          <BoardSwitchRow label="댓글 허용" value={form.allowComments} onChange={value => set('allowComments', value)} disabled={saving} />
        </BoardCard>}
        {form.kind === 'suggest' && <BoardCard>
          {/* 남의 글(떠난 사람의 글)을 고치는 사장은 공개 범위를 바꾸지 못한다. 서버도 원래 값을 지킨다. */}
          <BoardSwitchRow first label="사장·점장만 보기" description={lockedScope ? '글쓴이가 정한 대로 둬요' : '끄면 매장 사람 모두가 볼 수 있어요'}
            value={form.adminOnly} onChange={value => set('adminOnly', value)} disabled={saving || lockedScope} />
        </BoardCard>}
        {editing && source.post && source.post.photo_count > 0 && <Text style={styles.editNote}>사진 {source.post.photo_count}장은 그대로 있어요.</Text>}
      </ScrollView>
      <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 12) }]}>
        <Button label={saveLabel} onPress={() => { void save(); }} disabled={!canSave} loading={saving} />
      </View>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  flex: { flex: 1 },
  scroll: { paddingHorizontal: Spacing.screenX, paddingTop: 8, paddingBottom: 24, gap: 12 },
  notice: { paddingHorizontal: Spacing.screenX, paddingTop: 8 },
  kindFixed: { flexDirection: 'row', paddingHorizontal: 4 },
  title: { minHeight: 56, paddingHorizontal: 20, paddingVertical: 16, fontFamily: Fonts.wantedSemiBold, fontSize: 17, color: Colors.black },
  body: {
    minHeight: 132, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 18, borderTopWidth: 1, borderTopColor: Colors.hairline,
    fontFamily: Fonts.wantedRegular, fontSize: 16, lineHeight: 26, color: Colors.gray700,
  },
  editNote: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500, paddingHorizontal: 4 },
  bottom: { paddingHorizontal: Spacing.screenX, paddingTop: 12, backgroundColor: Colors.homeCanvas },
});
