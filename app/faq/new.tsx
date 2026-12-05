/**
 * S62 질문 쓰기·고치기 (확정 시안 faq-v1 · 2026-12-05, 사장·점장).
 * 한 화면: 주제 칩(+ 새 주제) → 질문 → 답 → 사진(최대 5장) → 올릴 매장(내가 사장·점장인 매장이 여럿일 때, 새로 쓸 때만) → 저장.
 * `?id=`면 고치기(맨 아래 지우기), `?topic=&question=`이면 예시 질문·찾던 말을 채워 연다. 권한은 서버가 다시 확인한다.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing } from '../../constants/designTokens';
import { useAuth } from '../../lib/contexts/AuthContext';
import { invalidateFaq, useFaqCompose, useFaqList, useFaqPhotoUrls } from '../../lib/hooks/useFaq';
import { isFaqNotFound } from '../../lib/faq/format';
import { useConfirmLeave } from '../../lib/hooks/useConfirmLeave';
import { useKeyboardScroll } from '../../lib/hooks/useKeyboardScroll';
import { pickBoardPhotos } from '../../lib/media/boardPhoto';
import { findFaqItem } from '../../lib/faq/search';
import { FAQ_DEFAULT_TOPICS } from '../../lib/faq/examples';
import { backToFaq } from '../../lib/faq/navigation';
import { faqDraftPhotoKey, type FaqDraftPhoto } from '../../lib/faq/submitFaq';
import { getErrorMessage } from '../../lib/utils/error';
import { Button } from '../../lib/components/ui';
import { GrayNotice } from '../../lib/components/notifications/GrayNotice';
import { LoadingSpinner } from '../../lib/components/LoadingSpinner';
import { BoardAppBar, BoardCard } from '../../lib/components/board/boardUi';
import { BoardPhotoCard, BoardStorePicker, type BoardStoreOption } from '../../lib/components/board/BoardWriteFields';
import { FaqTopicPicker } from '../../lib/components/faq/FaqTopicPicker';
import { FAQ_ANSWER_MAX, FAQ_PHOTO_MAX, FAQ_QUESTION_MAX, FAQ_TOPIC_MAX } from '../../lib/types/faq';

interface Form { topic: string; question: string; answer: string; photos: FaqDraftPhoto[] }

const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : '');
const sameForm = (a: Form, b: Form) => a.topic === b.topic && a.question === b.question && a.answer === b.answer
  && a.photos.map(faqDraftPhotoKey).join() === b.photos.map(faqDraftPhotoKey).join();

export default function FaqWriteScreen() {
  const params = useLocalSearchParams<{ id?: string; topic?: string; question?: string }>();
  const editId = one(params.id);
  const editing = !!editId;
  const { store, stores, storeRoles } = useAuth();
  const insets = useSafeAreaInsets();
  const { list, loading, failed, refetch } = useFaqList();
  const { save, remove: removeItem } = useFaqCompose();
  const { scrollRef, focusInput, blurInput, onScroll } = useKeyboardScroll();
  const initial = useRef<Form | null>(editing ? null : { topic: one(params.topic).slice(0, FAQ_TOPIC_MAX), question: one(params.question).slice(0, FAQ_QUESTION_MAX), answer: '', photos: [] });
  const [form, setForm] = useState<Form>(() => initial.current ?? { topic: '', question: '', answer: '', photos: [] });
  const [extraTopics, setExtraTopics] = useState<string[]>([]);
  const [extraStores, setExtraStores] = useState<ReadonlySet<string>>(new Set());
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [done, setDone] = useState(false);
  const found = useMemo(() => (editing && list ? findFaqItem(list.topics, editId) : null), [editing, list, editId]);

  // 고치기: 질문을 한 번만 채운다(그 뒤 다시 받은 값으로 적던 내용을 덮지 않는다).
  useEffect(() => {
    if (!found || initial.current) return;
    initial.current = {
      topic: found.topic.name, question: found.item.question, answer: found.item.answer,
      photos: found.item.photos.map(photo => ({ kind: 'saved' as const, id: photo.id, path: photo.path })),
    };
    setForm(initial.current);
  }, [found]);

  // 주제 칩: 이 매장의 주제(빈 주제 포함) → 없으면 기본 주제. 예시·새 주제로 고른 이름도 넣는다.
  const topicNames = useMemo(() => {
    const names = list?.topics.length ? list.topics.map(topic => topic.name) : [...FAQ_DEFAULT_TOPICS];
    return [...new Set([...names, ...extraTopics, ...(form.topic ? [form.topic] : [])])];
  }, [list, extraTopics, form.topic]);

  // 지금 매장 말고도 내가 사장·점장인 매장(같이 올릴 수 있는 곳).
  const storeOptions = useMemo<BoardStoreOption[]>(() => {
    if (!store) return [];
    const manageable = stores.filter(item => item.id !== store.id && (storeRoles[item.id] === 'owner' || storeRoles[item.id] === 'manager'));
    return [{ id: store.id, name: store.name, current: true }, ...manageable.map(item => ({ id: item.id, name: item.name, current: false }))];
  }, [store, stores, storeRoles]);
  // 연 사이 권한을 잃어 목록에서 빠진 매장은 고른 것에서도 뺀다(보이지 않는 매장 때문에 올리기가 막히지 않게).
  const selectedStores = useMemo(() => {
    const allowed = new Set(storeOptions.map(option => option.id));
    return new Set([...(store ? [store.id] : []), ...[...extraStores].filter(id => allowed.has(id))]);
  }, [store, extraStores, storeOptions]);

  const savedPaths = useMemo(() => form.photos.flatMap(photo => (photo.kind === 'saved' ? [photo.path] : [])), [form.photos]);
  const urls = useFaqPhotoUrls(savedPaths);
  const shownUris = form.photos.map(photo => (photo.kind === 'new' ? photo.uri : urls[photo.path] ?? `faq-photo:${photo.id}`));

  // 새로 쓸 때 주제를 아직 안 골랐으면 첫 주제를 고른 것으로 본다(한 번 더 누르지 않게).
  const topic = form.topic || (editing ? '' : topicNames[0] ?? '');
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm(previous => ({ ...previous, [key]: value }));
  const question = form.question.trim();
  const answer = form.answer.trim();
  // 예시·찾던 말로 채워 연 내용은 내가 적은 것이 아니므로, 연 때와 달라졌을 때만 나가기를 묻는다.
  const dirty = !!initial.current && !sameForm(form, initial.current);
  // 새로 쓸 때는 이 매장 주제를 받은 뒤에만 저장한다(받기 전 기본 주제가 고르지 않은 채 들어가지 않게).
  const canSave = !!list && !!topic && question.length > 0 && answer.length > 0 && !busy && !picking && (!editing || dirty);
  const leave = useConfirmLeave(dirty && !done, { blockLeave: !!busy });

  async function pick(from: 'library' | 'camera') {
    if (picking || busy) return;
    setPicking(true);
    try {
      const picked = await pickBoardPhotos(from, FAQ_PHOTO_MAX - form.photos.length);
      if (picked.length) setForm(previous => {
        const have = new Set(previous.photos.map(faqDraftPhotoKey));
        const added = picked.map(uri => ({ kind: 'new' as const, uri })).filter(photo => !have.has(faqDraftPhotoKey(photo)));
        return { ...previous, photos: [...previous.photos, ...added].slice(0, FAQ_PHOTO_MAX) };
      });
    } catch (error) {
      Alert.alert(getErrorMessage(error, '사진을 불러오지 못했어요. 다시 시도해 주세요.'));
    } finally { setPicking(false); }
  }

  function finish() {
    setDone(true);
    leave();
    backToFaq();
  }

  async function submit() {
    if (!canSave) return;
    setBusy('save');
    try {
      const result = await save({ storeIds: [...selectedStores], input: { topicName: topic, question, answer }, photos: form.photos, editItemId: editId || undefined });
      if (result.savedEarlierVersion) {
        // 앞서 누른 저장이 이미 들어가 있었다. 바꾼 내용은 반영되지 않았으니 알리고 목록으로 간다.
        setDone(true);
        leave();
        Alert.alert('처음 보낸 내용으로 이미 올라갔어요', '바꾼 내용은 목록에서 그 질문을 열어 고쳐 주세요.', [{ text: '확인', onPress: backToFaq }]);
        return;
      }
      finish();
    } catch (error) {
      Alert.alert(getErrorMessage(error, editing ? '저장하지 못했어요. 다시 시도해 주세요.' : '질문을 올리지 못했어요. 다시 시도해 주세요.'));
    } finally { setBusy(null); }
  }

  function confirmDelete() {
    if (busy) return;
    Alert.alert('이 질문을 지울까요?', '지우면 되돌릴 수 없어요. 다른 매장에 올린 같은 질문은 그대로 있어요.', [
      { text: '취소', style: 'cancel' },
      { text: '지우기', style: 'destructive', onPress: () => { void remove(); } },
    ]);
  }

  async function remove() {
    setBusy('delete');
    try {
      await removeItem(editId);
      setDone(true);
      leave();
      // 지운 질문 화면으로 돌아가지 않게 목록으로 간다.
      router.dismissTo('/faq' as never);
    } catch (error) {
      // 앞서 누른 지우기가 이미 들어갔는데 응답만 못 받은 경우: 지워진 것이니 목록으로 간다.
      if (isFaqNotFound(error)) {
        setDone(true);
        leave();
        await invalidateFaq(store?.id ?? '');
        router.dismissTo('/faq' as never);
        return;
      }
      Alert.alert(getErrorMessage(error, '지우지 못했어요. 다시 시도해 주세요.'));
    } finally { setBusy(null); }
  }

  const header = <BoardAppBar title={editing ? '질문 고치기' : '질문 쓰기'} onBack={backToFaq} />;
  if (editing && !initial.current) {
    return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      {header}
      {loading ? <LoadingSpinner fullScreen={false} /> : <View style={styles.notice}>
        {failed || !list
          ? <GrayNotice text="질문을 불러오지 못했어요." action="다시 시도" onPress={() => { void refetch(); }} />
          : <GrayNotice text="지웠거나 찾을 수 없는 질문이에요." action="목록으로" onPress={backToFaq} />}
      </View>}
    </SafeAreaView>;
  }

  const many = !editing && selectedStores.size > 1;
  return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
    {header}
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView ref={scrollRef} onScroll={onScroll} scrollEventThrottle={16} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive"
        contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {!editing && !list && (failed
          ? <GrayNotice text="주제를 불러오지 못했어요." action="다시 시도" onPress={() => { void refetch(); }} />
          : loading && <Text style={styles.storeNote}>주제를 불러오고 있어요</Text>)}
        <Text style={styles.label}>주제</Text>
        <FaqTopicPicker topics={topicNames} value={topic} disabled={!!busy}
          onChange={name => { set('topic', name); setExtraTopics(previous => (previous.includes(name) ? previous : [...previous, name])); }} />
        <BoardCard>
          <TextInput style={styles.question} value={form.question} onChangeText={value => set('question', value)} maxLength={FAQ_QUESTION_MAX} multiline
            placeholder="질문 (예: 포스 마감 어떻게 해요?)" placeholderTextColor={Colors.gray400} accessibilityLabel="질문" editable={!busy}
            onFocus={event => focusInput(event.currentTarget)} onBlur={blurInput} />
          <TextInput style={styles.answer} value={form.answer} onChangeText={value => set('answer', value)} maxLength={FAQ_ANSWER_MAX} multiline textAlignVertical="top"
            placeholder={'답을 적어 주세요.\n예) 1. 포스 화면 오른쪽 위 ‘마감’을 눌러요.'} placeholderTextColor={Colors.gray400} accessibilityLabel="답" editable={!busy}
            onFocus={event => focusInput(event.currentTarget)} onBlur={blurInput} />
        </BoardCard>
        <BoardPhotoCard uris={shownUris} max={FAQ_PHOTO_MAX} busy={picking || !!busy} onPick={from => { void pick(from); }}
          onRemove={uri => set('photos', form.photos.filter((_, index) => shownUris[index] !== uri))} />
        {!editing && storeOptions.length > 1 && <BoardCard>
          <BoardStorePicker stores={storeOptions} selected={selectedStores} disabled={!!busy}
            onToggle={id => setExtraStores(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; })} />
          {many && <Text style={styles.storeNote}>매장마다 따로 저장돼요. 나중에 고쳐도 다른 매장은 그대로예요.</Text>}
        </BoardCard>}
        {editing && <Pressable accessibilityRole="button" accessibilityLabel="이 질문 지우기" disabled={!!busy} onPress={confirmDelete}
          style={({ pressed }) => [styles.delete, pressed && styles.pressed]}>
          <Text style={styles.deleteText}>{busy === 'delete' ? '지우는 중이에요' : '이 질문 지우기'}</Text>
        </Pressable>}
      </ScrollView>
      <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 12) }]}>
        <Button label={editing ? '저장' : many ? `매장 ${selectedStores.size}곳에 올리기` : '올리기'} onPress={() => { void submit(); }}
          disabled={!canSave} loading={busy === 'save'} />
      </View>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  flex: { flex: 1 },
  notice: { paddingHorizontal: Spacing.screenX, paddingTop: 8 },
  scroll: { paddingHorizontal: Spacing.screenX, paddingTop: 8, paddingBottom: 24, gap: 12 },
  label: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black, paddingHorizontal: 4 },
  question: { minHeight: 56, paddingHorizontal: 20, paddingVertical: 16, fontFamily: Fonts.wantedBold, fontSize: 18, lineHeight: 26, color: Colors.black },
  answer: {
    minHeight: 200, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 18, borderTopWidth: 1, borderTopColor: Colors.hairline,
    fontFamily: Fonts.wantedRegular, fontSize: 16, lineHeight: 26, color: Colors.gray700,
  },
  storeNote: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.gray500, paddingHorizontal: 20, paddingBottom: 14 },
  delete: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 14, marginTop: 8 },
  deleteText: { fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.negative },
  pressed: { opacity: 0.6 },
  bottom: { paddingHorizontal: Spacing.screenX, paddingTop: 12, backgroundColor: Colors.homeCanvas },
});
