/**
 * 레시피 '만드는 법' 단계 편집(2026-12-03 RQ-27 확정): 단계마다 칸, 엔터 → 다음 칸, 빈 칸 앞에서 지우기 → 앞 단계로,
 * 여러 줄 붙여넣기 → 줄마다 단계. '+ 단계 추가하기' 버튼은 두지 않는다. 화면과 떼어 검사한다.
 */
export const MAX_STEPS = 20;
export const MAX_STEP_LENGTH = 300;

export interface StepEdit {
  steps: string[];
  /** 다음에 포커스할 단계 번호(0부터). null이면 그대로 둔다. */
  focus: number | null;
  /** 포커스할 칸의 커서 위치(focus가 있을 때만) */
  caret?: number;
}

const unchanged = (steps: string[]): StepEdit => ({ steps, focus: null });

/**
 * 엔터: 커서 앞은 그 단계에 남기고 뒤는 바로 아래 새 단계로. 커서 위치를 모르면 끝으로 본다.
 * 그 단계가 비었으면(빈 칸에서 엔터) 새 단계를 만들지 않는다. 20단계가 차면 그대로.
 */
export function splitStepAt(steps: readonly string[], index: number, caret?: number | null): StepEdit {
  const current = steps[index];
  if (current === undefined) return unchanged([...steps]);
  if (!current.trim() || steps.length >= MAX_STEPS) return unchanged([...steps]);
  const at = caret == null ? current.length : Math.max(0, Math.min(caret, current.length));
  const before = current.slice(0, at).trimEnd();
  const after = current.slice(at).trimStart();
  if (!before) return unchanged([...steps]);
  const next = [...steps.slice(0, index), before, after, ...steps.slice(index + 1)];
  return { steps: next, focus: index + 1, caret: 0 };
}

/** 맨 앞에서 지우기: 이 단계 글을 앞 단계 끝에 붙이고 이 칸을 없앤다. 첫 단계면 그대로. 붙인 글이 길면 받지 않는다. */
export function mergeWithPrevious(steps: readonly string[], index: number): StepEdit {
  if (index <= 0 || index >= steps.length) return unchanged([...steps]);
  const previous = steps[index - 1];
  const current = steps[index];
  const head = current.trim() ? `${previous.trimEnd()}${previous.trim() ? ' ' : ''}` : previous;
  const joined = current.trim() ? `${head}${current.trimStart()}` : previous;
  if (joined.length > MAX_STEP_LENGTH) return unchanged([...steps]);
  // 커서는 이어 붙인 자리(앞 단계 글 끝)에 둔다.
  return { steps: [...steps.slice(0, index - 1), joined, ...steps.slice(index + 1)], focus: index - 1, caret: head.length };
}

/**
 * 글이 바뀔 때. 줄바꿈이 섞여 오면(여러 줄 붙여넣기) 줄마다 단계로 나눈다(빈 줄은 뺀다).
 * 20단계를 넘으면 남는 줄들은 마지막 칸에 한 줄로 이어 붙인다. 한 칸은 300자까지라 그보다 긴 글은 잘린다.
 */
export function applyStepText(steps: readonly string[], index: number, text: string): StepEdit {
  if (index < 0 || index >= steps.length) return unchanged([...steps]);
  if (!/[\r\n]/.test(text)) {
    // 입력칸 maxLength를 쓰면 여러 줄 붙여넣기가 나누기 전에 잘리므로 여기서 300자로 자른다.
    const clippedText = text.slice(0, MAX_STEP_LENGTH);
    return { steps: steps.map((step, i) => (i === index ? clippedText : step)), focus: null };
  }
  const lines = text.split(/\r\n|\r|\n/).map(line => line.trim()).filter(Boolean);
  const parts = lines.length ? lines : [''];
  const room = MAX_STEPS - (steps.length - 1);
  const fitted = parts.length <= room
    ? parts
    : [...parts.slice(0, room - 1), parts.slice(room - 1).join(' ')];
  const clipped = fitted.map(part => part.slice(0, MAX_STEP_LENGTH));
  const next = [...steps.slice(0, index), ...clipped, ...steps.slice(index + 1)];
  return { steps: next, focus: index + clipped.length - 1, caret: clipped[clipped.length - 1].length };
}

/** ✕로 단계 빼기. 하나도 안 남으면 빈 칸 하나. */
export function removeStepAt(steps: readonly string[], index: number): StepEdit {
  if (index < 0 || index >= steps.length) return unchanged([...steps]);
  const next = steps.filter((_, i) => i !== index);
  return { steps: next.length ? next : [''], focus: null };
}
