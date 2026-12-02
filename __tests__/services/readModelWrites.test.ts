import { createEmployee, getEmployees } from '../../lib/services/employees';
import { addWageChange } from '../../lib/services/wageHistory';
import { createCategoryTaxonomy } from '../../lib/services/categoryTaxonomy';
import { changePurchaseType, getPurchaseTypes } from '../../lib/services/purchaseTypes';
import { getRecipes, getRecipeById } from '../../lib/services/recipes';
import { invalidateCachedStore } from '../../lib/services/cacheInvalidation';

const mockRpc = jest.fn();
const mockFrom = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: {
  rpc: (...args: unknown[]) => mockRpc(...args), from: (...args: unknown[]) => mockFrom(...args),
} }));
jest.mock('../../lib/services/cacheInvalidation', () => ({ invalidateCachedStore: jest.fn().mockResolvedValue(undefined) }));

function query(result: { data: unknown; error: unknown }) {
  const builder: Record<string, jest.Mock> = {};
  for (const method of ['select', 'eq', 'in', 'order', 'range', 'limit', 'insert', 'update']) {
    builder[method] = jest.fn().mockReturnValue(builder);
  }
  builder.single = jest.fn().mockResolvedValue(result);
  builder.maybeSingle = jest.fn().mockResolvedValue(result);
  builder.then = jest.fn((resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => Promise.resolve(result).then(resolve, reject));
  return builder;
}
const employeeInput = {
  store_id: 'store', name: '직원', employment_type: 'regular' as const, base_salary: 3000000,
  hourly_wage: null, non_taxable: 200000, joined_at: '2026-10-01', is_probation: false, dependents: 1,
};
const wageInput = {
  storeId: 'store', employeeId: 'employee', effectiveDate: '2026-11-01', baseSalary: 3200000,
  hourlyWage: null, nonTaxable: 200000,
};
const purchaseCategories = createCategoryTaxonomy('purchase_categories', ['식자재'], { table: 'purchases', column: 'category', fallback: '기타' });
beforeEach(() => { mockRpc.mockReset(); mockFrom.mockReset(); jest.mocked(invalidateCachedStore).mockClear(); });

describe('원자적 직원·급여 작성 계약', () => {
  it('직원과 초기 이력을 한 RPC로 생성하고 해당 매장 캐시를 갱신한다', async () => {
    const employee = { id: 'employee', ...employeeInput };
    const rpc = query({ data: employee, error: null });
    mockRpc.mockReturnValue(rpc);
    await expect(createEmployee(employeeInput)).resolves.toEqual(employee);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith('create_employee_with_initial_wage', { p_store_id: 'store', p_employee: employeeInput });
    expect(rpc.single).toHaveBeenCalledTimes(1);
    expect(mockFrom).not.toHaveBeenCalled();
    expect(invalidateCachedStore).toHaveBeenCalledWith('store');
  });
  it('초기 이력 생성 실패를 성공한 직원 생성으로 숨기지 않는다', async () => {
    mockRpc.mockReturnValue(query({ data: null, error: { message: 'initial wage rejected' } }));
    await expect(createEmployee(employeeInput)).rejects.toThrow('initial wage rejected');
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockFrom).not.toHaveBeenCalled();
    expect(invalidateCachedStore).not.toHaveBeenCalled();
  });
  it('적용일과 금액을 한 RPC로 전달하고 클라이언트에서 현재 급여를 따로 덮어쓰지 않는다', async () => {
    const history = { id: 'history', employee_id: 'employee', effective_date: wageInput.effectiveDate };
    mockRpc.mockReturnValue(query({ data: history, error: null }));
    await expect(addWageChange(wageInput)).resolves.toEqual(history);
    expect(mockRpc).toHaveBeenCalledWith('add_employee_wage_change', {
      p_employee_id: 'employee', p_effective_date: '2026-11-01', p_base_salary: 3200000,
      p_hourly_wage: null, p_non_taxable: 200000, p_memo: null,
    });
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockFrom).not.toHaveBeenCalled();
    expect(invalidateCachedStore).toHaveBeenCalledWith('store');
  });
  it('급여 이력 쓰기 실패는 호출자에게 전달하고 캐시를 성공 처리하지 않는다', async () => {
    mockRpc.mockReturnValue(query({ data: null, error: { message: 'EMPLOYEE_FORBIDDEN' } }));
    await expect(addWageChange(wageInput)).rejects.toThrow('EMPLOYEE_FORBIDDEN');
    expect(mockFrom).not.toHaveBeenCalled();
    expect(invalidateCachedStore).not.toHaveBeenCalled();
  });
});

