/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import type { AiIndexBudget } from '../../../../common/dreaming_budget';
import { BudgetSlider, budgetSummaryOf } from './budget_slider';

const renderSlider = ({
  budget = 'normal',
  buildsAnything = true,
  onChange = jest.fn(),
}: { budget?: AiIndexBudget; buildsAnything?: boolean; onChange?: jest.Mock } = {}) => {
  render(
    <I18nProvider>
      <EuiProvider>
        <BudgetSlider budget={budget} onChange={onChange} buildsAnything={buildsAnything} />
      </EuiProvider>
    </I18nProvider>
  );
  return { onChange, range: screen.getByTestId('contextBudgetSliderRange') };
};

const moveTo = (range: HTMLElement, detent: number) =>
  fireEvent.change(range, { target: { value: String(detent) } });

describe('BudgetSlider', () => {
  it('has four detents: Light, Normal, Heavy and Custom', () => {
    renderSlider();

    for (const label of ['Light', 'Normal', 'Heavy', 'Custom']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    const range = screen.getByTestId('contextBudgetSliderRange');
    expect(range).toHaveAttribute('min', '0');
    expect(range).toHaveAttribute('max', '3');
  });

  it.each([
    ['light', '0'],
    ['normal', '1'],
    ['heavy', '2'],
    ['custom', '3'],
  ] as const)('shows %s on detent %s', (budget, detent) => {
    const { range } = renderSlider({ budget });
    expect(range).toHaveValue(detent);
  });

  it.each([
    [0, 'light'],
    [2, 'heavy'],
    [3, 'custom'],
  ] as const)('reports detent %s as %s', (detent, budget) => {
    const { range, onChange } = renderSlider({ budget: 'normal' });

    moveTo(range, detent);

    expect(onChange).toHaveBeenCalledWith(budget);
  });

  it('disables Normal and Heavy while the config builds nothing, and says why', () => {
    const { range, onChange } = renderSlider({ budget: 'light', buildsAnything: false });

    moveTo(range, 1);
    moveTo(range, 2);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('contextBudgetSliderBlockedReason')).toHaveTextContent(
      'at least one fact or entity type'
    );

    moveTo(range, 3);
    expect(onChange).toHaveBeenCalledWith('custom');
  });

  it('shows what the selected tier runs, and nothing for Custom', () => {
    const { unmount } = render(
      <I18nProvider>
        <EuiProvider>
          <BudgetSlider budget="heavy" onChange={jest.fn()} buildsAnything />
        </EuiProvider>
      </I18nProvider>
    );
    expect(screen.getByTestId('contextBudgetSummary')).toHaveTextContent(
      'Maintenance runs every 6h, reviewing 500 unchanged items against 10 similar items each.'
    );
    unmount();

    renderSlider({ budget: 'custom' });
    expect(screen.queryByTestId('contextBudgetSummary')).not.toBeInTheDocument();
  });
});

describe('budgetSummaryOf', () => {
  it('reads each tier from the tier table', () => {
    expect(budgetSummaryOf('light')).toBe(
      'Dreaming and transcript dreaming run every 48h. Relationships are not built. Maintenance is off.'
    );
    expect(budgetSummaryOf('normal')).toContain('every 24h');
    expect(budgetSummaryOf('normal')).toContain('Relationships are built.');
    expect(budgetSummaryOf('normal')).toContain('reviewing 200 unchanged items against 5 similar');
  });
});
