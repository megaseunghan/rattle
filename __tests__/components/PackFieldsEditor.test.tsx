import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { PackAmountHint } from '../../lib/components/stock/PackFieldsEditor';

const pack = { size: 1000, label: '팩' as const };

it("남은 양은 뜯은 묶음을 뺀 정수 묶음으로 보인다('= 18팩')", () => {
  render(<PackAmountHint pack={pack} text="18500" kind="current" />);
  expect(screen.getByText('= 18팩')).toBeTruthy();
});

it('기준은 묶음의 정수배일 때만 묶음으로 보인다', () => {
  const view = render(<PackAmountHint pack={pack} text="4000" kind="min" />);
  expect(screen.getByText('= 4팩')).toBeTruthy();
  view.rerender(<PackAmountHint pack={pack} text="1500" kind="min" />);
  expect(screen.queryByText(/= /)).toBeNull();
});

it('묶음이 없거나 숫자가 아니면 숨긴다', () => {
  const view = render(<PackAmountHint pack={null} text="18500" kind="current" />);
  expect(screen.queryByText(/= /)).toBeNull();
  view.rerender(<PackAmountHint pack={pack} text="abc" kind="current" />);
  expect(screen.queryByText(/= /)).toBeNull();
});
