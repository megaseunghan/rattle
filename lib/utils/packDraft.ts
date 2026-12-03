/** S07 묶음 단위 입력 상태(품목 정보·등록 화면). 화면과 떼어 검사한다. */
import type { PackFields } from '../types/stockRecipe';
import { isPackLabel, parsePackSizeInput, type Pack, type PackLabel } from './pack';

export interface PackDraft {
  enabled: boolean;
  label: PackLabel;
  sizeText: string;
}

/** 저장된 품목 → 입력 상태. 묶음이 없으면 꺼진 '팩'. */
export function packDraftOf(item: PackFields | null | undefined): PackDraft {
  const size = item?.pack_size == null ? NaN : Number(item.pack_size);
  if (item && isPackLabel(item.pack_label) && Number.isFinite(size) && size > 0) {
    return { enabled: true, label: item.pack_label, sizeText: String(size) }; // 반올림하지 않는다(0.355L가 0.36으로 바뀌어 저장되지 않게)
  }
  return { enabled: false, label: '팩', sizeText: '' };
}

/** 입력 상태 → 묶음. 꺼져 있으면 null, 켰는데 양이 잘못되면 'invalid'. */
export function packFromDraft(draft: PackDraft): Pack | null | 'invalid' {
  if (!draft.enabled) return null;
  const size = parsePackSizeInput(draft.sizeText);
  return size === null ? 'invalid' : { size, label: draft.label };
}

/**
 * 저장할 묶음 칸. 저장된 값과 같으면 보내지 않는다(SQL 20261203150000 적용 전 서버에 없는 칸을 보내지 않게).
 * 켰는데 양이 잘못되면 'invalid'.
 */
export function packPayload(draft: PackDraft, saved: PackFields | null | undefined): Required<PackFields> | null | 'invalid' {
  const next = packFromDraft(draft);
  if (next === 'invalid') return 'invalid';
  const before = packFromDraft(packDraftOf(saved));
  const same = before === null || before === 'invalid'
    ? next === null
    : next !== null && next.size === before.size && next.label === before.label;
  if (same) return null;
  return next ? { pack_size: next.size, pack_label: next.label } : { pack_size: null, pack_label: null };
}
