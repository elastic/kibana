/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { mountWithIntl } from '@kbn/test-jest-helpers';
import { getExceptionBuilderComponentLazy } from '@kbn/lists-plugin/public';

import { ExceptionsConditions } from '.';
import { TestProviders, mockIndexPattern } from '../../../../../common/mock';
import { getRulesEqlSchemaMock } from '../../../../../../common/api/detection_engine/model/rule_schema/mocks';
import type { Rule } from '../../../../rule_management/logic/types';
import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';
import { ExceptionListTypeEnum } from '@kbn/securitysolution-io-ts-list-types';
import { useEsqlOutputColumnOptions } from '../../../logic/use_esql_output_column_options';
import * as i18n from './translations';

jest.mock('@kbn/lists-plugin/public');
jest.mock('../../../logic/use_esql_output_column_options');

const useEsqlOutputColumnOptionsMock = useEsqlOutputColumnOptions as jest.Mock;

describe('ExceptionsConditions', () => {
  beforeEach(() => {
    useEsqlOutputColumnOptionsMock.mockReturnValue({ options: undefined, isLoading: false });
  });

  describe('EQL rule type', () => {
    it('it displays EQL warning callout if rule is EQL sequence', () => {
      const wrapper = mountWithIntl(
        <TestProviders>
          <ExceptionsConditions
            exceptionItemName={'Item name'}
            allowLargeValueLists={false}
            exceptionListItems={[]}
            indexPatterns={mockIndexPattern}
            rules={[
              {
                ...getRulesEqlSchemaMock(),
                query: 'sequence [process where process.name = "test.exe"]',
              } as Rule,
            ]}
            showOsTypeOptions={false}
            isEdit={false}
            selectedOs={undefined}
            exceptionListType={ExceptionListTypeEnum.DETECTION}
            onOsChange={jest.fn()}
            onExceptionItemAdd={jest.fn()}
            onSetErrorExists={jest.fn()}
          />
        </TestProviders>
      );

      expect(wrapper.find('[data-test-subj="eqlSequenceCallout"]').at(0).text()).toEqual(
        i18n.ADD_EXCEPTION_SEQUENCE_WARNING
      );
    });

    it('it displays EQL editing warning callout if rule is EQL sequence and "isEdit" is "true"', () => {
      const wrapper = mountWithIntl(
        <TestProviders>
          <ExceptionsConditions
            exceptionItemName={'Item name'}
            allowLargeValueLists={false}
            exceptionListItems={[getExceptionListItemSchemaMock()]}
            indexPatterns={mockIndexPattern}
            rules={[
              {
                ...getRulesEqlSchemaMock(),
                query: 'sequence [process where process.name = "test.exe"]',
              } as Rule,
            ]}
            showOsTypeOptions={false}
            isEdit
            selectedOs={undefined}
            exceptionListType={ExceptionListTypeEnum.RULE_DEFAULT}
            onOsChange={jest.fn()}
            onExceptionItemAdd={jest.fn()}
            onSetErrorExists={jest.fn()}
          />
        </TestProviders>
      );

      expect(wrapper.find('[data-test-subj="eqlSequenceCallout"]').at(0).text()).toEqual(
        i18n.EDIT_EXCEPTION_SEQUENCE_WARNING
      );
    });

    it('it does not display EQL warning callout if rule is EQL sequence', () => {
      const wrapper = mountWithIntl(
        <TestProviders>
          <ExceptionsConditions
            exceptionItemName={'Item name'}
            allowLargeValueLists={false}
            exceptionListItems={[]}
            indexPatterns={mockIndexPattern}
            rules={[
              {
                ...getRulesEqlSchemaMock(),
              } as Rule,
            ]}
            showOsTypeOptions={false}
            isEdit={false}
            selectedOs={undefined}
            exceptionListType={ExceptionListTypeEnum.DETECTION}
            onOsChange={jest.fn()}
            onExceptionItemAdd={jest.fn()}
            onSetErrorExists={jest.fn()}
          />
        </TestProviders>
      );

      expect(wrapper.find('[data-test-subj="eqlSequenceCallout"]').exists()).toBeFalsy();
    });
  });

  describe('OS options', () => {
    it('it displays os options if "showOsTypeOptions" is "true"', () => {
      const wrapper = mountWithIntl(
        <TestProviders>
          <ExceptionsConditions
            exceptionItemName={'Item name'}
            allowLargeValueLists={false}
            exceptionListItems={[]}
            indexPatterns={mockIndexPattern}
            rules={[
              {
                ...getRulesEqlSchemaMock(),
              } as Rule,
            ]}
            showOsTypeOptions
            isEdit={false}
            selectedOs={undefined}
            exceptionListType={ExceptionListTypeEnum.ENDPOINT}
            onOsChange={jest.fn()}
            onExceptionItemAdd={jest.fn()}
            onSetErrorExists={jest.fn()}
          />
        </TestProviders>
      );

      expect(wrapper.find('[data-test-subj="osSelectionDropdown"]').exists()).toBeTruthy();
    });

    it('it displays the exception item os text if "isEdit" is "true"', () => {
      const wrapper = mountWithIntl(
        <TestProviders>
          <ExceptionsConditions
            exceptionItemName={'Item name'}
            allowLargeValueLists={false}
            exceptionListItems={[
              {
                ...getExceptionListItemSchemaMock(),
                os_types: ['windows'],
              },
            ]}
            indexPatterns={mockIndexPattern}
            rules={[
              {
                ...getRulesEqlSchemaMock(),
              } as Rule,
            ]}
            showOsTypeOptions
            isEdit
            exceptionListType={ExceptionListTypeEnum.ENDPOINT}
            selectedOs={undefined}
            onOsChange={jest.fn()}
            onExceptionItemAdd={jest.fn()}
            onSetErrorExists={jest.fn()}
          />
        </TestProviders>
      );

      // Text appears funky since not applying styling
      expect(wrapper.find('[data-test-subj="exceptionItemSelectedOs"]').at(0).text()).toEqual(
        'Operating SystemWindows'
      );
    });

    it('it does not display os options if "showOsTypeOptions" is "false"', () => {
      const wrapper = mountWithIntl(
        <TestProviders>
          <ExceptionsConditions
            exceptionItemName={'Item name'}
            allowLargeValueLists={false}
            exceptionListItems={[]}
            indexPatterns={mockIndexPattern}
            rules={[
              {
                ...getRulesEqlSchemaMock(),
              } as Rule,
            ]}
            showOsTypeOptions={false}
            isEdit={false}
            selectedOs={undefined}
            exceptionListType={ExceptionListTypeEnum.ENDPOINT}
            onOsChange={jest.fn()}
            onExceptionItemAdd={jest.fn()}
            onSetErrorExists={jest.fn()}
          />
        </TestProviders>
      );

      expect(wrapper.find('[data-test-subj="osSelectionDropdown"]').exists()).toBeFalsy();
    });
  });

  describe('what the item applies to', () => {
    const getBuilderProps = () => {
      const { calls } = (getExceptionBuilderComponentLazy as jest.Mock).mock;
      return calls[calls.length - 1][0];
    };

    const renderConditions = (
      props: Partial<React.ComponentProps<typeof ExceptionsConditions>> = {}
    ) =>
      render(
        <TestProviders>
          <ExceptionsConditions
            exceptionItemName={'Item name'}
            allowLargeValueLists={false}
            exceptionListItems={[getExceptionListItemSchemaMock()]}
            indexPatterns={mockIndexPattern}
            rules={[{ ...getRulesEqlSchemaMock(), type: 'esql' } as unknown as Rule]}
            showOsTypeOptions={false}
            isEdit={false}
            selectedOs={undefined}
            exceptionListType={ExceptionListTypeEnum.RULE_DEFAULT}
            onOsChange={jest.fn()}
            onExceptionItemAdd={jest.fn()}
            onSetErrorExists={jest.fn()}
            {...props}
          />
        </TestProviders>
      );

    beforeEach(() => {
      (getExceptionBuilderComponentLazy as jest.Mock).mockClear();
    });

    it('does not offer the choice when the handler is not passed, as before', () => {
      renderConditions();

      expect(screen.queryByTestId('exceptionAppliesTo')).toBeNull();
      expect(screen.queryByTestId('exceptionComputedColumnsWarning')).toBeNull();
      expect(screen.queryByTestId('exceptionItemAppliesTo')).toBeNull();
    });

    it('offers the choice with source fields selected, and no warning', () => {
      renderConditions({ onAppliesToChange: jest.fn() });

      expect(screen.getByTestId('exceptionAppliesTo')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: i18n.APPLIES_TO_SOURCE_DOCUMENTS, pressed: true })
      ).toBeInTheDocument();
      expect(screen.queryByTestId('exceptionComputedColumnsWarning')).toBeNull();
    });

    it('tells the handler that the item applies to the computed columns when the user picks them', () => {
      const onAppliesToChange = jest.fn();
      renderConditions({ onAppliesToChange });

      fireEvent.click(screen.getByRole('button', { name: i18n.APPLIES_TO_COMPUTED_COLUMNS }));

      expect(onAppliesToChange).toHaveBeenCalledWith('rule_result_fields');
    });

    describe('the entries when the user changes what the item applies to', () => {
      const match = {
        id: 'e1',
        field: 'host.name',
        type: 'match',
        operator: 'included',
        value: 'a',
      };
      const incomplete = { id: 'e2', field: '', type: 'match', operator: 'included', value: '' };
      const nested = {
        id: 'e3',
        field: 'process.parent',
        type: 'nested',
        entries: [{ id: 'e4', field: 'name', type: 'match', operator: 'included', value: 'x' }],
      };
      const valueList = {
        id: 'e5',
        field: 'host.name',
        type: 'list',
        operator: 'included',
        list: { id: 'a_list', type: 'keyword' },
      };

      const showOnScreen = async (entries: unknown[]) => {
        const item = { ...getExceptionListItemSchemaMock(), entries };
        await act(async () => {
          getBuilderProps().onChange({
            exceptionItems: [],
            exceptionItemsOnScreen: [item],
            errorExists: false,
          });
        });
        return item;
      };

      it('gives the builder the entries on the screen, with the entries that are not complete, when the item applies to the computed columns', async () => {
        renderConditions({ onAppliesToChange: jest.fn() });
        const item = await showOnScreen([match, incomplete]);

        fireEvent.click(screen.getByTestId('exceptionAppliesToComputedColumns'));

        expect(getBuilderProps().exceptionListItems).toEqual([
          { ...item, applies_to: 'rule_result_fields' },
        ]);
      });

      it('keeps a nested entry as it is, to show it with its error on the computed columns', async () => {
        renderConditions({ onAppliesToChange: jest.fn() });
        await showOnScreen([match, nested]);

        fireEvent.click(screen.getByTestId('exceptionAppliesToComputedColumns'));

        expect(getBuilderProps().exceptionListItems[0].entries).toEqual([match, nested]);
      });

      it('takes applies_to out of the items when the item applies to the source fields', async () => {
        const onAppliesToChange = jest.fn();
        renderConditions({ onAppliesToChange, appliesTo: 'rule_result_fields' });
        await showOnScreen([match]);

        fireEvent.click(screen.getByTestId('exceptionAppliesToSourceDocuments'));

        expect(onAppliesToChange).toHaveBeenCalledWith(undefined);
        const [item] = getBuilderProps().exceptionListItems;
        expect(item).not.toHaveProperty('applies_to');
        expect(item.entries).toEqual([match]);
      });

      it('disables the computed columns while an entry uses a value list', async () => {
        renderConditions({ onAppliesToChange: jest.fn() });
        await showOnScreen([match, valueList]);

        expect(screen.getByTestId('exceptionAppliesToComputedColumns')).toBeDisabled();
        expect(screen.getByTestId('exceptionAppliesToSourceDocuments')).toBeEnabled();
      });

      it('enables the computed columns again when no entry uses a value list', async () => {
        renderConditions({ onAppliesToChange: jest.fn() });
        await showOnScreen([match, valueList]);
        await showOnScreen([match]);

        expect(screen.getByTestId('exceptionAppliesToComputedColumns')).toBeEnabled();
      });
    });

    it('warns that the exception only applies to ES|QL rules when it applies to the computed columns', () => {
      renderConditions({ onAppliesToChange: jest.fn(), appliesTo: 'rule_result_fields' });

      expect(
        screen.getByRole('button', { name: i18n.APPLIES_TO_COMPUTED_COLUMNS, pressed: true })
      ).toBeInTheDocument();
      expect(screen.getByTestId('exceptionComputedColumnsWarning')).toHaveTextContent(
        i18n.COMPUTED_COLUMNS_WARNING_TITLE
      );
      expect(screen.getByTestId('exceptionComputedColumnsWarning')).toHaveTextContent(
        'It excludes the rows that the ES|QL rule query returns, using the columns that the query computes, such as columns created with EVAL or STATS.'
      );
    });

    it('disables the computed columns when none of the rules is an ES|QL rule', () => {
      renderConditions({
        onAppliesToChange: jest.fn(),
        rules: [getRulesEqlSchemaMock() as unknown as Rule],
      });

      expect(screen.getByTestId('exceptionAppliesToComputedColumns')).toBeDisabled();
      expect(screen.getByTestId('exceptionAppliesToSourceDocuments')).toBeEnabled();
    });

    it('goes back to the source fields when the computed columns become unavailable', () => {
      const onAppliesToChange = jest.fn();
      renderConditions({
        onAppliesToChange,
        appliesTo: 'rule_result_fields',
        rules: [getRulesEqlSchemaMock() as unknown as Rule],
      });

      expect(onAppliesToChange).toHaveBeenCalledWith(undefined);
    });

    it('keeps what an item that is edited applies to when the computed columns are unavailable', () => {
      const onAppliesToChange = jest.fn();
      renderConditions({
        isEdit: true,
        onAppliesToChange,
        appliesTo: 'rule_result_fields',
        rules: [getRulesEqlSchemaMock() as unknown as Rule],
      });

      expect(onAppliesToChange).not.toHaveBeenCalled();
      expect(screen.getByTestId('exceptionAppliesToSourceDocuments')).toBeEnabled();
    });

    it('keeps the computed columns available when one of the rules is an ES|QL rule', () => {
      renderConditions({
        onAppliesToChange: jest.fn(),
        rules: [
          getRulesEqlSchemaMock() as unknown as Rule,
          { ...getRulesEqlSchemaMock(), type: 'esql' } as unknown as Rule,
        ],
      });

      expect(screen.getByTestId('exceptionAppliesToComputedColumns')).toBeEnabled();
    });

    describe('availability of the computed columns', () => {
      const queryRule = getRulesEqlSchemaMock() as unknown as Rule;
      const esqlRule = { ...getRulesEqlSchemaMock(), type: 'esql' } as unknown as Rule;

      it.each([
        ['the rules are not known', { rules: null }, true],
        ['there are no rules', { rules: [] }, true],
        ['every rule is an ES|QL rule', { rules: [esqlRule, esqlRule] }, true],
        ['some rules are ES|QL rules', { rules: [queryRule, esqlRule] }, true],
        ['no rule is an ES|QL rule', { rules: [queryRule] }, false],
        [
          'the item is added to shared lists, whatever the rule',
          { rules: [queryRule], isAddedToSharedLists: true },
          true,
        ],
        [
          'no selected rule is an ES|QL rule',
          { rules: null, selectedRulesToAddTo: [queryRule] },
          false,
        ],
        [
          'a selected rule is an ES|QL rule, whatever the rule',
          { rules: [queryRule], selectedRulesToAddTo: [queryRule, esqlRule] },
          true,
        ],
        [
          'no rule is selected yet, whatever the rule',
          { rules: [queryRule], selectedRulesToAddTo: [] },
          true,
        ],
        [
          'the item is added to shared lists, whatever the selected rules',
          { rules: null, selectedRulesToAddTo: [queryRule], isAddedToSharedLists: true },
          true,
        ],
      ])('when %s the choice is enabled: %s', (_name, props, isEnabled) => {
        renderConditions({ onAppliesToChange: jest.fn(), ...props });

        const choice = screen.getByTestId('exceptionAppliesToComputedColumns');
        if (isEnabled) {
          expect(choice).toBeEnabled();
        } else {
          expect(choice).toBeDisabled();
        }
      });
    });

    it('keeps the generic warning when the rules are not known, as for a shared list', () => {
      renderConditions({ appliesTo: 'rule_result_fields', rules: null });

      expect(screen.getByTestId('exceptionComputedColumnsWarning')).toHaveTextContent(
        i18n.COMPUTED_COLUMNS_WARNING_TITLE
      );
    });

    it('shows what an existing item applies to, without a choice, and warns', () => {
      renderConditions({ isEdit: true, appliesTo: 'rule_result_fields' });

      expect(screen.queryByTestId('exceptionAppliesTo')).toBeNull();
      expect(screen.getByTestId('exceptionItemAppliesTo')).toHaveTextContent(
        i18n.APPLIES_TO_COMPUTED_COLUMNS
      );
      expect(screen.getByTestId('exceptionItemAppliesToBadge')).toHaveTextContent(
        i18n.APPLIES_TO_COMPUTED_COLUMNS
      );
      expect(screen.getByTestId('exceptionComputedColumnsWarning')).toBeInTheDocument();
    });

    it('gives the builder what the item applies to', () => {
      renderConditions({ appliesTo: 'rule_result_fields' });

      expect(getBuilderProps()).toEqual(
        expect.objectContaining({ appliesTo: 'rule_result_fields' })
      );
    });

    it('starts the builder with no items when adding an item that applies to the computed columns, because the items from an alert are on source fields', () => {
      renderConditions({ appliesTo: 'rule_result_fields', isEdit: false });

      expect(getBuilderProps().exceptionListItems).toEqual([]);
    });

    it('gives the builder the item that is edited', () => {
      const item = {
        ...getExceptionListItemSchemaMock(),
        applies_to: 'rule_result_fields' as const,
      };
      renderConditions({
        appliesTo: 'rule_result_fields',
        isEdit: true,
        exceptionListItems: [item],
      });

      expect(getBuilderProps().exceptionListItems).toEqual([item]);
    });

    describe('the columns of the rule query', () => {
      const options = [{ name: 'risk', type: 'keyword', supported: true }];

      it('asks for the columns of the rules and of what the item applies to', () => {
        const rules = [{ ...getRulesEqlSchemaMock(), type: 'esql' } as unknown as Rule];
        renderConditions({ appliesTo: 'rule_result_fields', rules });

        expect(useEsqlOutputColumnOptionsMock).toHaveBeenCalledWith({
          rules,
          appliesTo: 'rule_result_fields',
        });
      });

      it('gives the builder the columns', () => {
        useEsqlOutputColumnOptionsMock.mockReturnValue({ options, isLoading: false });
        renderConditions({ appliesTo: 'rule_result_fields' });

        expect(getBuilderProps()).toEqual(
          expect.objectContaining({ ruleResultFields: options, isLoadingRuleResultFields: false })
        );
      });

      it('tells the builder that the columns load', () => {
        useEsqlOutputColumnOptionsMock.mockReturnValue({ options: [], isLoading: true });
        renderConditions({ appliesTo: 'rule_result_fields' });

        expect(getBuilderProps()).toEqual(
          expect.objectContaining({ ruleResultFields: [], isLoadingRuleResultFields: true })
        );
      });

      it('gives the builder no columns when the form cannot suggest any', () => {
        renderConditions({ appliesTo: 'rule_result_fields' });

        expect(getBuilderProps().ruleResultFields).toBeUndefined();
      });

      it('gives the builder an empty list when the rule query cannot be read', () => {
        useEsqlOutputColumnOptionsMock.mockReturnValue({ options: [], isLoading: false });
        renderConditions({ appliesTo: 'rule_result_fields' });

        expect(getBuilderProps()).toEqual(
          expect.objectContaining({ ruleResultFields: [], isLoadingRuleResultFields: false })
        );
      });

      it('asks for no rule when the item is added to shared exception lists', () => {
        const rules = [{ ...getRulesEqlSchemaMock(), type: 'esql' } as unknown as Rule];
        renderConditions({ appliesTo: 'rule_result_fields', isAddedToSharedLists: true, rules });

        expect(useEsqlOutputColumnOptionsMock).toHaveBeenCalledWith({
          rules: null,
          appliesTo: 'rule_result_fields',
        });
      });
    });
  });

  describe('custom fields in the condition builder', () => {
    beforeEach(() => {
      jest.mocked(getExceptionBuilderComponentLazy).mockClear();
    });

    const renderConditions = (exceptionListType: ExceptionListTypeEnum): void => {
      render(
        <TestProviders>
          <ExceptionsConditions
            exceptionItemName={'Item name'}
            allowLargeValueLists={false}
            exceptionListItems={[]}
            indexPatterns={mockIndexPattern}
            rules={[getRulesEqlSchemaMock() as Rule]}
            showOsTypeOptions={false}
            isEdit={false}
            selectedOs={undefined}
            exceptionListType={exceptionListType}
            onOsChange={jest.fn()}
            onExceptionItemAdd={jest.fn()}
            onSetErrorExists={jest.fn()}
          />
        </TestProviders>
      );
    };

    it('allows custom fields for a rule exception', () => {
      renderConditions(ExceptionListTypeEnum.RULE_DEFAULT);

      expect(getExceptionBuilderComponentLazy).toHaveBeenLastCalledWith(
        expect.objectContaining({ allowCustomFieldOptions: true })
      );
    });

    it('does not allow custom fields for an endpoint exception', () => {
      renderConditions(ExceptionListTypeEnum.ENDPOINT);

      expect(getExceptionBuilderComponentLazy).toHaveBeenLastCalledWith(
        expect.objectContaining({ allowCustomFieldOptions: false })
      );
    });
  });
});
