/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { coreMock } from '@kbn/core/public/mocks';
import { kqlPluginMock } from '@kbn/kql/public/mocks';
import { fields } from '@kbn/data-plugin/common/mocks';

import { MockedShowValueListModal } from '../__mock__/show_value_list_modal.mock';

import type { ExceptionBuilderProps } from './exception_items_renderer';
import { ExceptionBuilderComponent } from './exception_items_renderer';

const httpService = coreMock.createStart().http;
const { autocomplete: autocompleteService } = kqlPluginMock.createStartContract();

const renderBuilder = (props: Partial<ExceptionBuilderProps> = {}): jest.Mock => {
  const onChange = jest.fn();
  render(
    <EuiProvider>
      <ExceptionBuilderComponent
        allowLargeValueLists={false}
        autocompleteService={autocompleteService}
        exceptionListItems={[]}
        httpService={httpService}
        indexPatterns={{ fields, id: '1234', title: 'logstash-*' }}
        isAndDisabled={false}
        isNestedDisabled={false}
        isOrDisabled={false}
        listId="list_id"
        listNamespaceType="single"
        listType="rule_default"
        onChange={onChange}
        showValueListModal={MockedShowValueListModal}
        {...props}
      />
    </EuiProvider>
  );
  return onChange;
};

const lastItems = (onChange: jest.Mock): Array<Record<string, unknown>> =>
  onChange.mock.calls[onChange.mock.calls.length - 1][0].exceptionItems;

