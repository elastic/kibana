/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiProvider } from '@elastic/eui';
import type { RenderResult } from '@testing-library/react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BuilderEntry } from '@kbn/securitysolution-list-utils';

import { BuilderEsqlOutputColumnEntryItem } from './entry_esql_output_column';
import type { EsqlOutputColumnOption } from './esql_output_column_option';

const initialEntry = {
  field: '',
  id: 'entry-1',
  operator: 'included',
  type: 'match',
  value: '',
} as BuilderEntry;

const columns: EsqlOutputColumnOption[] = [
  { name: 'risk', supported: true, type: 'keyword' },
  { name: 'count', supported: true, type: 'long' },
  { name: 'ratio', supported: true, type: 'double' },
  { name: 'src', supported: true, type: 'ip' },
  { name: 'location', supported: false, type: 'geo_point' },
  { name: 'nothing', supported: false, type: 'null' },
];

const Harness = ({
  entry = initialEntry,
  ruleResultFields,
  isLoadingRuleResultFields,
  onChange,
  setErrorsExist,
  showLabel = true,
}: {
  entry?: BuilderEntry;
  ruleResultFields?: readonly EsqlOutputColumnOption[];
  isLoadingRuleResultFields?: boolean;
  onChange?: (entry: BuilderEntry, index: number) => void;
  setErrorsExist?: (arg: Record<string, boolean>) => void;
  showLabel?: boolean;
}): JSX.Element => {
  const [current, setCurrent] = useState<BuilderEntry>(entry);
  return (
    <EuiProvider>
      <BuilderEsqlOutputColumnEntryItem
        entry={current}
        entryIndex={0}
        exceptionItemIndex={0}
        showLabel={showLabel}
        ruleResultFields={ruleResultFields}
        isLoadingRuleResultFields={isLoadingRuleResultFields}
        onChange={(updated, index) => {
          setCurrent(updated);
          onChange?.(updated, index);
        }}
        setErrorsExist={setErrorsExist}
      />
      <pre data-test-subj="entryState">{JSON.stringify(current)}</pre>
    </EuiProvider>
  );
};

const getState = (): Record<string, unknown> =>
  JSON.parse(screen.getByTestId('entryState').textContent ?? '{}');

const openOptions = async (testSubj: string): Promise<string[]> => {
  const combo = screen.getByTestId(testSubj);
  await userEvent.click(within(combo).getByTestId('comboBoxToggleListButton'));
  return screen.getAllByRole('option').map((option) => option.textContent ?? '');
};

