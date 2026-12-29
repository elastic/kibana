/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import type { EuiSelectableOption } from '@elastic/eui';
import { EuiFilterButton, EuiNotificationBadge, EuiPopover, EuiSelectable } from '@elastic/eui';
import { FILTERS } from './translations';

export interface FilterOption {
  key: string;
  label: string;
  /** How many investigations selecting the option would show. Absent until the facets load. */
  count?: number;
}

export interface FilterOptionsListProps {
  label: string;
  options: readonly FilterOption[];
  selected: readonly string[];
  onChange: (selected: string[]) => void;
  /** Shows a search box over the options, for long lists such as users. */
  searchPlaceholder?: string;
  'data-test-subj': string;
}

export type MultiSelectFilterProps = FilterOptionsListProps;

const LIST_WIDTH = 280;

/** A checklist of a filter's options with their counts. Every filter is multi-select. */
const FilterOptionsList: React.FC<FilterOptionsListProps> = ({
  label,
  options,
  selected,
  onChange,
  searchPlaceholder,
  'data-test-subj': dataTestSubj,
}) => {
  const selectableOptions = useMemo(
    (): EuiSelectableOption[] =>
      options.map(({ key, label: optionLabel, count }) => ({
        key,
        label: optionLabel,
        checked: selected.includes(key) ? 'on' : undefined,
        append:
          count === undefined ? undefined : (
            <EuiNotificationBadge color="subdued">{count}</EuiNotificationBadge>
          ),
        'data-test-subj': `${dataTestSubj}Option-${key}`,
      })),
    [dataTestSubj, options, selected]
  );

  const searchProps = searchPlaceholder
    ? ({
        searchable: true,
        searchProps: { placeholder: searchPlaceholder, compressed: true },
      } as const)
    : {};

  const handleChange = useCallback(
    (next: EuiSelectableOption[]) =>
      onChange(next.flatMap(({ key, checked }) => (key && checked === 'on' ? [key] : []))),
    [onChange]
  );

  return (
    <EuiSelectable
      aria-label={label}
      options={selectableOptions}
      onChange={handleChange}
      {...searchProps}
      emptyMessage={FILTERS.noOptions}
      listProps={{ bordered: false }}
    >
      {(list, search) => (
        <div css={{ width: LIST_WIDTH }}>
          {search}
          {list}
        </div>
      )}
    </EuiSelectable>
  );
};

/**
 * A filter button opening its checklist. With nothing selected it counts the choices; with a
 * selection it counts what is selected, in the accent color.
 */
export const MultiSelectFilter: React.FC<MultiSelectFilterProps> = (props) => {
  const { label, options, selected, 'data-test-subj': dataTestSubj } = props;
  const [isOpen, setIsOpen] = useState(false);
  const toggle = useCallback(() => setIsOpen((open) => !open), []);
  const close = useCallback(() => setIsOpen(false), []);

  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={close}
      panelPaddingSize="none"
      aria-label={label}
      button={
        <EuiFilterButton
          iconType="chevronSingleDown"
          iconSide="right"
          onClick={toggle}
          isSelected={isOpen}
          grow={false}
          badgeColor="accent"
          numFilters={options.length}
          hasActiveFilters={selected.length > 0}
          numActiveFilters={selected.length}
          data-test-subj={dataTestSubj}
        >
          {label}
        </EuiFilterButton>
      }
    >
      <FilterOptionsList {...props} />
    </EuiPopover>
  );
};
