/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EuiComboBoxOptionOption } from '@elastic/eui';
import {
  EuiBadge,
  EuiButtonGroup,
  EuiCallOut,
  EuiComboBox,
  EuiFormRow,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { getExceptionBuilderComponentLazy } from '@kbn/lists-plugin/public';
import {
  EXCEPTION_APPLIES_TO,
  isRuleResultFieldsItem,
} from '@kbn/securitysolution-exceptions-common/rule_result_fields';
import type { ExceptionAppliesTo } from '@kbn/securitysolution-exceptions-common/rule_result_fields';
import type {
  CreateRuleExceptionListItemSchema,
  CreateExceptionListItemSchema,
  ExceptionListItemSchema,
  ExceptionListType,
  OsType,
  OsTypeArray,
  NamespaceType,
} from '@kbn/securitysolution-io-ts-list-types';
import { ExceptionListTypeEnum } from '@kbn/securitysolution-io-ts-list-types';
import type {
  DataViewField,
  ExceptionsBuilderExceptionItem,
  ExceptionsBuilderReturnExceptionItem,
} from '@kbn/securitysolution-list-utils';
import { containsValueListEntry } from '@kbn/securitysolution-list-utils';
import type { DataViewBase } from '@kbn/es-query';
import styled from '@emotion/styled';
import { ENDPOINT_ARTIFACT_LISTS } from '@kbn/securitysolution-list-constants';
import { hasEqlSequenceQuery } from '../../../../../../common/detection_engine/utils';
import type { Rule } from '../../../../rule_management/logic/types';
import { useKibana } from '../../../../../common/lib/kibana';
import { useEsqlOutputColumnOptions } from '../../../logic/use_esql_output_column_options';
import * as i18n from './translations';
import * as sharedI18n from '../../../utils/translations';
import { ShowValueListModal } from '../../../../../value_list/components/show_value_list_modal';

const OS_OPTIONS: Array<EuiComboBoxOptionOption<OsTypeArray>> = [
  {
    label: sharedI18n.OPERATING_SYSTEM_WINDOWS,
    value: ['windows'],
  },
  {
    label: sharedI18n.OPERATING_SYSTEM_MAC,
    value: ['macos'],
  },
  {
    label: sharedI18n.OPERATING_SYSTEM_LINUX,
    value: ['linux'],
  },
  {
    label: sharedI18n.OPERATING_SYSTEM_WINDOWS_AND_MAC,
    value: ['windows', 'macos'],
  },
];

const SectionHeader = styled(EuiTitle)`
  font-weight: ${({ theme }) => theme.euiTheme.font.weight.semiBold};
`;

/** The radio button of an item without `applies_to`, which applies to the fields of the source documents. */
const SOURCE_DOCUMENT_FIELDS_OPTION_ID = 'source_document_fields';

/**
 * The items with what they apply to changed. The entries stay as the user typed them, because they have the same shape for both
 * choices. A nested entry stays too, and the builder shows it with its error on the computed columns.
 */
const withAppliesTo = (
  items: ExceptionsBuilderExceptionItem[],
  appliesTo: ExceptionAppliesTo | undefined
): ExceptionsBuilderExceptionItem[] =>
  items.map((item) => {
    const { applies_to: _previousAppliesTo, ...itemWithoutAppliesTo } = item;
    return appliesTo === undefined
      ? itemWithoutAppliesTo
      : { ...itemWithoutAppliesTo, applies_to: appliesTo };
  });

const getComputedColumnsTooltip = ({
  isComputedColumnsAvailable,
  hasValueListEntry,
}: {
  isComputedColumnsAvailable: boolean;
  hasValueListEntry: boolean;
}): string | undefined => {
  if (!isComputedColumnsAvailable) return i18n.APPLIES_TO_COMPUTED_COLUMNS_UNAVAILABLE;
  if (hasValueListEntry) return i18n.APPLIES_TO_COMPUTED_COLUMNS_VALUE_LIST_UNAVAILABLE;
  return undefined;
};

const AppliesToList = styled.dl`
  display: flex;
  align-items: center;
  gap: ${({ theme }) => theme.euiTheme.size.s};

  dt {
    font-weight: ${({ theme }) => theme.euiTheme.font.weight.bold};
  }

  dd {
    margin: 0;
  }
`;

interface ExceptionsFlyoutConditionsComponentProps {
  /* What the item applies to. An item that does not say applies to the source documents. */
  appliesTo?: ExceptionAppliesTo;
  /* Offers the choice of what the item applies to, when adding or editing an item, except for Endpoint exceptions */
  onAppliesToChange?: (appliesTo: ExceptionAppliesTo | undefined) => void;
  /* Exception list item field value for "name" */
  exceptionItemName: string;
  /* Not all rule types support large value lists */
  allowLargeValueLists: boolean;
  /* Exception items - could be one being edited, or multiple being added */
  exceptionListItems: ExceptionsBuilderExceptionItem[];
  /* Fields used to populate the field option dropdown */
  indexPatterns: DataViewBase;
  /* Exception items can be added to zero (just being added to a shared list), one or more rules */
  rules: Rule[] | null;
  /* The rules that the item is added to, when the user can choose them. They take the place of `rules` to know if the computed columns are available */
  selectedRulesToAddTo?: Rule[];
  /* The item is added to shared exception lists and not to the exception list of the rule. No rule gives column suggestions then */
  isAddedToSharedLists?: boolean;
  /* OS options required for endpoint exceptions */
  showOsTypeOptions: boolean;
  /* Selected OS option required for endpoint exceptions */
  selectedOs: OsTypeArray | undefined;
  /* Determines whether component is being used in an add or edit functionality */
  isEdit: boolean;
  /*
   * Supported exception list types are 'endpoint', 'detection' and 'rule_default' */
  exceptionListType: ExceptionListType;
  /* OS selection handler */
  onOsChange?: (os: OsTypeArray | undefined) => void;
  /* Exception item builder takes a callback used when there are updates to the item */

  onExceptionItemAdd: (items: ExceptionsBuilderReturnExceptionItem[]) => void;
  /* Exception item builder takes a callback used when there are updates to the item that includes information on if any form errors exist */
  onSetErrorExists: (errorExists: boolean) => void;

  getExtendedFields?: (fields: string[]) => Promise<DataViewField[]>;
}

const ExceptionsConditionsComponent: React.FC<ExceptionsFlyoutConditionsComponentProps> = ({
  appliesTo,
  onAppliesToChange,
  exceptionItemName,
  allowLargeValueLists,
  exceptionListItems,
  indexPatterns,
  rules,
  selectedRulesToAddTo,
  isAddedToSharedLists = false,
  exceptionListType,
  showOsTypeOptions,
  selectedOs,
  isEdit,
  onOsChange,
  onExceptionItemAdd,
  onSetErrorExists,
  getExtendedFields,
}): JSX.Element => {
  const { http, kql } = useKibana().services;
  const isEndpointException = useMemo(
    (): boolean => exceptionListType === ExceptionListTypeEnum.ENDPOINT,
    [exceptionListType]
  );
  const includesRuleWithEQLSequenceStatement = useMemo((): boolean => {
    return (
      rules != null && rules.some((rule) => rule.type === 'eql' && hasEqlSequenceQuery(rule.query))
    );
  }, [rules]);

  // If editing an item (can only edit a single item at a time), get it's
  // list_id. Otherwise, if it is an item for an endpoint list, the list_id is
  // hard coded. For all others, we'll fill in the appropriate list_id when
  // enriching items before creating when we know if they'll be added to the rule_default
  // list or a shared list.
  const listIdToUse = useMemo((): string | undefined => {
    if (isEndpointException) {
      return 'endpoint_list';
    }

    const defaultValue = isEndpointException
      ? ENDPOINT_ARTIFACT_LISTS.endpointExceptions.id
      : undefined;

    return isEdit ? exceptionListItems[0].list_id : defaultValue;
  }, [isEndpointException, isEdit, exceptionListItems]);

  // If editing an item (can only edit a single item at a time), get it's
  // namespace_type. Otherwise, if it is an item for an endpoint list, the namespace_type is
  // 'agnostic'. For all others, we'll fill in the appropriate list_id when
  // enriching items before creating when we know if they'll be added to the rule_default
  // list or a shared list.
  const listNamespaceType = useMemo((): NamespaceType | undefined => {
    const defaultValue = isEndpointException ? 'agnostic' : undefined;

    return isEdit ? exceptionListItems[0].namespace_type : defaultValue;
  }, [exceptionListItems, isEdit, isEndpointException]);

  // What the builder shows, which includes the entries that the user has not completed. It becomes the entries of the builder that
  // starts again when what the item applies to changes.
  const itemsOnScreen = useRef<ExceptionsBuilderExceptionItem[]>([]);
  const [itemsAfterAppliesToChange, setItemsAfterAppliesToChange] = useState<
    ExceptionsBuilderExceptionItem[] | undefined
  >();
  const [hasValueListEntry, setHasValueListEntry] = useState<boolean>(false);

  const handleBuilderOnChange = useCallback(
    ({
      exceptionItems,
      exceptionItemsOnScreen = [],
      errorExists,
    }: {
      exceptionItems: Array<
        ExceptionListItemSchema | CreateExceptionListItemSchema | CreateRuleExceptionListItemSchema
      >;
      exceptionItemsOnScreen?: ExceptionsBuilderExceptionItem[];
      errorExists: boolean;
    }) => {
      itemsOnScreen.current = exceptionItemsOnScreen;
      setHasValueListEntry(containsValueListEntry(exceptionItemsOnScreen));
      onExceptionItemAdd(exceptionItems);
      onSetErrorExists(errorExists);
    },
    [onSetErrorExists, onExceptionItemAdd]
  );

  const changeAppliesTo = useCallback(
    (value: ExceptionAppliesTo | undefined): void => {
      // The builder has reported its items once it has started, and the entries that the user sees are those
      const items = withAppliesTo(itemsOnScreen.current, value);
      setItemsAfterAppliesToChange(items.length > 0 ? items : undefined);
      onAppliesToChange?.(value);
    },
    [onAppliesToChange]
  );

  const handleOSSelectionChange = useCallback(
    (selectedOptions: Array<EuiComboBoxOptionOption<OsTypeArray>>): void => {
      const os = selectedOptions[0].value;
      if (onOsChange != null) {
        onOsChange(os ? os : undefined);
      }
    },
    [onOsChange]
  );

  const osSingleSelectionOptions = useMemo(() => {
    return { asPlainText: true };
  }, []);

  const selectedOStoOptions = useMemo((): Array<EuiComboBoxOptionOption<OsTypeArray>> => {
    return OS_OPTIONS.filter((option) => {
      return selectedOs === option.value;
    });
  }, [selectedOs]);

  const isExceptionBuilderFormDisabled = useMemo(() => {
    return showOsTypeOptions && selectedOs === undefined;
  }, [showOsTypeOptions, selectedOs]);

  const osDisplay = (osTypes: OsTypeArray): string => {
    const translateOS = (currentOs: OsType): string => {
      return currentOs === 'linux'
        ? sharedI18n.OPERATING_SYSTEM_LINUX
        : currentOs === 'macos'
          ? sharedI18n.OPERATING_SYSTEM_MAC
          : sharedI18n.OPERATING_SYSTEM_WINDOWS;
    };
    return osTypes
      .reduce((osString, currentOs) => {
        return `${translateOS(currentOs)}, ${osString}`;
      }, '')
      .slice(0, -2);
  };

  const eqlCalloutWarning = useMemo((): string => {
    return isEdit ? i18n.EDIT_EXCEPTION_SEQUENCE_WARNING : i18n.ADD_EXCEPTION_SEQUENCE_WARNING;
  }, [isEdit]);

  const isRuleResultFields = isRuleResultFieldsItem({ applies_to: appliesTo });
  const { options: ruleResultFields, isLoading: isLoadingRuleResultFields } =
    useEsqlOutputColumnOptions({ rules: isAddedToSharedLists ? null : rules, appliesTo });
  // Only known when the rules are. A shared list has none. An empty list means that no rule is chosen yet
  const rulesToCheck = isAddedToSharedLists ? null : selectedRulesToAddTo ?? rules;
  const isComputedColumnsAvailable =
    rulesToCheck == null ||
    rulesToCheck.length === 0 ||
    rulesToCheck.some(({ type }) => type === 'esql');
  const appliesToOptions = useMemo(
    () => [
      {
        id: SOURCE_DOCUMENT_FIELDS_OPTION_ID,
        label: i18n.APPLIES_TO_SOURCE_DOCUMENTS,
        'data-test-subj': 'exceptionAppliesToSourceDocuments',
      },
      {
        id: EXCEPTION_APPLIES_TO.RULE_RESULT_FIELDS,
        label: i18n.APPLIES_TO_COMPUTED_COLUMNS,
        'data-test-subj': 'exceptionAppliesToComputedColumns',
        isDisabled: !isComputedColumnsAvailable || hasValueListEntry,
        toolTipContent: getComputedColumnsTooltip({
          isComputedColumnsAvailable,
          hasValueListEntry,
        }),
      },
    ],
    [isComputedColumnsAvailable, hasValueListEntry]
  );
  useEffect(() => {
    // An item that is edited keeps what it applies to: the user changes it, because it holds the entries of the item
    if (!isEdit && !isComputedColumnsAvailable && isRuleResultFields) {
      changeAppliesTo(undefined);
    }
  }, [isEdit, isComputedColumnsAvailable, isRuleResultFields, changeAppliesTo]);
  const handleAppliesToChange = useCallback(
    (id: string): void => {
      changeAppliesTo(
        id === EXCEPTION_APPLIES_TO.RULE_RESULT_FIELDS
          ? EXCEPTION_APPLIES_TO.RULE_RESULT_FIELDS
          : undefined
      );
    },
    [changeAppliesTo]
  );

  // The items on the screen before the change of what the item applies to, else the items of the form. A new item on computed columns starts empty.
  const itemsForBuilder = useMemo(
    (): ExceptionsBuilderExceptionItem[] =>
      itemsAfterAppliesToChange ?? (isRuleResultFields && !isEdit ? [] : exceptionListItems),
    [itemsAfterAppliesToChange, isRuleResultFields, isEdit, exceptionListItems]
  );

  const osTypes = useMemo((): OsTypeArray => {
    return (isEdit ? exceptionListItems[0].os_types : selectedOs) ?? [];
  }, [exceptionListItems, isEdit, selectedOs]);

  return (
    <>
      <SectionHeader size="xs">
        <h3>{i18n.RULE_EXCEPTION_CONDITIONS}</h3>
      </SectionHeader>
      {includesRuleWithEQLSequenceStatement && (
        <>
          <EuiCallOut
            announceOnMount
            data-test-subj="eqlSequenceCallout"
            title={eqlCalloutWarning}
          />
          <EuiSpacer />
        </>
      )}
      {onAppliesToChange != null && (
        <>
          <EuiSpacer size="s" />
          <EuiFormRow label={i18n.APPLIES_TO_LABEL}>
            <EuiButtonGroup
              legend={i18n.APPLIES_TO_LEGEND}
              options={appliesToOptions}
              idSelected={appliesTo ?? SOURCE_DOCUMENT_FIELDS_OPTION_ID}
              onChange={handleAppliesToChange}
              data-test-subj="exceptionAppliesTo"
            />
          </EuiFormRow>
        </>
      )}
      {onAppliesToChange == null && isRuleResultFields && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="s" data-test-subj="exceptionItemAppliesTo">
            <AppliesToList>
              <dt>{i18n.APPLIES_TO_LABEL}</dt>
              <dd>
                <EuiBadge color="primary" data-test-subj="exceptionItemAppliesToBadge">
                  {i18n.APPLIES_TO_COMPUTED_COLUMNS}
                </EuiBadge>
              </dd>
            </AppliesToList>
          </EuiText>
        </>
      )}
      {isRuleResultFields && (
        <>
          <EuiSpacer size="s" />
          <EuiCallOut
            announceOnMount
            color="warning"
            iconType="warning"
            size="s"
            title={i18n.COMPUTED_COLUMNS_WARNING_TITLE}
            data-test-subj="exceptionComputedColumnsWarning"
          >
            {i18n.COMPUTED_COLUMNS_WARNING_BODY}
          </EuiCallOut>
        </>
      )}
      <EuiSpacer size="s" />
      <EuiText size="s">{i18n.EXCEPTION_BUILDER_INFO}</EuiText>
      <EuiSpacer size="s" />
      {showOsTypeOptions && !isEdit && (
        <>
          <EuiFormRow label={sharedI18n.OPERATING_SYSTEM_LABEL}>
            <EuiComboBox
              placeholder={i18n.OPERATING_SYSTEM_PLACEHOLDER}
              singleSelection={osSingleSelectionOptions}
              options={OS_OPTIONS}
              selectedOptions={selectedOStoOptions}
              onChange={handleOSSelectionChange}
              isClearable={false}
              data-test-subj="osSelectionDropdown"
            />
          </EuiFormRow>
          <EuiSpacer size="l" />
        </>
      )}
      {showOsTypeOptions && isEdit && (
        <>
          <EuiText size="xs" data-test-subj="exceptionItemSelectedOs">
            <dl>
              <dt>{sharedI18n.OPERATING_SYSTEM_LABEL}</dt>
              <dd>{osDisplay(osTypes)}</dd>
            </dl>
          </EuiText>
          <EuiSpacer />
        </>
      )}
      {/* The builder starts again when what the item applies to changes, because it takes the fields and the operators from what the item applies to. The entries stay. */}
      <React.Fragment key={appliesTo ?? SOURCE_DOCUMENT_FIELDS_OPTION_ID}>
        {getExceptionBuilderComponentLazy({
          allowLargeValueLists,
          appliesTo,
          ruleResultFields,
          isLoadingRuleResultFields,
          httpService: http,
          autocompleteService: kql.autocomplete,
          exceptionListItems: itemsForBuilder,
          listType: exceptionListType,
          osTypes,
          listId: listIdToUse,
          listNamespaceType,
          exceptionItemName,
          indexPatterns,
          isOrDisabled: isExceptionBuilderFormDisabled,
          isAndDisabled: isExceptionBuilderFormDisabled,
          isNestedDisabled: isExceptionBuilderFormDisabled,
          dataTestSubj: 'alertExceptionBuilder',
          idAria: 'alertExceptionBuilder',
          onChange: handleBuilderOnChange,
          isDisabled: isExceptionBuilderFormDisabled,
          allowCustomFieldOptions: !isEndpointException,
          getExtendedFields,
          showValueListModal: ShowValueListModal,
        })}
      </React.Fragment>
    </>
  );
};

export const ExceptionsConditions = React.memo(ExceptionsConditionsComponent);

ExceptionsConditions.displayName = 'ExceptionsConditions';
