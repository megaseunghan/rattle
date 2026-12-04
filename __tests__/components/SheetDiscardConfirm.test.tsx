/**
 * 입력 시트 닫기 확인(UX 검토 2·3번, 2026-12-04): 적던 내용이 있으면 '적은 내용을 버릴까요?'를 묻고,
 * 아무것도 안 적었거나 저장 중이면 바로 닫는다. 비용·고정비는 ExpensesScreen·RecurringFixedExpensesPanel 테스트에 있다.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { DeductionSheet, type DeductionEditTarget } from '../../lib/components/payroll-close/CloseSheets';
import { QuickIngredientSheet } from '../../lib/components/purchase/QuickIngredientSheet';
import { CategoryManageModal } from '../../lib/components/CategoryManageModal';
import { RecipeCategorySheet } from '../../lib/components/recipe/RecipeManageSheets';
import { BulkCategoryModal } from '../../lib/components/BulkCategoryModal';

jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }), SafeAreaView: View };
});
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
const mockSheetModalProps = jest.fn();
jest.mock('../../lib/components/ui/SheetModal', () => ({
  SheetModal: (props: { visible: boolean; children: unknown; onRequestClose: () => void }) => { mockSheetModalProps(props); return props.visible ? props.children : null; },
}));

type Button = { text: string; onPress?: () => void };
let alert: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {}); });
afterEach(() => jest.restoreAllMocks());
const lastAlert = () => alert.mock.calls.at(-1) as [string, string, Button[]];
const androidBack = () => act(() => { mockSheetModalProps.mock.lastCall[0].onRequestClose(); });

describe('급여 마감 공제 고치기 시트', () => {
  const target: DeductionEditTarget = { payrollId: 'p1', name: '김가상', label: '소득세', saved: 1000, expected: 1000, max: 100_000, settled: false };

  it('금액을 바꾸지 않았으면 닫기·덮개·뒤로 모두 바로 닫는다', () => {
    const onClose = jest.fn();
    render(<DeductionSheet target={target} saving={false} onClose={onClose} onSave={jest.fn()} />);
    fireEvent.press(screen.getByText('닫기'));
    androidBack();
    expect(alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('금액을 바꿨으면 아래 닫기 버튼·덮개·Android 뒤로 모두 먼저 묻는다', () => {
    const onClose = jest.fn();
    render(<DeductionSheet target={target} saving={false} onClose={onClose} onSave={jest.fn()} />);
    fireEvent.changeText(screen.getByLabelText('소득세 금액'), '2,000');
    fireEvent.press(screen.getByText('닫기'));
    fireEvent.press(screen.getAllByRole('button', { name: '닫기' })[0]);
    androidBack();
    expect(alert).toHaveBeenCalledTimes(3);
    const [title, , buttons] = lastAlert();
    expect(title).toBe('적은 내용을 버릴까요?');
    expect(buttons.map(b => b.text)).toEqual(['계속 적기', '버리기']);
    expect(onClose).not.toHaveBeenCalled();
    act(() => { buttons[1].onPress?.(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('저장하는 중에는 묻지 않는다(닫아도 저장은 이어진다)', () => {
    const onClose = jest.fn();
    const view = render(<DeductionSheet target={target} saving={false} onClose={onClose} onSave={jest.fn()} />);
    fireEvent.changeText(screen.getByLabelText('소득세 금액'), '2,000');
    view.rerender(<DeductionSheet target={target} saving onClose={onClose} onSave={jest.fn()} />);
    androidBack();
    expect(alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('닫았다가 다른 사람 공제를 열면 앞에서 적던 표시가 남지 않는다', () => {
    const onClose = jest.fn();
    const view = render(<DeductionSheet target={target} saving={false} onClose={onClose} onSave={jest.fn()} />);
    fireEvent.changeText(screen.getByLabelText('소득세 금액'), '2,000');
    view.rerender(<DeductionSheet target={null} saving={false} onClose={onClose} onSave={jest.fn()} />);
    view.rerender(<DeductionSheet target={{ ...target, payrollId: 'p2', name: '이가상' }} saving={false} onClose={onClose} onSave={jest.fn()} />);
    androidBack();
    expect(alert).not.toHaveBeenCalled();
  });
});

describe('매입 새 품목 등록 시트', () => {
  const base = { visible: true, initialName: '삼겹살', categories: ['식자재', '비품'], adding: false, onSubmit: jest.fn() };

  it('처음 값 그대로면 취소에 묻지 않는다', () => {
    const onCancel = jest.fn();
    render(<QuickIngredientSheet {...base} onCancel={onCancel} />);
    fireEvent.press(screen.getByText('취소'));
    expect(alert).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('이름을 고쳤으면 취소·뒤로에 묻고 버리기를 골라야 닫는다', () => {
    const onCancel = jest.fn();
    render(<QuickIngredientSheet {...base} onCancel={onCancel} />);
    fireEvent.changeText(screen.getByLabelText('품목명'), '목살');
    fireEvent.press(screen.getByText('취소'));
    androidBack();
    expect(alert).toHaveBeenCalledTimes(2);
    expect(lastAlert()[0]).toBe('적은 내용을 버릴까요?');
    expect(onCancel).not.toHaveBeenCalled();
    act(() => { lastAlert()[2][1].onPress?.(); });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe('카테고리 관리 시트', () => {
  const base = { visible: true, title: '재고 카테고리', removeConfirmHint: '', categories: ['식자재'], loading: false,
    add: jest.fn().mockResolvedValue(undefined), rename: jest.fn().mockResolvedValue(undefined) };

  it('새 이름을 적던 중이면 완료·덮개 누르기에 묻는다', () => {
    const onClose = jest.fn();
    render(<CategoryManageModal {...base} onClose={onClose} />);
    fireEvent.changeText(screen.getByLabelText('새 카테고리 이름'), '음료');
    fireEvent.press(screen.getByText('완료'));
    // 시트가 accessibilityViewIsModal이라 덮개는 접근성 트리에서 숨는다(손가락으로는 눌린다).
    fireEvent.press(screen.getByLabelText('닫기', { includeHiddenElements: true }));
    expect(alert).toHaveBeenCalledTimes(2);
    expect(lastAlert()[0]).toBe('적은 내용을 버릴까요?');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('적던 이름이 없으면 바로 닫는다', () => {
    const onClose = jest.fn();
    render(<CategoryManageModal {...base} onClose={onClose} />);
    fireEvent.press(screen.getByText('완료'));
    expect(alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('레시피 카테고리 정리 시트', () => {
  const base = { visible: true, categories: ['음료'], countOf: () => 1, unclassifiedCount: 0, loadingUnclassified: false,
    onDismiss: jest.fn(), onOpenUnclassified: jest.fn(), onRename: jest.fn().mockResolvedValue(undefined), onRemove: jest.fn() };

  it('이름을 바꾸던 중이면 닫기에 묻고, 그대로면 바로 닫는다', () => {
    const onClose = jest.fn();
    render(<RecipeCategorySheet {...base} onClose={onClose} />);
    fireEvent.press(screen.getByLabelText('음료 이름 바꾸기'));
    fireEvent.press(screen.getAllByRole('button', { name: '닫기' })[1]);
    expect(alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('새 이름을 적었으면 닫기 전에 묻는다', () => {
    const onClose = jest.fn();
    render(<RecipeCategorySheet {...base} onClose={onClose} />);
    fireEvent.press(screen.getByLabelText('음료 이름 바꾸기'));
    fireEvent.changeText(screen.getByLabelText('음료 새 이름'), '커피');
    fireEvent.press(screen.getAllByRole('button', { name: '닫기' })[1]);
    expect(lastAlert()[0]).toBe('적은 내용을 버릴까요?');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('바깥에서 닫혔다가 다시 열면(매장 전환 등) 고치던 이름이 남지 않고 묻지도 않는다', () => {
    const onClose = jest.fn();
    const view = render(<RecipeCategorySheet {...base} onClose={onClose} />);
    fireEvent.press(screen.getByLabelText('음료 이름 바꾸기'));
    fireEvent.changeText(screen.getByLabelText('음료 새 이름'), '커피');
    view.rerender(<RecipeCategorySheet {...base} visible={false} onClose={onClose} />);
    view.rerender(<RecipeCategorySheet {...base} onClose={onClose} />);
    expect(screen.queryByLabelText('음료 새 이름')).toBeNull();
    fireEvent.press(screen.getAllByRole('button', { name: '닫기' })[1]);
    expect(alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('이름을 바꾸던 중에 미분류로 넘어가면 먼저 묻는다', () => {
    const onOpenUnclassified = jest.fn();
    render(<RecipeCategorySheet {...base} unclassifiedCount={2} onOpenUnclassified={onOpenUnclassified} onClose={jest.fn()} />);
    fireEvent.press(screen.getByLabelText('음료 이름 바꾸기'));
    fireEvent.changeText(screen.getByLabelText('음료 새 이름'), '커피');
    fireEvent.press(screen.getByText('미분류 2개'));
    expect(lastAlert()[0]).toBe('적은 내용을 버릴까요?');
    expect(onOpenUnclassified).not.toHaveBeenCalled();
    act(() => { lastAlert()[2][1].onPress?.(); });
    expect(onOpenUnclassified).toHaveBeenCalledTimes(1);
  });
});

describe('미분류 일괄 수정 시트', () => {
  const base = { visible: true, items: [{ id: 'a', name: '라떼' }], categories: ['음료'], onConfirm: jest.fn() };

  it('아무것도 안 바꿨으면 닫기에 묻지 않는다', () => {
    const onClose = jest.fn();
    render(<BulkCategoryModal {...base} onClose={onClose} />);
    fireEvent.press(screen.getByLabelText('일괄 분류 수정 닫기'));
    expect(alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('카테고리를 골랐으면 닫기에 먼저 묻는다', () => {
    const onClose = jest.fn();
    render(<BulkCategoryModal {...base} onClose={onClose} />);
    fireEvent.press(screen.getByText('음료'));
    fireEvent.press(screen.getByLabelText('일괄 분류 수정 닫기'));
    expect(lastAlert()[0]).toBe('적은 내용을 버릴까요?');
    expect(onClose).not.toHaveBeenCalled();
  });
});
