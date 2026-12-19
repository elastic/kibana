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
import { getExceptionListItemSchemaMock } from '../../../../common/schemas/response/exception_list_item_schema.mock';

import type { ExceptionBuilderProps, OnChangeProps } from './exception_items_renderer';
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

const lastPayload = (onChange: jest.Mock): OnChangeProps =>
  onChange.mock.calls[onChange.mock.calls.length - 1][0];

const lastItems = (onChange: jest.Mock): Array<Record<string, unknown>> =>
  lastPayload(onChange).exceptionItems;

describe('ExceptionBuilderComponent with an item that applies to the ES|QL output columns', () => {
  it('shows an entry with a typed field, and no column type and no field suggestions', () => {
    renderBuilder({ appliesTo: 'rule_result_fields' });

    expect(screen.getByTestId('exceptionBuilderEsqlEntryField')).toBeInTheDocument();
    expect(screen.queryByTestId('exceptionBuilderEsqlEntryColumnType')).toBeNull();
    expect(screen.queryByTestId('fieldAutocompleteComboBox')).toBeNull();
  });

  it('does not offer a nested condition, but still offers AND and OR', () => {
    renderBuilder({ appliesTo: 'rule_result_fields' });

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
    const onChange = renderBuilder({ appliesTo: 'rule_result_fields' });

    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryField'), 'risk');

    expect(lastItems(onChange)).toEqual([]);
  });

  it('reports an error while an entry has a field and no value, so the form is not saved without it', async () => {
    const onChange = renderBuilder({ appliesTo: 'rule_result_fields' });

    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryField'), 'risk');
    await waitFor(() => expect(lastPayload(onChange).errorExists).toBe(true));

    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryValue'), 'low');
    await waitFor(() => expect(lastPayload(onChange).errorExists).toBe(false));
    expect(lastItems(onChange)).toHaveLength(1);
  });

  it('reports the item with applies_to once the entry is complete, without the type of the column', async () => {
    const onChange = renderBuilder({ appliesTo: 'rule_result_fields' });

    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryField'), 'risk');
    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryValue'), 'low');

    await waitFor(() => {
      const [item] = lastItems(onChange);
      expect(item).toMatchObject({
        applies_to: 'rule_result_fields',
        entries: [{ field: 'risk', operator: 'included', type: 'match', value: 'low' }],
      });
      expect((item.entries as Array<Record<string, unknown>>)[0]).not.toHaveProperty('value_type');
    });
  });

  it('does not report an error for a value, whatever the column is, because the rule checks it when it runs', async () => {
    const onChange = renderBuilder({ appliesTo: 'rule_result_fields' });

    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryField'), 'src_ip');
    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryValue'), 'bogus');

    await waitFor(() => {
      const [item] = lastItems(onChange);
      expect(item).toBeDefined();
    });
    expect(onChange.mock.calls[onChange.mock.calls.length - 1][0].errorExists).toBe(false);
  });

  it('adds an entry, and an item with OR, that apply to the same', async () => {
    const onChange = renderBuilder({ appliesTo: 'rule_result_fields' });

    await userEvent.click(screen.getByTestId('exceptionsAndButton'));
    expect(screen.getAllByTestId('exceptionBuilderEsqlEntryField')).toHaveLength(2);

    await userEvent.click(screen.getByTestId('exceptionsOrButton'));
    expect(screen.getAllByTestId('exceptionBuilderEsqlEntryField')).toHaveLength(3);
    expect(onChange).toHaveBeenCalled();
  });

  it('keeps the operator and the value of an entry while the user clears its field to type another', async () => {
    const item = {
      ...getExceptionListItemSchemaMock(),
      applies_to: 'rule_result_fields' as const,
      entries: [
        {
          field: 'risk',
          id: 'risk-entry',
          operator: 'included' as const,
          type: 'match' as const,
          value: 'low',
        },
      ],
    };
    renderBuilder({ appliesTo: 'rule_result_fields', exceptionListItems: [item] });

    const value = screen.getByTestId('exceptionBuilderEsqlEntryValue');
    await userEvent.clear(value);
    await userEvent.type(value, 'changed');
    const field = screen.getByTestId('exceptionBuilderEsqlEntryField');
    await userEvent.clear(field);

    expect(screen.getByTestId('exceptionBuilderEsqlEntryField')).toHaveValue('');
    expect(screen.getByTestId('exceptionBuilderEsqlEntryValue')).toHaveValue('changed');

    await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryField'), 'new');
    expect(screen.getByTestId('exceptionBuilderEsqlEntryField')).toHaveValue('new');
    expect(screen.getByTestId('exceptionBuilderEsqlEntryValue')).toHaveValue('changed');
  });

  it('reports an item without applies_to for the source documents, as it always did', async () => {
    const onChange = renderBuilder();

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(lastItems(onChange).every((item) => !('applies_to' in item))).toBe(true);
  });

  describe('with a nested entry, which an item cannot hold on the output columns but keeps after a change of what it applies to', () => {
    // The items that the app loads have an id on each entry, which the errors of the builder use as key
    const nestedItem = {
      ...getExceptionListItemSchemaMock(),
      applies_to: 'rule_result_fields' as const,
      entries: [
        {
          field: 'risk',
          id: 'risk-entry',
          operator: 'included' as const,
          type: 'match' as const,
          value: 'low',
        },
        {
          entries: [
            {
              field: 'child',
              id: 'child-entry',
              operator: 'included' as const,
              type: 'match' as const,
              value: 'x',
            },
          ],
          field: 'nestedField',
          id: 'nested-entry',
          type: 'nested' as const,
        },
      ],
    };
    it('shows the entry in the nested editor with its fields disabled, and the error', async () => {
      renderBuilder({ appliesTo: 'rule_result_fields', exceptionListItems: [nestedItem] });

      expect(await screen.findByTestId('nestedEntryNotSupportedError')).toBeInTheDocument();
      screen.getAllByTestId('fieldAutocompleteComboBox').forEach((field) => {
        expect(within(field).getByTestId('comboBoxSearchInput')).toBeDisabled();
      });
      expect(screen.getAllByTestId('builderItemEntryDeleteButton').length).toBeGreaterThan(1);
    });

    it('reports an error, and the entry as the user typed it on screen', async () => {
      const onChange = renderBuilder({
        appliesTo: 'rule_result_fields',
        exceptionListItems: [nestedItem],
      });

      await waitFor(() => expect(lastPayload(onChange).errorExists).toBe(true));
      const [onScreen] = lastPayload(onChange).exceptionItemsOnScreen;
      expect(onScreen.entries).toHaveLength(2);
      expect(onScreen.entries[1]).toMatchObject({ field: 'nestedField', type: 'nested' });
    });

    it('stops reporting the error when the user deletes the nested entry', async () => {
      const onChange = renderBuilder({
        appliesTo: 'rule_result_fields',
        exceptionListItems: [nestedItem],
      });
      await screen.findByTestId('nestedEntryNotSupportedError');

      const deleteButtons = screen.getAllByTestId('builderItemEntryDeleteButton');
      await userEvent.click(deleteButtons[deleteButtons.length - 1]);

      await waitFor(() => expect(screen.queryByTestId('nestedEntryNotSupportedError')).toBeNull());
      await waitFor(() => expect(lastPayload(onChange).errorExists).toBe(false));
      expect(lastPayload(onChange).exceptionItemsOnScreen[0].entries).toHaveLength(1);
    });
  });

  describe('with the columns of the rule query', () => {
    const ruleResultFields = [
      { name: 'risk', supported: true, type: 'keyword' },
      { name: 'location', supported: false, type: 'geo_point' },
    ];

    it('suggests the columns for the field', async () => {
      renderBuilder({ appliesTo: 'rule_result_fields', ruleResultFields });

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
      const onChange = renderBuilder({ appliesTo: 'rule_result_fields', ruleResultFields });

      await userEvent.click(
        within(screen.getByTestId('exceptionBuilderEsqlEntryFieldComboBox')).getByTestId(
          'comboBoxToggleListButton'
        )
      );
      await userEvent.click(screen.getByRole('option', { name: /^risk/ }));
      await userEvent.type(screen.getByTestId('exceptionBuilderEsqlEntryValue'), 'low');

      await waitFor(() => {
        expect(lastItems(onChange)[0]).toMatchObject({
          applies_to: 'rule_result_fields',
          entries: [{ field: 'risk', operator: 'included', type: 'match', value: 'low' }],
        });
      });
    });

    it('keeps the warning of an entry when another entry is on a column that the query does not output', async () => {
      renderBuilder({ appliesTo: 'rule_result_fields', ruleResultFields });

      await userEvent.click(screen.getByTestId('exceptionsAndButton'));
      const [first, second] = screen.getAllByTestId('exceptionBuilderEsqlEntryFieldComboBox');
      await userEvent.click(within(first).getByTestId('comboBoxToggleListButton'));
      await userEvent.click(screen.getByRole('option', { name: /^location/ }));
      await userEvent.type(within(second).getByRole('combobox'), 'ghost{enter}');

      expect(screen.getAllByTestId('exceptionBuilderEsqlEntryFieldWarning')).toHaveLength(1);
    });

    it('shows the combo box for the field of every entry', async () => {
      renderBuilder({ appliesTo: 'rule_result_fields', ruleResultFields });

      await userEvent.click(screen.getByTestId('exceptionsAndButton'));

      expect(screen.getAllByTestId('exceptionBuilderEsqlEntryFieldComboBox')).toHaveLength(2);
    });

    it('keeps the text box for the field when the form cannot suggest columns', () => {
      renderBuilder({ appliesTo: 'rule_result_fields' });

      expect(screen.getByTestId('exceptionBuilderEsqlEntryField')).toBeInTheDocument();
      expect(screen.queryByTestId('exceptionBuilderEsqlEntryFieldComboBox')).toBeNull();
    });

    it('keeps the combo box for the field when the columns could not be read', () => {
      renderBuilder({ appliesTo: 'rule_result_fields', ruleResultFields: [] });

      expect(screen.getByTestId('exceptionBuilderEsqlEntryFieldComboBox')).toBeInTheDocument();
      expect(screen.queryByTestId('exceptionBuilderEsqlEntryField')).toBeNull();
    });

    it('does not change the field of an item on the source documents', () => {
      renderBuilder({ isLoadingRuleResultFields: true, ruleResultFields });

      expect(screen.getByTestId('fieldAutocompleteComboBox')).toBeInTheDocument();
      expect(screen.queryByTestId('exceptionBuilderEsqlEntryFieldComboBox')).toBeNull();
      expect(screen.queryByTestId('exceptionBuilderEsqlEntryField')).toBeNull();
    });
  });
});
