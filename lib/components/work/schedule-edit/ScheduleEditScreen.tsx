/**
 * 근무표 편집(SCHED A안, 확정 2026-11-30 · 의도 docs/intent/근무표-편집-화면.md).
 * 상단 ‹ 뒤로 + '근무표 편집'(하단 탭·≡ 메뉴 없음) → 요일별 인원 → 신청 안내 → 사람 목록 → 하단 고정 '저장하기'.
 * 사장은 모든 재직 직원, 점장은 본인 외 직원을 고친다. 점장 본인 줄은 '근무 요일 바꾸기 요청'으로 보낸다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Type } from '../../../../constants/designTokens';
import { AppBar } from '../../ui';
import { InlineToast } from '../../purchase/PurchaseUi';
import { useConfirmLeave } from '../../../hooks/useConfirmLeave';
import { useScheduleEdit, type EditPerson } from '../../../hooks/useScheduleEdit';
import { EMPTY_WEEK, headcount, lowestHeadcount } from '../../../work/scheduleEdit';
import { PersonSheet, type PersonSheetMode } from './PersonSheet';
import { RequestsSheet } from './RequestsSheet';
import { DayCountCard, listStyles, PeopleSkeleton, PersonRow, RequestNotice, SaveBar } from './ScheduleEditParts';

const TOAST_MS = 2400;
const SAVE_BAR_SPACE = 150;

function useToast() {
  const [message, setMessage] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const show = useCallback((text: string) => {
    if (timer.current) clearTimeout(timer.current);
    setMessage(text);
    timer.current = setTimeout(() => setMessage(''), TOAST_MS);
  }, []);
  return { message, show };
}

function goBack() {
  if (router.canGoBack()) router.back(); else router.replace('/(tabs)');
}

export function ScheduleEditScreen({ openRequests = false }: { openRequests?: boolean }) {
  const model = useScheduleEdit(true);
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const [sheet, setSheet] = useState<{ kind: 'requests' } | { kind: 'person'; employeeId: string; mode: PersonSheetMode } | null>(null);
  const openedFromRoute = useRef(false);
  const { people, base, draft, changes, invalid, pending, save, review } = model;

  const ids = useMemo(() => people.map(person => person.employeeId), [people]);
  const counts = useMemo(() => headcount(draft, ids), [draft, ids]);
  const baseCounts = useMemo(() => headcount(base, ids), [base, ids]);
  const requestByEmployee = useMemo(() => new Map(pending.map(row => [row.employee_id, row])), [pending]);
  const changedByEmployee = useMemo(() => changes.reduce((map, change) => map.set(change.employeeId, (map.get(change.employeeId) ?? 0) + 1), new Map<string, number>()), [changes]);
  const names = useMemo(() => [...new Set(pending.map(row => row.employee_name).filter(Boolean))], [pending]);
  const ready = !model.loading && !model.failed;

  // 홈 알림·요청함에서 오면 신청 시트를 바로 연다(한 번만).
  useEffect(() => {
    if (!openRequests || openedFromRoute.current || !ready || model.requestsLoading) return;
    openedFromRoute.current = true;
    if (pending.length) setSheet({ kind: 'requests' });
  }, [openRequests, ready, model.requestsLoading, pending.length]);

  useEffect(() => {
    if (save.kind === 'saved') { toast.show('근무표를 저장했어요'); model.clearSaved(); }
  }, [save.kind, toast.show, model.clearSaved]);
  useEffect(() => {
    if (review?.kind === 'approved') toast.show(`${pending.find(row => row.id === review.id)?.employee_name ?? '직원'}님의 근무표를 신청대로 바꿨어요`);
    if (review?.kind === 'rejected') toast.show('반려했어요');
    // 같은 결과로 토스트를 다시 띄우지 않는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [review?.id, review?.kind]);

  // 저장은 됐고 다시 받지만 못한 상태면 나가도 사라지는 게 없다.
  useConfirmLeave((changes.length > 0 && save.kind !== 'needsRefresh') || model.saving, {
    title: '저장하지 않고 나갈까요?', message: `고친 근무 ${changes.length}곳이 사라져요.`,
    discardLabel: '나가기', keepLabel: '계속 고치기', blockLeave: model.saving,
  });

  const openPerson = (person: EditPerson) => {
    if (person.isSelfLocked) { router.push('/mypage/schedule'); return; }
    model.resetReview();
    setSheet({ kind: 'person', employeeId: person.employeeId, mode: requestByEmployee.has(person.employeeId) ? 'ask' : 'edit' });
  };
  const personSheet = sheet?.kind === 'person' ? people.find(person => person.employeeId === sheet.employeeId) ?? null : null;

  return <SafeAreaView style={s.container} edges={['top', 'left', 'right']}>
    <AppBar title="근무표 편집" onBack={goBack} />
    <ScrollView contentContainerStyle={[s.scroll, { paddingBottom: SAVE_BAR_SPACE + insets.bottom }]} showsVerticalScrollIndicator={false}>
      <View style={[s.body, model.saving && s.busy]} pointerEvents={model.saving ? 'none' : 'auto'}>
        {ready && model.schedulesStale && <View style={s.inline}>
          <Text style={s.muted}>근무표를 새로 받지 못했어요</Text>
          <Pressable accessibilityRole="button" onPress={model.retry} style={s.retry}><Text style={s.link}>다시 불러오기</Text></Pressable>
        </View>}
        {ready && model.requestsFailed && <View style={s.inline}>
          <Text style={s.muted}>스케줄 변경 신청을 불러오지 못했어요</Text>
          <Pressable accessibilityRole="button" onPress={model.retry} style={s.retry}><Text style={s.link}>다시 불러오기</Text></Pressable>
        </View>}
        {model.failed ? <View style={[listStyles.card, s.inline, s.failCard]}>
          <Text style={s.muted}>근무표를 불러오지 못했어요</Text>
          <Pressable accessibilityRole="button" onPress={model.retry} style={s.retry}><Text style={s.link}>다시 불러오기</Text></Pressable>
        </View> : model.loading ? <PeopleSkeleton /> : <>
          <DayCountCard counts={counts} baseCounts={baseCounts} lowest={lowestHeadcount(counts)} />
          {pending.length > 0 && <RequestNotice count={pending.length} names={names} onOpen={() => { model.resetReview(); setSheet({ kind: 'requests' }); }} />}
          <Text style={s.hint}>매주 같은 요일에 같은 시간으로 반복돼요</Text>
          {people.length ? <View style={[listStyles.card, listStyles.list]}>
            {people.map((person, index) => <View key={person.employeeId} style={index > 0 && listStyles.rowBorder}>
              <PersonRow person={person} week={draft[person.employeeId] ?? EMPTY_WEEK} base={base[person.employeeId] ?? EMPTY_WEEK}
                hasRequest={requestByEmployee.has(person.employeeId)} changedCount={changedByEmployee.get(person.employeeId) ?? 0}
                disabled={model.saving} onPress={() => openPerson(person)} />
            </View>)}
          </View> : <View style={[listStyles.card, s.inline, s.failCard]}><Text style={s.muted}>근무표를 짤 직원이 아직 없어요</Text></View>}
        </>}
      </View>
    </ScrollView>
    <SaveBar count={changes.length} invalid={invalid} save={save} bottomInset={insets.bottom}
      onUndo={model.undoAll} onSave={() => { void model.saveAll(); }} onRefresh={() => { void model.refreshSaved(); }} />
    <InlineToast message={toast.message} bottom={SAVE_BAR_SPACE + insets.bottom - 20} />
    <RequestsSheet visible={sheet?.kind === 'requests'} requests={pending} people={people} base={base} draft={draft}
      review={review} locked={model.saving || model.working || review?.kind === 'saving'} onReview={(request, approve, note) => { void model.reviewRequest(request, approve, note); }}
      onClose={() => setSheet(null)} />
    <PersonSheet key={personSheet?.employeeId ?? 'none'} person={personSheet} initialMode={sheet?.kind === 'person' ? sheet.mode : 'edit'}
      base={personSheet ? base[personSheet.employeeId] ?? EMPTY_WEEK : EMPTY_WEEK}
      draft={personSheet ? draft[personSheet.employeeId] ?? EMPTY_WEEK : EMPTY_WEEK}
      request={personSheet ? requestByEmployee.get(personSheet.employeeId) ?? null : null}
      review={review} locked={model.saving || model.working || review?.kind === 'saving'}
      onChange={week => { if (personSheet) model.editWeek(personSheet.employeeId, week); }}
      onReview={(request, approve, note) => { void model.reviewRequest(request, approve, note); }}
      onClose={() => setSheet(null)} />
  </SafeAreaView>;
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  scroll: { paddingHorizontal: 16, paddingTop: 4 },
  body: { gap: 12 },
  busy: { opacity: 0.55 },
  hint: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 19, color: Colors.gray500, paddingHorizontal: 4, marginTop: -2 },
  inline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  failCard: { paddingHorizontal: 20, paddingVertical: 12, minHeight: 64 },
  muted: { flexShrink: 1, fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500 },
  retry: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  link: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.action },
});
