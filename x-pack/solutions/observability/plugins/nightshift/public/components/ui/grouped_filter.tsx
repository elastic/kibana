/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiFilterButton,
  EuiPopover,
  EuiSelectable,
  EuiText,
  type EuiSelectableOption,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';

/**
 * A filter whose options are split under "Active" and "Discovered" headings, each
 * option with a badge and a count, and a search box that looks across both groups. One component
 * for the Team and Service filters, so every page that has them reads the same. Single-choice by
 * default (with an "Any" row); pass `multiple` for a multi-select filter button, as the
 * Investigations and Home filters use.
 */

export interface GroupedFilterOption {
  value: string;
  label: string;
  group: 'confirmed' | 'known' | 'suggested';
  count: number;
  /** The badge the lists show for it (Confirmed, Seen in data, Suggested). */
  badge?: React.ReactNode;
  /** Multi-select only: listed first, outside the two groups (for example "No team"). */
  pinned?: boolean;
}

export const GROUPED_FILTER_ANY = '__any__';
/** Wide enough for names like "Control Plane - Serverless Core". */
export const GROUPED_FILTER_WIDTH = 420;

const GROUP_LABELS = {
  active: i18n.translate('xpack.nightshift.groupedFilter.active', {
    defaultMessage: 'Active',
  }),
  suggested: i18n.translate('xpack.nightshift.groupedFilter.suggested', {
    defaultMessage: 'Discovered',
  }),
};

/**
 * Active (confirmed and known) first, then Discovered, matching the two tabs; within a group by
 * count, then name. Empty groups are kept here and left out by the callers.
 */
export const groupFilterOptions = (options: readonly GroupedFilterOption[]) =>
  (['active', 'suggested'] as const).map((group) => ({
    group,
    label: GROUP_LABELS[group],
    options: options
      .filter((option) => (option.group === 'suggested' ? 'suggested' : 'active') === group)
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
  }));

export const GroupedFilter = ({
  label,
  anyLabel,
  options,
  value,
  onChange,
  multiple,
  values,
  onChangeMany,
  isLoading,
  testSubject,
}: {
  label: string;
  anyLabel: string;
  options: readonly GroupedFilterOption[];
  value?: string | undefined;
  onChange?: (value: string | undefined) => void;
  /** Multi-select mode: `values` and `onChangeMany` replace `value` and `onChange`. */
  multiple?: boolean;
  values?: readonly string[];
  onChangeMany?: (values: string[]) => void;
  isLoading?: boolean;
  testSubject: string;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const selected = options.find((option) => option.value === value);
  const chosen = new Set(values ?? []);
  const toItem = (option: GroupedFilterOption): EuiSelectableOption => ({
    key: option.value,
    label: option.label,
    // The full name on hover, for names the list has to cut.
    title: option.label,
    prepend: option.badge,
    append: (
      <EuiText size="xs" color="subdued">
        {option.count}
      </EuiText>
    ),
    checked: (multiple ? chosen.has(option.value) : option.value === value) ? 'on' : undefined,
    'data-test-subj': `${testSubject}Option-${option.value}`,
  });
  const items: EuiSelectableOption[] = [
    ...(multiple
      ? options.filter(({ pinned }) => pinned).map(toItem)
      : [
          {
            key: GROUPED_FILTER_ANY,
            label: anyLabel,
            checked: selected ? undefined : ('on' as const),
            'data-test-subj': `${testSubject}Option-${GROUPED_FILTER_ANY}`,
          },
        ]),
    ...groupFilterOptions(options.filter(({ pinned }) => !(multiple && pinned))).flatMap(
      ({ group, label: heading, options: inGroup }) =>
        inGroup.length === 0
          ? []
          : [
              { key: `group-${group}`, label: heading, isGroupLabel: true } as EuiSelectableOption,
              ...inGroup.map(toItem),
            ]
    ),
  ];
  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      anchorPosition="downLeft"
      button={
        multiple ? (
          <EuiFilterButton
            data-test-subj={testSubject}
            iconType="chevronSingleDown"
            isSelected={isOpen}
            hasActiveFilters={chosen.size > 0}
            numActiveFilters={chosen.size}
            onClick={() => setIsOpen((open) => !open)}
          >
            {label}
          </EuiFilterButton>
        ) : (
          <EuiButton
            size="s"
            color="text"
            iconType="chevronSingleDown"
            iconSide="right"
            aria-label={label}
            onClick={() => setIsOpen((open) => !open)}
            data-test-subj={testSubject}
          >
            <span
              className={css`
                opacity: 0.7;
              `}
            >
              {label}:
            </span>{' '}
            <strong>{selected?.label ?? anyLabel}</strong>
          </EuiButton>
        )
      }
    >
      <EuiSelectable
        aria-label={label}
        searchable
        searchProps={{
          compressed: true,
          placeholder: i18n.translate('xpack.nightshift.groupedFilter.search', {
            defaultMessage: 'Search {label}',
            values: { label: label.toLowerCase() },
          }),
          'data-test-subj': `${testSubject}Search`,
        }}
        options={items}
        singleSelection={multiple ? false : 'always'}
        isLoading={isLoading}
        listProps={{ isVirtualized: false, bordered: false, rowHeight: 32 }}
        onChange={(next) => {
          if (multiple) {
            onChangeMany?.(
              next
                .filter(({ checked, isGroupLabel }) => checked === 'on' && !isGroupLabel)
                .map(({ key }) => key as string)
            );
            return;
          }
          const picked = next.find(({ checked }) => checked === 'on');
          onChange?.(picked && picked.key !== GROUPED_FILTER_ANY ? picked.key : undefined);
          setIsOpen(false);
        }}
      >
        {(list, search) => (
          <div
            data-test-subj={`${testSubject}Panel`}
            style={{ width: GROUPED_FILTER_WIDTH }}
            className={css`
              max-width: 90vw;
            `}
          >
            <div
              className={css`
                padding: 8px;
              `}
            >
              {search}
            </div>
            <div
              className={css`
                max-block-size: 360px;
                overflow-y: auto;
              `}
            >
              {list}
            </div>
          </div>
        )}
      </EuiSelectable>
    </EuiPopover>
  );
};
