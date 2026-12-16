/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useRef, useState } from 'react';
import { isEqual } from 'lodash';
import {
  EuiButtonEmpty,
  EuiFilterButton,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPopover,
  EuiPopoverFooter,
  EuiPopoverTitle,
  EuiSelectable,
  EuiSelectableMessage,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import type { EuiSelectableProps } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import type { EbtClickAttrsWithoutAction } from '@kbn/ebt-click';
import { ENTITY_INVENTORY_EBT_ACTIONS } from '../../../ebt_constants';
import type { FilterOption } from '../utils/get_filter_controls';
import { matchesSearch } from '../utils/matches_search';
import {
  ALL_OPTION_KEY,
  getOptionLabel,
  getSelectableOptions,
} from '../utils/get_selectable_options';
import {
  CLEAR_SELECTION_LABEL,
  EMPTY_MESSAGE,
  NO_MATCHES_MESSAGE,
  SEARCH_PLACEHOLDER,
} from '../translations';

const NO_EMPTY_MESSAGE = <></>;

const NO_OPTIONS: string[] = [];

interface FilterSelectProps {
  label: string;
  allLabel?: string;
  options: FilterOption[];
  invalidOptions?: string[];
  selected: string[];
  onChange: (selected: string[]) => void;
  onSearchChange?: (text: string) => void;
  singleSelection?: boolean;
  isLoading?: boolean;
  isDisabled?: boolean;
  errorMessage?: string;
  badge?: number | string | null;
  hint?: string;
  maxSelected?: number;
  ebt: EbtClickAttrsWithoutAction;
  'data-test-subj': string;
}

export function FilterSelect({
  label,
  allLabel,
  options,
  invalidOptions = NO_OPTIONS,
  selected,
  onChange,
  onSearchChange,
  singleSelection = false,
  isLoading = false,
  isDisabled = false,
  errorMessage,
  badge,
  hint,
  maxSelected,
  ebt,
  'data-test-subj': dataTestSubj,
}: FilterSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const hasError = Boolean(errorMessage);

  const closePopover = () => {
    setIsOpen(false);
    onSearchChange?.('');
  };

  const selectableOptions = useMemo(
    () =>
      getSelectableOptions({
        options,
        invalidOptions,
        selected,
        allLabel,
        isLoading,
        hasError,
        maxSelected: singleSelection ? undefined : maxSelected,
      }),
    [options, invalidOptions, selected, allLabel, isLoading, hasError, singleSelection, maxSelected]
  );

  const getNextSelection = (key: string, isChecked: boolean): string[] => {
    if (allLabel !== undefined && key === ALL_OPTION_KEY) {
      return [];
    }
    if (singleSelection) {
      return isChecked ? [key] : [];
    }
    const withoutKey = selected.filter((value) => value !== key);
    return isChecked ? [...withoutKey, key] : withoutKey;
  };

  const onSelectionChange: NonNullable<EuiSelectableProps['onChange']> = (
    _options,
    _event,
    changedOption
  ) => {
    const { key, checked } = changedOption;
    if (!key) {
      return;
    }

    const nextSelection = getNextSelection(key, checked === 'on');

    if (!isEqual(nextSelection, selected)) {
      onChange(nextSelection);
    }
    if (singleSelection) {
      closePopover();
    }
  };

  const selectedLabel = selected[0] && getOptionLabel(options, selected[0]);
  const buttonLabel = singleSelection ? selectedLabel || allLabel || label : label;
  const isMultiSelect = !singleSelection;
  const badgeCount = badge === undefined ? options.length : (badge ?? undefined);
  const showBadge = isMultiSelect && !isLoading;
  const badgeText = showBadge && typeof badgeCount === 'string' ? badgeCount : undefined;
  const hasSelection = selected.length > 0;

  return (
    <EuiFilterGroup compressed>
      <EuiPopover
        aria-label={label}
        button={
          <EuiFilterButton
            iconType="chevronSingleDown"
            isLoading={isLoading}
            isDisabled={isDisabled}
            isSelected={isOpen}
            hasActiveFilters={selected.length > 0}
            numFilters={showBadge && typeof badgeCount === 'number' ? badgeCount : undefined}
            numActiveFilters={isMultiSelect ? selected.length || badgeText : undefined}
            onClick={() => (isOpen ? closePopover() : setIsOpen(true))}
            data-test-subj={dataTestSubj}
            {...getEbtProps({ action: ENTITY_INVENTORY_EBT_ACTIONS.OPEN_FILTER, ...ebt })}
          >
            {buttonLabel}
          </EuiFilterButton>
        }
        isOpen={isOpen}
        closePopover={closePopover}
        panelPaddingSize="none"
      >
        <EuiSelectable
          searchable
          aria-label={label}
          singleSelection={singleSelection ? 'always' : false}
          isLoading={isLoading}
          options={selectableOptions}
          onChange={onSelectionChange}
          emptyMessage={hasError ? NO_EMPTY_MESSAGE : EMPTY_MESSAGE}
          noMatchesMessage={NO_MATCHES_MESSAGE}
          optionMatcher={({ option, searchValue }) => matchesSearch(option.label, searchValue)}
          searchProps={{
            placeholder: SEARCH_PLACEHOLDER,
            inputRef: (node) => {
              searchInputRef.current = node;
            },
            onChange: (text) => onSearchChange?.(text),
          }}
        >
          {(list, search) => (
            <>
              <EuiPopoverTitle paddingSize="s">
                {search}
                {isMultiSelect && (
                  <>
                    <EuiSpacer size="xs" />
                    <EuiFlexGroup gutterSize="none" justifyContent="flexEnd" responsive={false}>
                      <EuiFlexItem grow={false}>
                        <EuiButtonEmpty
                          size="xs"
                          iconType="cross"
                          isDisabled={!hasSelection}
                          onClick={() => {
                            onChange([]);
                            searchInputRef.current?.focus();
                          }}
                          data-test-subj={`${dataTestSubj}Clear`}
                          {...getEbtProps({
                            action: ENTITY_INVENTORY_EBT_ACTIONS.CLEAR_FILTER_SELECTION,
                            ...ebt,
                          })}
                        >
                          {CLEAR_SELECTION_LABEL}
                        </EuiButtonEmpty>
                      </EuiFlexItem>
                    </EuiFlexGroup>
                  </>
                )}
              </EuiPopoverTitle>
              {hasError && (
                <EuiSelectableMessage>
                  <p>{errorMessage}</p>
                </EuiSelectableMessage>
              )}
              {list}
              {hint && (
                <EuiPopoverFooter paddingSize="s">
                  <EuiText size="xs" color="subdued" data-test-subj={`${dataTestSubj}Hint`}>
                    {hint}
                  </EuiText>
                </EuiPopoverFooter>
              )}
            </>
          )}
        </EuiSelectable>
      </EuiPopover>
    </EuiFilterGroup>
  );
}
