/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { css } from '@emotion/react';
import type { EuiSelectableOption } from '@elastic/eui';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiPopover,
  EuiPopoverFooter,
  EuiPopoverTitle,
  EuiSelectable,
  useGeneratedHtmlId,
} from '@elastic/eui';

import { OBSERVABLE_TYPES_BUILTIN } from '../../../common/constants';
import type { ObservableType } from '../../../common/types/domain';
import * as i18n from './translations';

/** The button names this many picked types and counts the rest. */
const MAX_NAMED_TYPES = 2;
const ROW_HEIGHT = 32;
/** EUI draws a divider above every group label but the first, which makes its row this much taller. */
const GROUP_DIVIDER_HEIGHT = 16;
/** Every built-in type fits, with the start of the custom ones; longer lists scroll. */
const MAX_LIST_HEIGHT = 12.5 * ROW_HEIGHT;
const PANEL_WIDTH = 260;

interface TypeGroup {
  id: string;
  label: string;
  types: readonly ObservableType[];
}

/** The groups' types that match the search, each group under its label; empty groups are left out. */
const getOptions = (
  groups: readonly TypeGroup[],
  selected: ReadonlySet<string>,
  searchValue: string
): EuiSelectableOption[] => {
  const search = searchValue.trim().toLowerCase();

  return groups.flatMap(({ id, label, types }) => {
    const matching = types.filter((type) => type.label.toLowerCase().includes(search));
    if (matching.length === 0) {
      return [];
    }

    return [
      { key: `group-${id}`, label, isGroupLabel: true },
      ...matching.map(({ key, label: typeLabel }): EuiSelectableOption => ({
        key,
        label: typeLabel,
        checked: selected.has(key) ? 'on' : undefined,
        'data-test-subj': `cases-observables-type-filter-option-${key}`,
      })),
    ];
  });
};

/** Sized to the options, so a short list leaves no gap and the built-in types need no scrolling. */
const getListHeight = (options: readonly EuiSelectableOption[]): number =>
  Math.min(
    options.reduce(
      (height, { isGroupLabel }, index) =>
        height + ROW_HEIGHT + (isGroupLabel && index > 0 ? GROUP_DIVIDER_HEIGHT : 0),
      0
    ),
    MAX_LIST_HEIGHT
  );

const getSelectionLabel = (
  types: readonly ObservableType[],
  selected: ReadonlySet<string>
): string => {
  const labels = types.filter(({ key }) => selected.has(key)).map(({ label }) => label);

  if (labels.length === 0) {
    return i18n.OBSERVABLE_TYPE_FILTER_ALL;
  }

  const named = labels.slice(0, MAX_NAMED_TYPES).join(', ');

  return labels.length > MAX_NAMED_TYPES
    ? i18n.OBSERVABLE_TYPE_FILTER_MORE(named, labels.length - MAX_NAMED_TYPES)
    : named;
};

export interface ObservableTypeFilterProps {
  /** Types added in the case settings, listed after the built-in ones. */
  customTypes: readonly ObservableType[];
  selectedTypeKeys: string[];
  onChange: (typeKeys: string[]) => void;
}

/**
 * Filters the observables by type. The button names the picked types; the list searches them and
 * keeps the built-in and the custom types apart.
 */