describe('ExceptionBuilderComponent with an item that applies to the ES|QL output columns', () => {
  it('shows an entry with a typed field, and no column type and no field suggestions', () => {
    renderBuilder({ appliesTo: 'esql_output_columns' });

    expect(screen.getByTestId('exceptionBuilderEsqlEntryField')).toBeInTheDocument();
    expect(screen.queryByTestId('exceptionBuilderEsqlEntryColumnType')).toBeNull();
    expect(screen.queryByTestId('fieldAutocompleteComboBox')).toBeNull();
  });

  it('does not offer a nested condition, but still offers AND and OR', () => {
    renderBuilder({ appliesTo: 'esql_output_columns' });

    expect(screen.getByTestId('exceptionsAndButton')).toBeInTheDocument();
    expect(screen.getByTestId('exceptionsOrButton')).toBeInTheDocument();
    expect(screen.queryByTestId('exceptionsNestedButton')).toBeNull();
  });

  it('offers a nested condition for an item on the source documents, as it always did', () => {
    renderBuilder();

    expect(screen.getByTestId('exceptionsNestedButton')).toBeInTheDocument();
    expect(screen.queryByTestId('exceptionBuilderEsqlEntryField')).toBeNull();
  });

  it('does not report an item until its entry has a field and a value', async () => {
    const onChange = renderBuilder({ appliesTo: 'esql_output_columns' });

    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryField'), 'risk');

    expect(lastItems(onChange)).toEqual([]);
  });

  it('reports the item with applies_to once the entry is complete, without the type of the column', async () => {
    const onChange = renderBuilder({ appliesTo: 'esql_output_columns' });

    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryField'), 'risk');
    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryValue'), 'low');

    await waitFor(() => {
      const [item] = lastItems(onChange);
      expect(item).toMatchObject({
        applies_to: 'esql_output_columns',
        entries: [{ field: 'risk', operator: 'included', type: 'match', value: 'low' }],
      });
      expect((item.entries as Array<Record<string, unknown>>)[0]).not.toHaveProperty('value_type');
    });
  });

  it('does not report an error for a value, whatever the column is, because the rule checks it when it runs', async () => {
    const onChange = renderBuilder({ appliesTo: 'esql_output_columns' });

    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryField'), 'src_ip');
    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryValue'), 'bogus');

    await waitFor(() => {
      const [item] = lastItems(onChange);
      expect(item).toBeDefined();
    });
    expect(onChange.mock.calls[onChange.mock.calls.length - 1][0].errorExists).toBe(false);
  });

  it('adds an entry, and an item with OR, that apply to the same', async () => {
    const onChange = renderBuilder({ appliesTo: 'esql_output_columns' });

    await userEvent.click(screen.getByTestId('exceptionsAndButton'));
    expect(screen.getAllByTestId('exceptionBuilderEsqlEntryField')).toHaveLength(2);

    await userEvent.click(screen.getByTestId('exceptionsOrButton'));
    expect(screen.getAllByTestId('exceptionBuilderEsqlEntryField')).toHaveLength(3);
    expect(onChange).toHaveBeenCalled();
  });

  it('reports an item without applies_to for the source documents, as it always did', async () => {
    const onChange = renderBuilder();

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(lastItems(onChange).every((item) => !('applies_to' in item))).toBe(true);
  });

  describe('with the columns of the rule query', () => {
    const esqlOutputColumns = [
      { name: 'risk', supported: true, type: 'keyword' },
      { name: 'location', supported: false, type: 'geo_point' },
    ];

    it('suggests the columns for the field', async () => {
      renderBuilder({ appliesTo: 'esql_output_columns', esqlOutputColumns });

      await userEvent.click(
        within(screen.getByTestId('exceptionBuilderEsqlEntryFieldComboBox')).getByTestId(
          'comboBoxToggleListButton'
        )
      );

      expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
        'riskkeyword',
        'locationgeo_point (not supported)',
      ]);
    });

    it('reports the item with the selected column', async () => {
      const onChange = renderBuilder({ appliesTo: 'esql_output_columns', esqlOutputColumns });

      await userEvent.click(
        within(screen.getByTestId('exceptionBuilderEsqlEntryFieldComboBox')).getByTestId(
          'comboBoxToggleListButton'
        )
      );
      await userEvent.click(screen.getByRole('option', { name: /^risk/ }));
      await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryValue'), 'low');

      await waitFor(() => {
        expect(lastItems(onChange)[0]).toMatchObject({
          applies_to: 'esql_output_columns',
          entries: [{ field: 'risk', operator: 'included', type: 'match', value: 'low' }],
        });
      });
    });

    it('keeps the warning of an entry when another entry is on a column that the query does not output', async () => {
      renderBuilder({ appliesTo: 'esql_output_columns', esqlOutputColumns });

      await userEvent.click(screen.getByTestId('exceptionsAndButton'));
      const [first, second] = screen.getAllByTestId('exceptionBuilderEsqlEntryFieldComboBox');
      await userEvent.click(within(first).getByTestId('comboBoxToggleListButton'));
      await userEvent.click(screen.getByRole('option', { name: /^location/ }));
      await userEvent.type(within(second).getByRole('combobox'), 'ghost{enter}');

      expect(screen.getAllByTestId('exceptionBuilderEsqlEntryFieldWarning')).toHaveLength(1);
    });

    it('shows the combo box for the field of every entry', async () => {
      renderBuilder({ appliesTo: 'esql_output_columns', esqlOutputColumns });

      await userEvent.click(screen.getByTestId('exceptionsAndButton'));

      expect(screen.getAllByTestId('exceptionBuilderEsqlEntryFieldComboBox')).toHaveLength(2);
    });

    it('keeps the text box for the field when the form cannot suggest columns', () => {
      renderBuilder({ appliesTo: 'esql_output_columns' });

      expect(screen.getByTestId('exceptionBuilderEsqlEntryField')).toBeInTheDocument();
      expect(screen.queryByTestId('exceptionBuilderEsqlEntryFieldComboBox')).toBeNull();
    });

    it('keeps the combo box for the field when the columns could not be read', () => {
      renderBuilder({ appliesTo: 'esql_output_columns', esqlOutputColumns: [] });

      expect(screen.getByTestId('exceptionBuilderEsqlEntryFieldComboBox')).toBeInTheDocument();
      expect(screen.queryByTestId('exceptionBuilderEsqlEntryField')).toBeNull();
    });

    it('does not change the field of an item on the source documents', () => {
      renderBuilder({ esqlOutputColumns, isLoadingEsqlOutputColumns: true });

      expect(screen.getByTestId('fieldAutocompleteComboBox')).toBeInTheDocument();
      expect(screen.queryByTestId('exceptionBuilderEsqlEntryFieldComboBox')).toBeNull();
      expect(screen.queryByTestId('exceptionBuilderEsqlEntryField')).toBeNull();
    });
  });
});