describe('정규화 분류 서비스', () => {
  it('매장·도메인·활성 상태로 조회하고 빈 목록을 기본값으로 되살리지 않는다', async () => {
    const read = query({ data: [], error: null });
    mockFrom.mockReturnValue(read);
    await expect(purchaseCategories.getCategories('store')).resolves.toEqual([]);
    expect(mockFrom).toHaveBeenCalledWith('store_taxonomies');
    expect(read.eq).toHaveBeenCalledWith('store_id', 'store');
    expect(read.eq).toHaveBeenCalledWith('domain', 'purchase');
    expect(read.eq).toHaveBeenCalledWith('is_active', true);
  });
  it.each(['rename', 'remove'] as const)('%s은 오래된 화면 목록을 다시 저장하지 않고 한 RPC로 처리한다', async action => {
    mockRpc.mockResolvedValue({ data: ['변경'], error: null });
    if (action === 'rename') await purchaseCategories.renameCategory('store', '식자재', '식품', ['오래된 목록']);
    else await purchaseCategories.removeCategory('store', '식자재', ['오래된 목록']);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith('change_store_taxonomy', {
      p_store_id: 'store', p_domain: 'purchase', p_action: action, p_old_name: '식자재',
      p_new_name: action === 'rename' ? '식품' : '기타',
    });
    expect(mockFrom).not.toHaveBeenCalled();
    expect(invalidateCachedStore).toHaveBeenCalledWith('store');
  });
  it.each(['rename', 'remove'] as const)('%s 실패를 삼키지 않는다', async action => {
    const error = { message: 'TAXONOMY_CHANGED' };
    mockRpc.mockResolvedValue({ data: null, error });
    const operation = action === 'rename'
      ? purchaseCategories.renameCategory('store', '식자재', '식품', [])
      : purchaseCategories.removeCategory('store', '식자재', []);
    await expect(operation).rejects.toEqual(error);
    expect(invalidateCachedStore).not.toHaveBeenCalled();
  });
  it('조회 실패를 빈 목록으로 숨기지 않는다', async () => {
    const error = { message: 'read failed' };
    mockFrom.mockReturnValue(query({ data: null, error }));
    await expect(purchaseCategories.getCategories('store')).rejects.toEqual(error);
  });
  it('매입 유형도 같은 도메인 RPC를 사용하며 입력을 정리한다', async () => {
    mockRpc.mockResolvedValue({ data: ['직접매입'], error: null });
    await expect(changePurchaseType('store', '수기', ' 직접매입 ')).resolves.toEqual(['직접매입']);
    expect(mockRpc).toHaveBeenCalledWith('change_store_taxonomy', {
      p_store_id: 'store', p_domain: 'purchase_type', p_old_name: '수기', p_new_name: '직접매입', p_action: 'rename',
    });
    expect(mockFrom).not.toHaveBeenCalled();
  });
  it('매입 유형 조회 권한 오류도 기본 목록으로 바꾸지 않는다', async () => {
    const error = { message: 'forbidden' };
    mockFrom.mockReturnValue(query({ data: null, error }));
    await expect(getPurchaseTypes('store')).rejects.toEqual(error);
  });
});