export const ObservableTypeFilter = ({
  customTypes,
  selectedTypeKeys,
  onChange,
}: ObservableTypeFilterProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchValue, setSearchValue] = useState('');
  const listId = useGeneratedHtmlId({ prefix: 'observableTypeFilter' });

  const groups = useMemo<TypeGroup[]>(
    () => [
      {
        id: 'built-in',
        label: i18n.OBSERVABLE_TYPE_FILTER_BUILT_IN_GROUP,
        types: OBSERVABLE_TYPES_BUILTIN,
      },
      { id: 'custom', label: i18n.OBSERVABLE_TYPE_FILTER_CUSTOM_GROUP, types: customTypes },
    ],
    [customTypes]
  );
  const allTypes = useMemo(() => groups.flatMap(({ types }) => types), [groups]);
  const selected = useMemo(() => new Set(selectedTypeKeys), [selectedTypeKeys]);

  // A custom type deleted from the case settings can't be unpicked in the list, so it leaves the filter.
  useEffect(() => {
    const knownKeys = selectedTypeKeys.filter((key) => allTypes.some((type) => type.key === key));
    if (knownKeys.length !== selectedTypeKeys.length) {
      onChange(knownKeys);
    }
  }, [allTypes, onChange, selectedTypeKeys]);

  const options = useMemo(
    () => getOptions(groups, selected, searchValue),
    [groups, selected, searchValue]
  );

  const closePopover = useCallback(() => {
    setIsOpen(false);
    setSearchValue('');
  }, []);

  const togglePopover = useCallback(() => {
    if (isOpen) {
      closePopover();
      return;
    }
    setIsOpen(true);
  }, [closePopover, isOpen]);

  const onSearchChange = useCallback((value: string) => setSearchValue(value), []);

  // The options are filtered by the search, so the change is read from the one option toggled.
  const onOptionsChange = useCallback(
    (
      _options: EuiSelectableOption[],
      _event: unknown,
      { key: changedKey }: EuiSelectableOption
    ) => {
      if (changedKey == null) {
        return;
      }
      onChange(
        selected.has(changedKey)
          ? selectedTypeKeys.filter((key) => key !== changedKey)
          : [...selectedTypeKeys, changedKey]
      );
    },
    [onChange, selected, selectedTypeKeys]
  );

  const clearSelection = useCallback(() => onChange([]), [onChange]);

  const hasSelection = selectedTypeKeys.length > 0;

  return (
    <EuiPopover
      aria-label={i18n.FILTER_OBSERVABLES_BY_TYPE}
      button={
        <EuiButtonEmpty
          size="xs"
          color={hasSelection ? 'primary' : 'text'}
          iconType="chevronSingleDown"
          iconSide="right"
          aria-controls={listId}
          aria-expanded={isOpen}
          onClick={togglePopover}
          data-test-subj="cases-observables-type-filter-button"
        >
          {i18n.OBSERVABLE_TYPE_FILTER_BUTTON(getSelectionLabel(allTypes, selected))}
        </EuiButtonEmpty>
      }
      isOpen={isOpen}
      closePopover={closePopover}
      panelPaddingSize="none"
      anchorPosition="downLeft"
      repositionOnScroll
      panelProps={{ 'data-test-subj': 'cases-observables-type-filter-panel' }}
    >
      <EuiSelectable
        id={listId}
        aria-label={i18n.FILTER_OBSERVABLES_BY_TYPE}
        options={options}
        onChange={onOptionsChange}
        isPreFiltered
        searchable
        searchProps={{
          value: searchValue,
          onChange: onSearchChange,
          placeholder: i18n.OBSERVABLE_TYPE_FILTER_SEARCH,
          compressed: true,
          'data-test-subj': 'cases-observables-type-filter-search',
        }}
        height={getListHeight(options)}
        // Insets the rows, so their highlight clears the panel's rounded edges and the checkboxes line
        // up with the search icon.
        listProps={{ rowHeight: ROW_HEIGHT, paddingSize: 's' }}
      >
        {(list, search) => (
          <div
            css={css`
              width: ${PANEL_WIDTH}px;
            `}
          >
            <EuiPopoverTitle paddingSize="s">{search}</EuiPopoverTitle>
            {list}
            <EuiPopoverFooter paddingSize="s">
              <EuiFlexGroup justifyContent="flexEnd" responsive={false}>
                <EuiButtonEmpty
                  size="xs"
                  isDisabled={!hasSelection}
                  onClick={clearSelection}
                  data-test-subj="cases-observables-type-filter-clear"
                >
                  {i18n.OBSERVABLE_TYPE_FILTER_CLEAR}
                </EuiButtonEmpty>
              </EuiFlexGroup>
            </EuiPopoverFooter>
          </div>
        )}
      </EuiSelectable>
    </EuiPopover>
  );
};

ObservableTypeFilter.displayName = 'ObservableTypeFilter';
