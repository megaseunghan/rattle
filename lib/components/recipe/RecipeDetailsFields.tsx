/* design-system: 2026-12-02 결정 2 — 레시피 등록·고치기 화면의 새 입력칸(완성 사진·잔/그릇 설명·만드는 법). 화면 새 디자인은 아님. */
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Image } from 'expo-image';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { RecipePhoto } from './RecipePhoto';
import { pickRecipePhoto, type RecipePhotoSource } from '../../media/recipePhoto';
import { getErrorMessage } from '../../utils/error';

export const MAX_STEPS = 20;
export const MAX_STEP_LENGTH = 300;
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
}

export function RecipeDetailsFields({ value, onChange, savedPhotoPath, savedPhotoUrl, savedPhotoFailed, disabled = false }: RecipeDetailsFieldsProps) {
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
  function setStep(index: number, text: string) {
    onChange({ ...value, steps: value.steps.map((step, i) => (i === index ? text : step)) });
  }
  function removeStep(index: number) {
    const steps = value.steps.filter((_, i) => i !== index);
    onChange({ ...value, steps: steps.length ? steps : [''] });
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
    {value.steps.map((step, index) => <View key={index} style={s.stepRow}>
      <View style={s.stepNo}><Text style={s.stepNoText}>{index + 1}</Text></View>
      <TextInput style={[s.input, s.stepInput]} value={step} onChangeText={text => setStep(index, text)} multiline
        placeholder={index === 0 ? '예) 잔에 얼음을 가득 채우고 물 120mL를 부어요.' : '다음 단계'} placeholderTextColor={Colors.gray400}
        maxLength={MAX_STEP_LENGTH} editable={!disabled} accessibilityLabel={`만드는 법 ${index + 1}단계`} />
      {(value.steps.length > 1 || step.length > 0) && <Pressable onPress={() => removeStep(index)} disabled={disabled}
        accessibilityRole="button" accessibilityLabel={`${index + 1}단계 빼기`} style={s.stepRemove}>
        <AppIcon name="close" size={16} color={Colors.gray400} accessible={false} />
      </Pressable>}
    </View>)}
    {value.steps.length < MAX_STEPS && <Pressable onPress={() => onChange({ ...value, steps: [...value.steps, ''] })} disabled={disabled}
      accessibilityRole="button" style={({ pressed }) => [s.addStep, pressed && s.pressed]}>
      <Text style={s.addStepText}>+ 단계 추가하기</Text>
    </Pressable>}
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
  addStep: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', paddingHorizontal: 4, borderRadius: 10 },
  addStepText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.action },
  pressed: { opacity: 0.75 },
});
