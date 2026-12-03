import { applyStepText, mergeWithPrevious, removeStepAt, splitStepAt, MAX_STEPS, MAX_STEP_LENGTH } from '../../lib/utils/recipeSteps';

describe('만드는 법 엔터로 다음 단계 (RQ-27)', () => {
  test('끝에서 엔터 → 바로 아래 빈 단계로 넘어간다', () => {
    expect(splitStepAt(['얼음을 채워요'], 0)).toEqual({ steps: ['얼음을 채워요', ''], focus: 1, caret: 0 });
    expect(splitStepAt(['얼음', '우유'], 0, 2)).toEqual({ steps: ['얼음', '', '우유'], focus: 1, caret: 0 });
  });

  test('가운데에서 엔터 → 커서 뒤 글이 다음 단계로', () => {
    expect(splitStepAt(['얼음을 채우고 우유를 부어요'], 0, 7)).toEqual({ steps: ['얼음을 채우고', '우유를 부어요'], focus: 1, caret: 0 });
  });

  test('빈 칸·맨 앞 엔터, 20단계가 차면 그대로', () => {
    expect(splitStepAt([''], 0)).toEqual({ steps: [''], focus: null });
    expect(splitStepAt(['  '], 0)).toEqual({ steps: ['  '], focus: null });
    expect(splitStepAt(['얼음'], 0, 0)).toEqual({ steps: ['얼음'], focus: null });
    const full = Array.from({ length: MAX_STEPS }, (_, i) => `단계 ${i + 1}`);
    expect(splitStepAt(full, MAX_STEPS - 1)).toEqual({ steps: full, focus: null });
  });
});

describe('맨 앞에서 지우기 → 앞 단계로', () => {
  test('빈 칸은 없애고 앞 단계로 간다', () => {
    expect(mergeWithPrevious(['얼음', ''], 1)).toEqual({ steps: ['얼음'], focus: 0, caret: 2 });
  });

  test('글이 있으면 앞 단계 끝에 이어 붙인다', () => {
    expect(mergeWithPrevious(['얼음을 채우고', '우유를 부어요', '저어요'], 1)).toEqual({ steps: ['얼음을 채우고 우유를 부어요', '저어요'], focus: 0, caret: 8 });
    expect(mergeWithPrevious(['', '우유'], 1)).toEqual({ steps: ['우유'], focus: 0, caret: 0 });
  });

  test('첫 단계, 합치면 300자가 넘으면 그대로', () => {
    expect(mergeWithPrevious(['얼음'], 0)).toEqual({ steps: ['얼음'], focus: null });
    const long = 'ㄱ'.repeat(MAX_STEP_LENGTH - 2);
    expect(mergeWithPrevious([long, '우유'], 1)).toEqual({ steps: [long, '우유'], focus: null });
  });
});

describe('글 입력·여러 줄 붙여넣기', () => {
  test('줄바꿈 없으면 그 단계만 바꾸고 300자로 자른다', () => {
    expect(applyStepText(['얼음', '우유'], 1, '우유 200ml')).toEqual({ steps: ['얼음', '우유 200ml'], focus: null });
    expect(applyStepText([''], 0, 'ㄱ'.repeat(400)).steps[0]).toHaveLength(MAX_STEP_LENGTH);
  });

  test('여러 줄은 줄마다 단계로(빈 줄 빼고), 마지막 줄로 포커스', () => {
    expect(applyStepText(['얼음', '', '저어요'], 1, '샷을 부어요\n\n우유를 부어요\r\n')).toEqual({
      steps: ['얼음', '샷을 부어요', '우유를 부어요', '저어요'], focus: 2, caret: 7,
    });
  });

  test('20단계를 넘으면 남는 줄은 마지막 칸에 이어 붙인다', () => {
    const lines = Array.from({ length: 25 }, (_, i) => `줄${i + 1}`).join('\n');
    const result = applyStepText([''], 0, lines);
    expect(result.steps).toHaveLength(MAX_STEPS);
    expect(result.steps[MAX_STEPS - 1]).toBe('줄20 줄21 줄22 줄23 줄24 줄25');
    expect(result.focus).toBe(MAX_STEPS - 1);
  });

  test('빈 줄만 붙여넣으면 빈 칸 하나', () => {
    expect(applyStepText(['얼음', ''], 1, '\n\n')).toEqual({ steps: ['얼음', ''], focus: 1, caret: 0 });
  });
});

describe('✕로 빼기', () => {
  test('하나도 안 남으면 빈 칸 하나', () => {
    expect(removeStepAt(['얼음'], 0)).toEqual({ steps: [''], focus: null });
    expect(removeStepAt(['얼음', '우유'], 0)).toEqual({ steps: ['우유'], focus: null });
  });
});