describe('BuilderEsqlOutputColumnEntryItem', () => {
  it('shows the labels of the columns for the first entry only', () => {
    const { rerender } = render(<Harness />);
    expect(screen.getByText('Field')).toBeInTheDocument();
    expect(screen.getByText('Operator')).toBeInTheDocument();
    expect(screen.getByText('Value')).toBeInTheDocument();

    rerender(<Harness showLabel={false} />);
    expect(screen.queryByText('Field')).toBeNull();
  });

  it('types the field, without suggestions', async () => {
    const onChange = jest.fn();
    render(<Harness onChange={onChange} />);

    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryField'), 'risk');

    expect(getState()).toMatchObject({ field: 'risk' });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ field: 'risk' }), 0);
  });

  it('offers the operators of the end of the query, and no list or nested operator', async () => {
    render(<Harness />);

    expect(await openOptions('exceptionBuilderEsqlEntryOperator')).toEqual([
      'is',
      'is not',
      'is one of',
      'is not one of',
      'matches',
      'does not match',
      'exists',
      'does not exist',
    ]);
  });

  it('has no select for the type of the column, because the rule reads it from the query', () => {
    render(<Harness />);

    expect(screen.queryByTestId('exceptionBuilderEsqlEntryColumnType')).toBeNull();
    expect(screen.queryByText('Column type')).toBeNull();
  });

  it('keeps the value when the operator changes to one of the same shape', async () => {
    render(
      <Harness entry={{ ...initialEntry, field: 'src', value: '10.0.0.1' } as BuilderEntry} />
    );
    await openOptions('exceptionBuilderEsqlEntryOperator');
    await userEvent.click(screen.getByRole('option', { name: 'is not' }));

    expect(getState()).toMatchObject({ operator: 'excluded', type: 'match', value: '10.0.0.1' });
  });

  it('types the value of an is entry', async () => {
    render(<Harness />);

    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryValue'), 'dc-01');

    expect(getState()).toMatchObject({ type: 'match', value: 'dc-01' });
  });

  it('creates the values of an is one of entry, without duplicates', async () => {
    render(<Harness entry={{ ...initialEntry, type: 'match_any', value: [] } as BuilderEntry} />);
    const input = within(screen.getByTestId('exceptionBuilderEsqlEntryValueMatchAny')).getByRole(
      'combobox'
    );

    await userEvent.type(input, 'a{enter}');
    await userEvent.type(input, 'b{enter}');
    await userEvent.type(input, 'a{enter}');

    expect(getState()).toMatchObject({ type: 'match_any', value: ['a', 'b'] });
  });

  it('has no value to enter for an exists entry', () => {
    render(<Harness entry={{ ...initialEntry, type: 'exists' } as BuilderEntry} />);

    expect(screen.getByTestId('exceptionBuilderEsqlEntryValueExists')).toBeDisabled();
  });

  it('keeps the field when the operator changes', async () => {
    render(<Harness entry={{ ...initialEntry, field: 'risk' } as BuilderEntry} />);
    fireEvent.change(screen.getByTestId('exceptionBuilderEsqlEntryField'), {
      target: { value: 'risk.level' },
    });
    await openOptions('exceptionBuilderEsqlEntryOperator');
    await userEvent.click(screen.getByRole('option', { name: 'is not' }));

    expect(getState()).toMatchObject({ field: 'risk.level', operator: 'excluded' });
  });
});