const recipe = { id: 'recipe', store_id: 'store', name: '음식', selling_price: 10000, cost: 1, margin_rate: 99.99, recipe_ingredients: [] };
describe('레시피 원가는 사장·점장 전용 함수로만 받는다(20261202190000)', () => {
  function mockRecipes(rows: unknown, costs: unknown, error: unknown = null) {
    const recipeQuery = query({ data: rows, error: null });
    mockFrom.mockImplementation(table => {
      if (table === 'recipes') return recipeQuery;
      throw new Error(`Unexpected table: ${table}`);
    });
    mockRpc.mockImplementation((name: string) => {
      if (name === 'get_recipe_costs') return Promise.resolve({ data: costs, error });
      throw new Error(`Unexpected rpc: ${name}`);
    });
    return { recipeQuery };
  }
  it('표에서는 원가 칸을 읽지 않는다(select * 금지)', async () => {
    const { recipeQuery } = mockRecipes([recipe], []);
    await getRecipes('store');
    const columns = String(recipeQuery.select.mock.calls[0][0]);
    // 레시피·재료 표는 칸 이름으로(재료 줄 표 recipe_ingredients(*)에는 원가 칸이 없다)
    expect(columns).not.toMatch(/^\*|ingredients\(\*\)/);
    expect(columns).not.toMatch(/\bcost\b|margin_rate|last_price/);
    expect(columns).toContain('selling_price');
  });
  it('사장·점장이 아니면 원가 함수를 부르지 않고 원가를 모름으로 둔다(저장된 옛 원가도 쓰지 않음)', async () => {
    mockRecipes([recipe], []);
    const rows = await getRecipes('store');
    expect(rows).toEqual([{ ...recipe, cost: null, margin_rate: null }]);
    expect(mockRpc).not.toHaveBeenCalled();
    mockRecipes(recipe, []);
    await expect(getRecipeById('recipe')).resolves.toMatchObject({ cost: null, margin_rate: null });
    expect(mockRpc).not.toHaveBeenCalled();
  });
  it('목록에서 오래된 저장 원가 대신 함수의 최신 원가와 마진을 사용한다', async () => {
    mockRecipes([recipe], [{ recipe_id: 'recipe', cost: 2500, margin_rate: 75 }]);
    const rows = await getRecipes('store', undefined, 20, true);
    expect(rows).toEqual([{ ...recipe, cost: 2500, margin_rate: 75 }]);
    expect(mockRpc).toHaveBeenCalledWith('get_recipe_costs', { p_recipe_ids: ['recipe'] });
  });
  it('미확인 단가와 확인된 0원 레시피를 같은 목록에서 구분한다', async () => {
    mockRecipes([recipe, { ...recipe, id: 'zero' }], [
      { recipe_id: 'recipe', cost: null, margin_rate: null },
      { recipe_id: 'zero', cost: 0, margin_rate: 100 },
    ]);
    const rows = await getRecipes('store', undefined, 20, true);
    expect(rows.map(({ cost, margin_rate }) => [cost, margin_rate])).toEqual([[null, null], [0, 100]]);
    mockRecipes(recipe, [{ recipe_id: 'recipe', cost: null, margin_rate: null }]);
    await expect(getRecipeById('recipe', { includeCost: true })).resolves.toMatchObject({ cost: null, margin_rate: null });
  });
  it('상세에서도 목록과 같은 원가를 사용한다', async () => {
    mockRecipes(recipe, [{ recipe_id: 'recipe', cost: 2500, margin_rate: 75 }]);
    await expect(getRecipeById('recipe', { includeCost: true })).resolves.toEqual({ ...recipe, cost: 2500, margin_rate: 75 });
  });
  it.each(['list', 'detail'] as const)('%s에서 원가 행이 없으면 오래된 원가를 표시하지 않는다', async mode => {
    mockRecipes(mode === 'list' ? [recipe] : recipe, []);
    await expect(mode === 'list' ? getRecipes('store', undefined, 20, true) : getRecipeById('recipe', { includeCost: true })).rejects.toBeTruthy();
  });
  it.each(['list', 'detail'] as const)('%s에서 원가 조회 실패를 성공한 조회로 반환하지 않는다', async mode => {
    mockRecipes(mode === 'list' ? [recipe] : recipe, null, { message: 'recipe cost unavailable' });
    await expect(mode === 'list' ? getRecipes('store', undefined, 20, true) : getRecipeById('recipe', { includeCost: true })).rejects.toBeTruthy();
  });
  it('SQL 적용 전(함수 없음)에만 예전 원가 뷰로 받고, 권한 거절은 우회하지 않는다', async () => {
    const recipeQuery = query({ data: [recipe], error: null });
    const viewQuery = query({ data: [{ recipe_id: 'recipe', cost: 2500, margin_rate: 75 }], error: null });
    mockFrom.mockImplementation(table => (table === 'recipes' ? recipeQuery : table === 'recipe_costs' ? viewQuery : null));
    mockRpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.get_recipe_costs' } });
    await expect(getRecipes('store', undefined, 20, true)).resolves.toEqual([{ ...recipe, cost: 2500, margin_rate: 75 }]);
    mockFrom.mockClear();
    mockRpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied' } });
    await expect(getRecipes('store', undefined, 20, true)).rejects.toBeTruthy();
    expect(mockFrom).not.toHaveBeenCalledWith('recipe_costs');
  });
  it('레시피가 없는 매장은 불필요한 원가 조회 없이 빈 목록을 반환한다', async () => {
    mockRecipes([], []);
    await expect(getRecipes('store', undefined, 20, true)).resolves.toEqual([]);
    expect(mockRpc).not.toHaveBeenCalled();
  });
});


