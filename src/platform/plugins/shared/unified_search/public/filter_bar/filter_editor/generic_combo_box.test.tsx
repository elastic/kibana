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
import { EMPTY_LABEL } from '@kbn/field-formats-common';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GenericComboBox } from './generic_combo_box';
import { getValueDisplayLabel, getValueOptionClassName } from './value_display_label';

describe('empty filter values', () => {
  it('displays an empty suggestion and preserves its value', async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(
      <EuiProvider>
        <GenericComboBox
          aria-label="Filter value"
          options={['', 'css']}
          selectedOptions={[]}
          getLabel={(value: string) => value}
          getDisplayLabel={getValueDisplayLabel}
          getOptionClassName={getValueOptionClassName}
          onChange={onChange}
        />
      </EuiProvider>
    );

    await user.click(screen.getByRole('combobox'));
    await screen.findByRole('option', { name: EMPTY_LABEL });
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith(['']);
  });

  it('distinguishes an empty value from a literal matching its display label', async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(
      <EuiProvider>
        <GenericComboBox
          aria-label="Filter value"
          options={['', EMPTY_LABEL]}
          selectedOptions={[]}
          getLabel={(value: string) => value}
          getDisplayLabel={getValueDisplayLabel}
          getOptionClassName={getValueOptionClassName}
          onChange={onChange}
        />
      </EuiProvider>
    );

    await user.click(screen.getByRole('combobox'));
    const options = within(screen.getByRole('listbox')).getAllByRole('option');
    expect(getComputedStyle(options[0]).fontStyle).toBe('italic');
    expect(getComputedStyle(options[1]).fontStyle).not.toBe('italic');
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith([EMPTY_LABEL]);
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

    expect(screen.getByRole('combobox')).toHaveProperty('value', EMPTY_LABEL);
  });

  it('retains search highlighting for ordinary suggestions', async () => {
    const user = userEvent.setup();
    render(
      <EuiProvider>
        <GenericComboBox
          aria-label="Filter value"
          options={['', 'css']}
          selectedOptions={[]}
          getLabel={(value: string) => value}
          getDisplayLabel={getValueDisplayLabel}
          getOptionClassName={getValueOptionClassName}
          truncationProps={{ truncation: 'middle' }}
          onChange={jest.fn()}
        />
      </EuiProvider>
    );

    await user.type(screen.getByRole('combobox'), 'cs');
    const option = await screen.findByRole('option', { name: /cs/ });
    expect(option.querySelector('mark')).not.toBeNull();
  });

  it('preserves selected objects without a custom display label', async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    const option = { name: 'extension' };
    render(
      <EuiProvider>
        <GenericComboBox
          aria-label="Field"
          options={[option]}
          selectedOptions={[]}
          getLabel={(value: typeof option) => value.name}
          onChange={onChange}
        />
      </EuiProvider>
    );

    await user.click(screen.getByRole('combobox'));
    await screen.findByRole('option', { name: 'extension' });
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith([option]);
  });
});