describe('BuilderEsqlOutputColumnEntryItem with the columns of the rule query', () => {
  const fieldInput = (): HTMLElement =>
    within(screen.getByTestId('exceptionBuilderEsqlEntryFieldComboBox')).getByRole('combobox');

  it('keeps the combo box when the columns could not be read, and takes any name', async () => {
    render(<Harness ruleResultFields={[]} />);

    expect(screen.queryByTestId('exceptionBuilderEsqlEntryField')).toBeNull();
    expect(
      screen.getByText('Type the name of a column that the rule query returns.')
    ).toBeInTheDocument();
    await userEvent.type(fieldInput(), 'risk.level{enter}');

    expect(getState()).toMatchObject({ field: 'risk.level' });
  });

  it('suggests the columns with their type', async () => {
    render(<Harness ruleResultFields={columns} />);

    expect(screen.queryByTestId('exceptionBuilderEsqlEntryField')).toBeNull();
    expect(
      screen.getByText(
        'Select a column that the rule query returns, or type the name of another column and press Enter.'
      )
    ).toBeInTheDocument();
    expect(await openOptions('exceptionBuilderEsqlEntryFieldComboBox')).toEqual([
      'riskkeyword',
      'countlong',
      'ratiodouble',
      'srcip',
      'locationgeo_point (not supported)',
      'nothingnull',
    ]);
  });

  it('sets the field to the column that the user selects', async () => {
    const onChange = jest.fn();
    render(<Harness ruleResultFields={columns} onChange={onChange} />);
    await openOptions('exceptionBuilderEsqlEntryFieldComboBox');
    await userEvent.click(screen.getByRole('option', { name: /^count/ }));

    expect(getState()).toMatchObject({ field: 'count' });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ field: 'count' }), 0);
  });

  it('lets the user select a column of a type that is not supported, and warns what the rule does', async () => {
    render(<Harness ruleResultFields={columns} />);
    await openOptions('exceptionBuilderEsqlEntryFieldComboBox');

    expect(screen.queryByTestId('exceptionBuilderEsqlEntryFieldWarning')).toBeNull();
    await userEvent.click(screen.getByRole('option', { name: /^location/ }));

    expect(getState()).toMatchObject({ field: 'location' });
    expect(screen.getByTestId('exceptionBuilderEsqlEntryFieldWarning')).toHaveTextContent(
      'Columns of type geo_point are not supported in exceptions. The rule will fail until you remove or change this entry.'
    );
    // The selected column shows its type without the note
    const combo = within(screen.getByTestId('exceptionBuilderEsqlEntryFieldComboBox'));
    expect(combo.getByText('geo_point')).toBeInTheDocument();
    expect(combo.queryByText(/not supported/)).toBeNull();
  });

  it('shows the warning for a saved column of a type that is not supported, on every entry', () => {
    render(
      <Harness
        entry={{ ...initialEntry, field: 'location' } as BuilderEntry}
        ruleResultFields={columns}
        showLabel={false}
      />
    );

    expect(screen.getByTestId('exceptionBuilderEsqlEntryFieldWarning')).toBeInTheDocument();
  });

  it('removes the warning when the user selects a column that can be tested', async () => {
    render(
      <Harness
        entry={{ ...initialEntry, field: 'location' } as BuilderEntry}
        ruleResultFields={columns}
      />
    );
    await openOptions('exceptionBuilderEsqlEntryFieldComboBox');
    await userEvent.click(screen.getByRole('option', { name: /^risk/ }));

    expect(screen.queryByTestId('exceptionBuilderEsqlEntryFieldWarning')).toBeNull();
  });

  it('accepts a name that is not a suggestion when the user presses Enter', async () => {
    render(<Harness ruleResultFields={columns} />);

    await userEvent.type(fieldInput(), 'Esql.other{enter}');

    expect(getState()).toMatchObject({ field: 'Esql.other' });
  });

  it('keeps the name that the user typed when the user leaves the field without pressing Enter', async () => {
    render(<Harness ruleResultFields={columns} />);

    await userEvent.type(fieldInput(), 'Esql.other');
    await userEvent.tab();

    expect(getState()).toMatchObject({ field: 'Esql.other' });
  });

  it('does not change the field when the user leaves it with nothing typed', async () => {
    render(
      <Harness
        entry={{ ...initialEntry, field: 'risk' } as BuilderEntry}
        ruleResultFields={columns}
      />
    );

    await userEvent.click(fieldInput());
    await userEvent.tab();

    expect(getState()).toMatchObject({ field: 'risk' });
  });

  it('shows a saved column that is not one of the suggestions as selected', () => {
    render(
      <Harness
        entry={{ ...initialEntry, field: 'renamed' } as BuilderEntry}
        ruleResultFields={columns}
      />
    );

    expect(fieldInput()).toHaveValue('renamed');
  });

  it('clears the field', async () => {
    render(
      <Harness
        entry={{ ...initialEntry, field: 'risk' } as BuilderEntry}
        ruleResultFields={columns}
      />
    );

    await userEvent.click(
      within(screen.getByTestId('exceptionBuilderEsqlEntryFieldComboBox')).getByTestId(
        'comboBoxClearButton'
      )
    );

    expect(getState()).toMatchObject({ field: '' });
  });

  it('shows the combo box without options while the columns load, and accepts a name', async () => {
    render(<Harness ruleResultFields={[]} isLoadingRuleResultFields />);

    expect(screen.queryByTestId('exceptionBuilderEsqlEntryField')).toBeNull();
    await userEvent.type(fieldInput(), 'risk{enter}');

    expect(getState()).toMatchObject({ field: 'risk' });
  });

  it('does not change the other parts of the entry when a column is selected', async () => {
    render(
      <Harness
        entry={{ ...initialEntry, type: 'match_any', value: ['a'] } as BuilderEntry}
        ruleResultFields={columns}
      />
    );
    await openOptions('exceptionBuilderEsqlEntryFieldComboBox');
    await userEvent.click(screen.getByRole('option', { name: /^risk/ }));

    expect(getState()).toMatchObject({ field: 'risk', type: 'match_any', value: ['a'] });
  });

  it('keeps the combo box and what the user typed when the columns turn out to be unknown', async () => {
    const { rerender } = render(<Harness ruleResultFields={[]} isLoadingRuleResultFields />);

    await userEvent.type(fieldInput(), 'typed.name');
    rerender(<Harness ruleResultFields={[]} isLoadingRuleResultFields={false} />);

    expect(screen.queryByTestId('exceptionBuilderEsqlEntryField')).toBeNull();
    expect(fieldInput()).toHaveValue('typed.name');
    await userEvent.tab();
    expect(getState()).toMatchObject({ field: 'typed.name' });
  });

  it('does not change the field when the columns turn out to be unknown and nothing was typed', () => {
    const onChange = jest.fn();
    const { rerender } = render(
      <Harness ruleResultFields={[]} isLoadingRuleResultFields onChange={onChange} />
    );

    rerender(
      <Harness ruleResultFields={[]} isLoadingRuleResultFields={false} onChange={onChange} />
    );

    expect(onChange).not.toHaveBeenCalled();
    expect(fieldInput()).toHaveValue('');
  });

  it('enters the name as typed, with its case, even when a column differs only in case', async () => {
    render(<Harness ruleResultFields={columns} />);

    await userEvent.type(fieldInput(), 'Count');
    await userEvent.tab();

    expect(getState()).toMatchObject({ field: 'Count' });
  });

  it('removes the spaces around the name that the user types in the text box', async () => {
    render(<Harness />);

    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryField'), '  my col  ');
    expect(getState()).toMatchObject({ field: '  my col  ' });
    await userEvent.tab();

    expect(getState()).toMatchObject({ field: 'my col' });
  });

  describe('warnings about what the rule does with the entry', () => {
    const warning = (): HTMLElement => screen.getByTestId('exceptionBuilderEsqlEntryFieldWarning');
    const renderEntry = (entry: Record<string, unknown>): RenderResult =>
      render(
        <Harness
          entry={{ ...initialEntry, ...entry } as BuilderEntry}
          ruleResultFields={columns}
          showLabel={false}
        />
      );

    it('warns that "matches" cannot test a column that is not a keyword or text', () => {
      renderEntry({ field: 'count', type: 'wildcard', value: 'ewew' });

      expect(warning()).toHaveTextContent(
        'The operator "matches" cannot test a column of type long. The rule fails when it runs, and creates no alerts, until you change this entry.'
      );
    });

    it('names the operator that the entry has, including an exclusive one', () => {
      renderEntry({ field: 'ratio', operator: 'excluded', type: 'match_any', value: ['1.5'] });

      expect(warning()).toHaveTextContent(
        'The operator "is not one of" cannot test a column of type double.'
      );
    });

    it('warns that a value cannot be used on the type of the column', () => {
      renderEntry({ field: 'count', type: 'match', value: 'ewew' });

      expect(warning()).toHaveTextContent(
        'The value "ewew" cannot be used on a column of type long. The rule fails when it runs, and creates no alerts, until you change this entry.'
      );
    });

    it('names the values of an "is one of" entry that cannot be used, up to three, and counts the others', () => {
      renderEntry({
        field: 'src',
        type: 'match_any',
        value: ['10.0.0.1', 'a', 'b', 'c', 'd'],
      });

      expect(warning()).toHaveTextContent(
        'The values "a", "b", "c" and 1 more cannot be used on a column of type ip.'
      );
    });

    it('cuts a long value in the warning', () => {
      renderEntry({ field: 'count', type: 'match', value: 'x'.repeat(50) });

      expect(warning()).toHaveTextContent(`"${'x'.repeat(30)}..."`);
      expect(warning()).not.toHaveTextContent('x'.repeat(31));
    });

    it('shows no warning for a value that fits the type, an empty value, an exists entry or a name that is not a suggestion', () => {
      const { unmount } = renderEntry({ field: 'count', type: 'match', value: '42' });
      expect(screen.queryByTestId('exceptionBuilderEsqlEntryFieldWarning')).toBeNull();
      unmount();

      const second = renderEntry({ field: 'count', type: 'match', value: '' });
      expect(screen.queryByTestId('exceptionBuilderEsqlEntryFieldWarning')).toBeNull();
      second.unmount();

      const third = renderEntry({ field: 'ratio', type: 'exists' });
      expect(screen.queryByTestId('exceptionBuilderEsqlEntryFieldWarning')).toBeNull();
      third.unmount();

      renderEntry({ field: 'unknown.column', type: 'wildcard', value: 'a*' });
      expect(screen.queryByTestId('exceptionBuilderEsqlEntryFieldWarning')).toBeNull();
    });

    it('shows no warning for a column that holds no value (type null), because the rule does not fail on it', () => {
      renderEntry({ field: 'nothing', value: 'abc' });

      expect(screen.queryByTestId('exceptionBuilderEsqlEntryFieldWarning')).toBeNull();
    });

    it('warns that the item cannot be saved when a pattern is longer than the API accepts', () => {
      renderEntry({
        field: 'risk',
        operator: 'included',
        type: 'wildcard',
        value: 'a'.repeat(1001),
      });

      expect(warning()).toHaveTextContent(
        'A value of the operator "matches" cannot be longer than 1000 characters. The API refuses the item when you save it.'
      );
    });

    it('updates the warning when the user changes the value or the operator', async () => {
      render(
        <Harness
          entry={{ ...initialEntry, field: 'count', value: '' } as BuilderEntry}
          ruleResultFields={columns}
        />
      );

      await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryValue'), 'ab');
      expect(warning()).toHaveTextContent(
        'The value "ab" cannot be used on a column of type long.'
      );

      await userEvent.clear(screen.getByTestId('exceptionBuilderEsqlEntryValue'));
      await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryValue'), '7');
      expect(screen.queryByTestId('exceptionBuilderEsqlEntryFieldWarning')).toBeNull();

      await openOptions('exceptionBuilderEsqlEntryOperator');
      await userEvent.click(screen.getByRole('option', { name: 'matches' }));
      expect(warning()).toHaveTextContent(
        'The operator "matches" cannot test a column of type long.'
      );
    });
  });
});

