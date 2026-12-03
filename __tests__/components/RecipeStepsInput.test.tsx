import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { RecipeDetailsFields, type RecipeDetailsDraft } from '../../lib/components/recipe/RecipeDetailsFields';

jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/media/recipePhoto', () => ({ pickRecipePhoto: jest.fn() }));
jest.mock('../../lib/components/recipe/RecipePhoto', () => ({ RecipePhoto: () => null }));

let latest: RecipeDetailsDraft;
function Harness({ steps, onStepFocus }: { steps: string[]; onStepFocus?: (index: number, isLast: boolean) => void }) {
  const [value, setValue] = useState<RecipeDetailsDraft>({ photo: { kind: 'keep' }, servingNote: '', steps });
  latest = value;
  return <RecipeDetailsFields value={value} onChange={setValue} savedPhotoPath={null} savedPhotoUrl={undefined} savedPhotoFailed={false} onStepFocus={onStepFocus} />;
}

it("'+ 단계 추가하기' 버튼 없이 엔터 안내만 보인다 (RQ-27)", () => {
  render(<Harness steps={['']} />);
  expect(screen.queryByText('+ 단계 추가하기')).toBeNull();
  expect(screen.getByText('엔터를 누르면 다음 단계로 넘어가요.')).toBeTruthy();
  const input = screen.getByLabelText('만드는 법 1단계');
  expect(input.props.submitBehavior).toBe('submit');
  expect(input.props.returnKeyType).toBe('next');
  expect(input.props.maxLength).toBeUndefined();
});

it('엔터를 누르면 다음 단계 칸이 생긴다', () => {
  render(<Harness steps={['얼음을 채워요']} />);
  fireEvent(screen.getByLabelText('만드는 법 1단계'), 'submitEditing');
  expect(latest.steps).toEqual(['얼음을 채워요', '']);
  expect(screen.getByLabelText('만드는 법 2단계')).toBeTruthy();
});

it('빈 칸에서 지우기를 누르면 앞 단계로 합친다', () => {
  render(<Harness steps={['얼음', '']} />);
  fireEvent(screen.getByLabelText('만드는 법 2단계'), 'keyPress', { nativeEvent: { key: 'Backspace' } });
  expect(latest.steps).toEqual(['얼음']);
  expect(screen.queryByLabelText('만드는 법 2단계')).toBeNull();
});

it('글이 있는 칸 가운데서 지우기는 합치지 않는다', () => {
  render(<Harness steps={['얼음', '우유']} />);
  const second = screen.getByLabelText('만드는 법 2단계');
  fireEvent(second, 'selectionChange', { nativeEvent: { selection: { start: 2, end: 2 } } });
  fireEvent(second, 'keyPress', { nativeEvent: { key: 'Backspace' } });
  expect(latest.steps).toEqual(['얼음', '우유']);
});

it('여러 줄을 붙여 넣으면 줄마다 단계로 나눈다', () => {
  render(<Harness steps={['']} />);
  fireEvent.changeText(screen.getByLabelText('만드는 법 1단계'), '얼음을 채워요\n샷을 부어요\n\n우유를 부어요');
  expect(latest.steps).toEqual(['얼음을 채워요', '샷을 부어요', '우유를 부어요']);
});

it('마지막 칸에 포커스가 가면 화면이 스크롤하도록 알린다', () => {
  const onStepFocus = jest.fn();
  render(<Harness steps={['얼음', '우유']} onStepFocus={onStepFocus} />);
  fireEvent(screen.getByLabelText('만드는 법 2단계'), 'focus');
  expect(onStepFocus).toHaveBeenCalledWith(1, true);
});

it('칸 가운데 커서에서 엔터를 누르면 커서 뒤 글이 다음 단계로 간다', () => {
  render(<Harness steps={['얼음우유']} />);
  const first = screen.getByLabelText('만드는 법 1단계');
  fireEvent(first, 'selectionChange', { nativeEvent: { selection: { start: 2, end: 2 } } });
  fireEvent(first, 'submitEditing');
  expect(latest.steps).toEqual(['얼음', '우유']);
});

it('단계를 뺀 뒤에는 예전 칸 번호의 커서 기록으로 합치지 않는다', () => {
  render(<Harness steps={['얼음', '우유', '시럽']} />);
  // 2단계 맨 앞에 커서가 있었다는 기록을 남긴 뒤 1단계를 빼면, '시럽'이 2단계가 된다.
  fireEvent(screen.getByLabelText('만드는 법 2단계'), 'selectionChange', { nativeEvent: { selection: { start: 0, end: 0 } } });
  fireEvent.press(screen.getByLabelText('1단계 빼기'));
  expect(latest.steps).toEqual(['우유', '시럽']);
  fireEvent(screen.getByLabelText('만드는 법 2단계'), 'keyPress', { nativeEvent: { key: 'Backspace' } });
  expect(latest.steps).toEqual(['우유', '시럽']);
});
