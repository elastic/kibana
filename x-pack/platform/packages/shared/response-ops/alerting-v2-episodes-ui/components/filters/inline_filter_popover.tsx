/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import { EuiSelectable, EuiPopoverTitle, EuiPopoverFooter } from '@elastic/eui';
import type { EuiSelectableOption } from '@elastic/eui';
import { css } from '@emotion/react';
import { KbnWarningCallout } from '@kbn/ui-callout';
import * as i18n from './translations';

const INLINE_FILTER_POPOVER_MIN_WIDTH = 220;

interface InlineFilterPopoverProps {
  options: Array<{ label: string; value: string; prepend?: React.ReactNode }>;
  selectedValues: string[];
  singleSelect: boolean;
  onSelectionChange: (values: string[]) => void;
  /** Custom row content (Cases-style badges). Label stays for a11y and search. */
  renderOption?: (option: EuiSelectableOption) => React.ReactNode;
  searchable?: boolean;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  emptyMessage: string;
  /** Replaces the options with a loading message. */
  isLoading?: boolean;
  /** Shows a spinner in the search field and keeps the options listed. */
  isSearching?: boolean;
  /** Warning shown under the options, such as options that could not all be loaded. */
  notice?: string;
  'data-test-subj': string;
}

export function InlineFilterPopover({
  options,
  selectedValues,
  singleSelect,
  onSelectionChange,
  renderOption,
  searchable = false,
  searchValue = '',
  onSearchChange,
  searchPlaceholder,
  emptyMessage,
  isLoading = false,
  isSearching = false,
  notice,
  'data-test-subj': dataTestSubj,
}: InlineFilterPopoverProps) {
  const selectableOptions: EuiSelectableOption[] = useMemo(
    () =>
      options.map((o) => {
        const checked = selectedValues.includes(o.value);
        return {
          key: o.value,
          label: o.label,
          prepend: o.prepend,
          checked: checked ? ('on' as const) : undefined,
          'data-test-subj': `${dataTestSubj}-option-${o.value}`,
        };
      }),
    [options, selectedValues, dataTestSubj]
  );

  const handleChange = useCallback(
    (newOptions: EuiSelectableOption[]) => {
      const selected = newOptions.filter((o) => o.checked === 'on').map((o) => String(o.key));
      if (singleSelect) {
        onSelectionChange(selected.length ? [selected[selected.length - 1]] : []);
      } else {
        onSelectionChange(selected);
      }
    },
    [singleSelect, onSelectionChange]
  );

  return (
    <EuiSelectable
      options={selectableOptions}
      singleSelection={singleSelect}
      isPreFiltered
      renderOption={renderOption}
      {...(searchable &&
        onSearchChange && {
          searchable,
          searchProps: {
            value: searchValue,
            onChange: onSearchChange,
            compressed: true,
            placeholder: searchPlaceholder,
            isLoading: isSearching,
          },
        })}
      onChange={handleChange}
      isLoading={isLoading}
      listProps={{
        onFocusBadge: false,
        paddingSize: 's',
        showIcons: true,
      }}
      emptyMessage={emptyMessage}
      aria-label={i18n.INLINE_FILTER_POPOVER_ARIA_LABEL}
    >
      {(list, search) => (
        <div
          css={css`
            width: ${INLINE_FILTER_POPOVER_MIN_WIDTH}px;
          `}
        >
          {searchable && <EuiPopoverTitle paddingSize="s">{search}</EuiPopoverTitle>}
          {list}
          {notice && (
            <EuiPopoverFooter paddingSize="s">
              <KbnWarningCallout
                size="s"
                title={notice}
                data-test-subj={`${dataTestSubj}-notice`}
              />
            </EuiPopoverFooter>
          )}
        </div>
      )}
    </EuiSelectable>
  );
}