describe('BuilderEsqlOutputColumnEntryItem with an entry that is not finished', () => {
  const lastError = (setErrorsExist: jest.Mock): boolean | undefined =>
    setErrorsExist.mock.calls.at(-1)?.[0]?.['entry-1'];

  it('reports no error for an entry with nothing in it, which is not saved', () => {
    const setErrorsExist = jest.fn();
    render(<Harness setErrorsExist={setErrorsExist} />);

    expect(lastError(setErrorsExist)).toBe(false);
    expect(screen.queryByText('Enter a value.')).toBeNull();
  });

  it('reports an error and asks for the value when the field has no value', async () => {
    const setErrorsExist = jest.fn();
    render(<Harness setErrorsExist={setErrorsExist} />);

    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryField'), 'user');

    expect(lastError(setErrorsExist)).toBe(true);
    expect(screen.getByText('Enter a value.')).toBeInTheDocument();
  });

  it('reports an error and asks for the column when the value has no field', async () => {
    const setErrorsExist = jest.fn();
    render(<Harness setErrorsExist={setErrorsExist} />);

    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryValue'), 'low');

    expect(lastError(setErrorsExist)).toBe(true);
    expect(screen.getByText('Enter the name of a column.')).toBeInTheDocument();
  });

  it('reports an error for a value that is only spaces', async () => {
    const setErrorsExist = jest.fn();
    render(<Harness setErrorsExist={setErrorsExist} />);

    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryField'), 'user');
    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryValue'), '   ');

    expect(lastError(setErrorsExist)).toBe(true);
  });

  it('removes the error when the entry is finished', async () => {
    const setErrorsExist = jest.fn();
    render(<Harness setErrorsExist={setErrorsExist} />);

    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryField'), 'user');
    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryValue'), 'root');

    expect(lastError(setErrorsExist)).toBe(false);
    expect(screen.queryByText('Enter a value.')).toBeNull();
  });

  it('reports an error for an is one of entry that has a field and no values', async () => {
    const setErrorsExist = jest.fn();
    render(
      <Harness
        entry={{ ...initialEntry, field: 'user', type: 'match_any', value: [] } as BuilderEntry}
        setErrorsExist={setErrorsExist}
      />
    );

    expect(lastError(setErrorsExist)).toBe(true);
  });

  it('reports no error for an exists entry that has a field', () => {
    const setErrorsExist = jest.fn();
    render(
      <Harness
        entry={
          { field: 'user', id: 'entry-1', operator: 'included', type: 'exists' } as BuilderEntry
        }
        setErrorsExist={setErrorsExist}
      />
    );

    expect(lastError(setErrorsExist)).toBe(false);
  });
});
