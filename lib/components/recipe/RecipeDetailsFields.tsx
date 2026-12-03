/* design-system: 2026-12-02 결정 2 — 레시피 등록·고치기 화면의 새 입력칸(완성 사진·잔/그릇 설명·만드는 법). 화면 새 디자인은 아님.
 * 2026-12-03 RQ-27: 만드는 법은 단계마다 칸, 엔터 → 다음 칸. '+ 단계 추가하기' 버튼은 없앴다. */
import { useEffect, useRef } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View, type NativeSyntheticEvent, type TextInputKeyPressEventData, type TextInputSelectionChangeEventData } from 'react-native';
import { Image } from 'expo-image';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { RecipePhoto } from './RecipePhoto';
import { pickRecipePhoto, type RecipePhotoSource } from '../../media/recipePhoto';
import { getErrorMessage } from '../../utils/error';
import { applyStepText, mergeWithPrevious, removeStepAt, splitStepAt, MAX_STEPS, MAX_STEP_LENGTH, type StepEdit } from '../../utils/recipeSteps';

export { MAX_STEPS, MAX_STEP_LENGTH };
export const MAX_SERVING_NOTE = 80;

/** 화면에서 고른 사진 상태. 바이트는 저장할 때 만든다. */
export type RecipePhotoDraft = { kind: 'keep' } | { kind: 'remove' } | { kind: 'new'; uri: string };

export interface RecipeDetailsDraft {
  photo: RecipePhotoDraft;
  servingNote: string;
  steps: string[];
}

export const emptyRecipeDetailsDraft = (): RecipeDetailsDraft => ({ photo: { kind: 'keep' }, servingNote: '', steps: [''] });

/** 고친 것이 있는지(새 등록은 '아무것도 안 넣음'과 비교). */
export function recipeDetailsChanged(draft: RecipeDetailsDraft, original: { servingNote: string; steps: string[] }): boolean {
  if (draft.photo.kind !== 'keep') return true;
  if (draft.servingNote.trim() !== original.servingNote.trim()) return true;
  const clean = (steps: string[]) => steps.map(step => step.trim()).filter(Boolean).join('\n');
  return clean(draft.steps) !== clean(original.steps);
}

export interface RecipeDetailsFieldsProps {
  value: RecipeDetailsDraft;
  onChange: (next: RecipeDetailsDraft) => void;
  /** 지금 저장된 사진(고치기) */
  savedPhotoPath: string | null;
  savedPhotoUrl: string | undefined;
  savedPhotoFailed: boolean;
  disabled?: boolean;
  /** 만드는 법 칸에 포커스가 갈 때(새 칸이 키보드에 가리지 않게 화면이 스크롤하도록). isLast: 마지막 단계 */
  onStepFocus?: (index: number, isLast: boolean) => void;
}

