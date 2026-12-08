/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFilterButton, EuiPopover, EuiSelectable, EuiText } from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';

export interface PlainFilterOption {
  value: string;
  label: string;
  count: number;
  /** Listed first, ahead of the sorted names (for example "No team"). */
  pinned?: boolean;
}

const WIDTH = 320;

/**
 * A multi-select filter: a searchable list of names with how many investigations each has. Used
 * by the Team and Service filters of Investigations and Home.
 */
export const PlainFilter = ({
  label,
  options,
  values,
  onChange,
  isLoading,
  testSubject,
}: {
  label: string;
  options: readonly PlainFilterOption[];
  values: readonly string[];
  onChange: (values: string[]) => void;
  isLoading?: boolean;
  testSubject: string;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const chosen = new Set(values);
  const sorted = [
    ...options.filter(({ pinned }) => pinned),
    ...options
      .filter(({ pinned }) => !pinned)
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
  ];
  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      anchorPosition="downLeft"
      button={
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
      }
    >
      <EuiSelectable
        aria-label={label}
        searchable
        searchProps={{
          compressed: true,
          placeholder: i18n.translate('xpack.nightshift.plainFilter.search', {
            defaultMessage: 'Search {label}',
            values: { label: label.toLowerCase() },
          }),
          'data-test-subj': `${testSubject}Search`,
        }}
        options={sorted.map((option) => ({
          key: option.value,
          label: option.label,
          // The full name on hover, for names the list has to cut.
          title: option.label,
          append: (
            <EuiText size="xs" color="subdued">
              {option.count}
            </EuiText>
          ),
          checked: chosen.has(option.value) ? ('on' as const) : undefined,
          'data-test-subj': `${testSubject}Option-${option.value}`,
        }))}
        isLoading={isLoading}
        listProps={{ isVirtualized: false, bordered: false, rowHeight: 32 }}
        onChange={(next) =>
          onChange(next.filter(({ checked }) => checked === 'on').map(({ key }) => key as string))
        }
      >
        {(list, search) => (
          <div
            data-test-subj={`${testSubject}Panel`}
            style={{ width: WIDTH }}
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
