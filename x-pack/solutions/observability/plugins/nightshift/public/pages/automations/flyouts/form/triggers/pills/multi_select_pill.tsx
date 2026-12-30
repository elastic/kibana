/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { getEbtProps } from '@kbn/ebt-click';
import { EuiBadge, EuiPopoverTitle, EuiSelectable, EuiText } from '@elastic/eui';
import { NIGHTSHIFT_EBT_ELEMENTS } from '../../../../../../common/ebt_constants';
import { PillPopover } from './pill_popover';

/**
 * Picks several values from a list. Selected values missing from the options, for example a rule
 * type that is no longer registered, stay listed so they can be removed. Each option reports a
 * click as `ebtAction`, with its value as the detail.
 */
export const MultiSelectPill = ({
  ariaLabel,
  label,
  values,
  options,
  onChange,
  searchPlaceholder,
  emptyMessage,
  testSubject,
  ebtAction,
  readOnly = false,
}: {
  ariaLabel: string;
  label: string;
  values: string[];
  options: Array<{ value: string; label: string }>;
  onChange: (values: string[]) => void;
  searchPlaceholder: string;
  emptyMessage?: string;
  testSubject: string;
  ebtAction: string;
  readOnly?: boolean;
}) => {
  if (readOnly) return <EuiBadge>{label}</EuiBadge>;
  const missing = values
    .filter((value) => !options.some((option) => option.value === value))
    .map((value) => ({ value, label: value }));
  return (
    <PillPopover ariaLabel={ariaLabel} label={label} testSubject={testSubject}>
      {() => (
        <EuiSelectable<{ value: string }>
          aria-label={ariaLabel}
          searchable
          searchProps={{ placeholder: searchPlaceholder, compressed: true }}
          options={[...options, ...missing].map((option) => ({
            key: option.value,
            value: option.value,
            label: option.label,
            checked: values.includes(option.value) ? 'on' : undefined,
            ...getEbtProps({
              action: ebtAction,
              element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_FORM,
              detail: option.value,
            }),
          }))}
          onChange={(next) =>
            onChange(next.filter(({ checked }) => checked === 'on').map(({ value }) => value))
          }
          emptyMessage={
            emptyMessage ? (
              <EuiText size="xs" color="subdued">
                {emptyMessage}
              </EuiText>
            ) : undefined
          }
          listProps={{ bordered: false, paddingSize: 's' }}
          height={300}
          data-test-subj={`${testSubject}List`}
        >
          {(list, search) => (
            <div css={{ width: 300 }}>
              <EuiPopoverTitle paddingSize="s">{search}</EuiPopoverTitle>
              {list}
            </div>
          )}
        </EuiSelectable>
      )}
    </PillPopover>
  );
};