export function RecipeDetailsFields({ value, onChange, savedPhotoPath, savedPhotoUrl, savedPhotoFailed, disabled = false, onStepFocus }: RecipeDetailsFieldsProps) {
  const inputs = useRef<(TextInput | null)[]>([]);
  const carets = useRef<number[]>([]);
  const pendingFocus = useRef<{ index: number; caret: number } | null>(null);
  // 단계가 늘거나 줄어 다시 그린 뒤에 다음 칸으로 포커스를 옮기고 커서를 정한다.
  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    const input = inputs.current[target.index];
    input?.focus();
    input?.setSelection?.(target.caret, target.caret);
  }, [value.steps]);
  const hasPhoto = value.photo.kind === 'new' || (value.photo.kind === 'keep' && !!savedPhotoPath);

  async function pick(source: RecipePhotoSource) {
    try {
      const uri = await pickRecipePhoto(source);
      if (uri) onChange({ ...value, photo: { kind: 'new', uri } });
    } catch (e) {
      Alert.alert('사진을 고르지 못했어요', getErrorMessage(e, '잠시 뒤 다시 해 주세요.'));
    }
  }
  function openPhotoMenu() {
    Alert.alert('완성 사진', '사진을 찍거나 앨범에서 골라요', [
      { text: '사진 찍기', onPress: () => { void pick('camera'); } },
      { text: '앨범에서 고르기', onPress: () => { void pick('library'); } },
      ...(hasPhoto ? [{ text: '사진 빼기', style: 'destructive' as const, onPress: () => onChange({ ...value, photo: savedPhotoPath ? { kind: 'remove' } : { kind: 'keep' } }) }] : []),
      { text: '닫기', style: 'cancel' as const },
    ]);
  }
  function apply(edit: StepEdit) {
    if (edit.steps.length !== value.steps.length) {
      // 칸이 늘거나 줄면 칸 번호별 커서 기록이 어긋나므로 비운다(모르는 칸은 '맨 앞 아님'으로 본다).
      carets.current = [];
    }
    if (edit.focus !== null) {
      const caret = edit.caret ?? edit.steps[edit.focus]?.length ?? 0;
      pendingFocus.current = { index: edit.focus, caret };
      carets.current[edit.focus] = caret;
    }
    onChange({ ...value, steps: edit.steps });
  }
  function onStepKeyPress(index: number, event: NativeSyntheticEvent<TextInputKeyPressEventData>) {
    if (event.nativeEvent.key !== 'Backspace' || index === 0) return;
    // 칸 맨 앞(또는 빈 칸)에서 지우기 → 앞 단계로 합친다.
    if (value.steps[index] !== '' && (carets.current[index] ?? 1) !== 0) return;
    apply(mergeWithPrevious(value.steps, index));
  }
  function onStepSelection(index: number, event: NativeSyntheticEvent<TextInputSelectionChangeEventData>) {
    const { start, end } = event.nativeEvent.selection;
    carets.current[index] = start === end ? start : -1;
  }

  return <View>
    <Text style={s.label}>완성 사진</Text>
    <Pressable onPress={openPhotoMenu} disabled={disabled} accessibilityRole="button"
      accessibilityLabel={hasPhoto ? '완성 사진 바꾸기' : '완성 사진 넣기'} accessibilityHint="사진을 찍거나 앨범에서 골라요"
      style={({ pressed }) => [s.photoBox, pressed && s.pressed]}>
      {value.photo.kind === 'new'
        ? <Image source={{ uri: value.photo.uri }} style={s.photo} contentFit="cover" accessible={false} />
        : value.photo.kind === 'keep' && savedPhotoPath
          ? <RecipePhoto path={savedPhotoPath} url={savedPhotoUrl} failed={savedPhotoFailed} style={s.photo} />
          : <View style={[s.photo, s.photoEmpty]}>
            <AppIcon name="camera-outline" size={26} color={Colors.gray500} accessible={false} />
            <Text style={s.photoEmptyText}>사진 넣기</Text>
          </View>}
    </Pressable>
    {hasPhoto && <Text style={s.help}>사진을 누르면 바꾸거나 뺄 수 있어요.</Text>}

    <Text style={s.label}>잔·그릇</Text>
    <TextInput style={s.input} value={value.servingNote} onChangeText={text => onChange({ ...value, servingNote: text })}
      placeholder="예) 차갑게 · 300mL 유리잔" placeholderTextColor={Colors.gray400} maxLength={MAX_SERVING_NOTE}
      editable={!disabled} accessibilityLabel="잔·그릇 설명" />

    <Text style={s.label}>만드는 법</Text>
    <Text style={[s.help, s.stepsHelp]}>
      {value.steps.length >= MAX_STEPS ? `단계는 ${MAX_STEPS}개까지 적을 수 있어요.` : '엔터를 누르면 다음 단계로 넘어가요.'}
    </Text>
    {value.steps.map((step, index) => <View key={index} style={s.stepRow}>
      <View style={s.stepNo}><Text style={s.stepNoText}>{index + 1}</Text></View>
      {/* 엔터는 줄바꿈 대신 다음 단계(submitBehavior='submit'). 긴 글은 칸 안에서 저절로 줄이 넘어간다.
          maxLength를 두지 않는다: 여러 줄 붙여넣기가 나누기 전에 잘리므로 300자 제한은 applyStepText가 한다. */}
      <TextInput ref={node => { inputs.current[index] = node; }} style={[s.input, s.stepInput]} value={step}
        onChangeText={text => apply(applyStepText(value.steps, index, text))}
        onSubmitEditing={() => apply(splitStepAt(value.steps, index, carets.current[index] ?? null))}
        onKeyPress={event => onStepKeyPress(index, event)}
        onSelectionChange={event => onStepSelection(index, event)}
        onFocus={() => onStepFocus?.(index, index === value.steps.length - 1)}
        multiline submitBehavior="submit" returnKeyType="next"
        placeholder={index === 0 ? '예) 잔에 얼음을 가득 채우고 물 120mL를 부어요.' : '다음 단계'} placeholderTextColor={Colors.gray400}
        editable={!disabled} accessibilityLabel={`만드는 법 ${index + 1}단계`}
        accessibilityHint={index === value.steps.length - 1 ? '엔터를 누르면 다음 단계가 생겨요' : undefined} />
      {(value.steps.length > 1 || step.length > 0) && <Pressable onPress={() => apply(removeStepAt(value.steps, index))} disabled={disabled}
        accessibilityRole="button" accessibilityLabel={`${index + 1}단계 빼기`} style={s.stepRemove}>
        <AppIcon name="close" size={16} color={Colors.gray400} accessible={false} />
      </Pressable>}
    </View>)}
  </View>;
}

const s = StyleSheet.create({
  label: { fontSize: 14, fontFamily: Fonts.wantedSemiBold, color: Colors.gray700, marginBottom: 6, marginTop: 16 },
  photoBox: { borderRadius: 16 },
  photo: { width: '100%', aspectRatio: 4 / 3, borderRadius: 16, overflow: 'hidden', backgroundColor: Colors.gray100 },
  photoEmpty: { alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1.5, borderStyle: 'dashed', borderColor: Colors.gray300 },
  photoEmptyText: { fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.gray600 },
  help: { marginTop: 6, fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  input: { minHeight: 46, borderRadius: 12, borderWidth: 1, borderColor: Colors.gray200, backgroundColor: Colors.white, paddingHorizontal: 14, paddingVertical: 12, fontFamily: Fonts.wantedRegular, fontSize: 15, color: Colors.black },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 8 },
  stepNo: { width: 24, height: 24, borderRadius: 12, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center', marginTop: 11 },
  stepNoText: { fontFamily: Fonts.geistSemiBold, fontSize: 13, color: Colors.gray700 },
  stepInput: { flex: 1, minWidth: 0, textAlignVertical: 'top' },
  stepRemove: { width: 44, height: 46, alignItems: 'center', justifyContent: 'center' },
  stepsHelp: { marginTop: -2, marginBottom: 8 },
  pressed: { opacity: 0.75 },
});
