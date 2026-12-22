/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License, v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { GenericComboBox } from './generic_combo_box';
import { getValueDisplayLabel } from './value_display_label';

describe('empty filter values', () => {
  it.each(['light', 'dark'] as const)(
    'displays an empty suggestion in %s mode and preserves its value',
    async (colorMode) => {
      const onChange = jest.fn();
      render(
        <EuiProvider colorMode={colorMode}>
          <GenericComboBox
            aria-label="Filter value"
            options={['', 'css']}
            selectedOptions={[]}
            getLabel={(value: string) => value}
            getDisplayLabel={getValueDisplayLabel}
            onChange={onChange}
          />
        </EuiProvider>
      );

      await act(async () => {
        fireEvent.focus(screen.getByRole('combobox'));
      });
      await act(async () => {
        fireEvent.click(screen.getByText('(null)'));
      });
      expect(onChange).toHaveBeenCalledWith(['']);
    }
  );

  it('keeps an empty value distinct from a literal matching its display label', async () => {
    const onChange = jest.fn();
    render(
      <EuiProvider>
        <GenericComboBox
          aria-label="Filter value"
          options={['', '(null)']}
          selectedOptions={['']}
          getLabel={(value: string) => value}
          getDisplayLabel={getValueDisplayLabel}
          onChange={onChange}
        />
      </EuiProvider>
    );

    await act(async () => {
      fireEvent.focus(screen.getByRole('combobox'));
    });
    const listbox = screen.getByRole('listbox');
    await act(async () => {
      fireEvent.click(within(listbox).getByText('(null)'));
    });
    expect(onChange).toHaveBeenCalledWith(['', '(null)']);
  });

  it('displays a selected empty string in the single-value input', () => {
    render(
      <EuiProvider>
        <GenericComboBox
          aria-label="Filter value"
          options={['']}
          selectedOptions={['']}
          getLabel={(value: string) => value}
          getDisplayLabel={getValueDisplayLabel}
          onChange={jest.fn()}
          singleSelection={{ asPlainText: true }}
        />
      </EuiProvider>
    );

    expect(screen.getByRole('combobox')).toHaveProperty('value', '(null)');
  });
});