describe('현재 적용 급여 View', () => {
  const employee = { id: 'employee', ...employeeInput };
  function mockEmployeeWages(data: unknown, error: unknown = null) {
    const employeeRead = query({ data: [employee], error: null });
    const wageRead = query({ data, error });
    mockFrom.mockImplementation(table => {
      if (table === 'employees') return employeeRead;
      if (table === 'current_employee_wages') return wageRead;
      throw new Error(`Unexpected table: ${table}`);
    });
    return wageRead;
  }
  it('LEFT JOIN의 NULL 이력 행은 기존 급여를 0원으로 바꾸지 않고 누락 상태를 표시한다', async () => {
    mockEmployeeWages([{ employee_id: 'employee', wage_history_id: null, effective_date: null, base_salary: null, hourly_wage: null, non_taxable: null }]);
    await expect(getEmployees('store')).resolves.toEqual([{ ...employee, wage_history_missing: true }]);
  });
  it('실제 적용 이력의 금액을 사용하고 매장 범위로 제한한다', async () => {
    const wageRead = mockEmployeeWages([{ employee_id: 'employee', wage_history_id: 'history', effective_date: '2026-10-01', base_salary: '3200000', hourly_wage: null, non_taxable: '100000' }]);
    await expect(getEmployees('store')).resolves.toEqual([{ ...employee, base_salary: 3200000, hourly_wage: null, non_taxable: 100000, wage_effective_date: '2026-10-01', wage_history_missing: false }]);
    expect(wageRead.eq).toHaveBeenCalledWith('store_id', 'store');
  });
  it('직원 목록을 기다리지 않고 급여 View를 동시에 조회한다', async () => {
    let release!: () => void;
    const employeeRead = query({ data: [employee], error: null });
    employeeRead.then = jest.fn((resolve: (value: unknown) => unknown) => new Promise(done => { release = () => done(resolve({ data: [employee], error: null })); }));
    const wageRead = query({ data: [], error: null });
    mockFrom.mockImplementation(table => table === 'employees' ? employeeRead : wageRead);
    const pending = getEmployees('store');
    await Promise.resolve();
    expect(mockFrom).toHaveBeenCalledWith('current_employee_wages');
    release();
    await expect(pending).resolves.toEqual([{ ...employee, wage_history_missing: true }]);
  });
  it('다른 직원의 급여 행은 결과에 섞지 않는다', async () => {
    mockEmployeeWages([{ employee_id: 'retired', wage_history_id: 'h', effective_date: '2026-10-01', base_salary: '1', hourly_wage: null, non_taxable: '0' }]);
    await expect(getEmployees('store')).resolves.toEqual([{ ...employee, wage_history_missing: true }]);
  });
  it('View 권한·조회 오류를 기존 직원 조건으로 숨기지 않는다', async () => {
    const error = { message: 'wages view failed' };
    mockEmployeeWages(null, error);
    await expect(getEmployees('store')).rejects.toEqual(error);
  });
});
