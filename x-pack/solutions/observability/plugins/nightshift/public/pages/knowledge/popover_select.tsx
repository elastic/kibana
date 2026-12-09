/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButton,
  EuiNotificationBadge,
  EuiPopover,
  EuiSelectable,
  EuiText,
  type EuiSelectableOption,
} from '@elastic/eui';
import { css } from '@emotion/css';

const DIMMED = css`
  opacity: 0.55;
`;

export interface PopoverSelectOption<Value extends string> {
  value: Value;
  label: string;
  /** An icon, logo or dot shown before the label. */
  icon?: React.ReactNode;
  /** How many records have it, shown at the end of the row. */
  count?: number;
  /** Text at the end of the row instead of a count, e.g. "14 values". */
  note?: string;
  /** A small muted number badge after the label, in the list and on the button when picked. */
  badge?: number;
  /** Muted, for an option that would change nothing. Still selectable. */
  dimmed?: boolean;
  /** The tooltip, when it should say more than the label. */
  title?: string;
}

/** Wide enough for the longest label without stretching across the page. */
export const POPOVER_SELECT_WIDTH = 240;

/**
 * A single choice from a short list, as a button that opens a popover list. It is what replaces the
 * browser's own select menu: the button says what is picked, the list can carry icons, and it is
 * the same control Kibana uses for its other pickers.
 */
export const PopoverSelect = <Value extends string>({
  label,
  prefix,
  options,
  value,
  onChange,
  fullWidth = false,
  isDisabled = false,
  testSubject,
  ariaLabel,
}: {
  /** What the control is for, e.g. "Group by"; shown before the current value on the button. */
  label?: string;
  /** Overrides the button text (defaults to the selected option's label). */
  prefix?: string;
  options: Array<PopoverSelectOption<Value>>;
  value: Value | undefined;
  onChange: (value: Value) => void;
  fullWidth?: boolean;
  isDisabled?: boolean;
  testSubject: string;
  ariaLabel?: string;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const selected = options.find((option) => option.value === value);
  const selectable: Array<EuiSelectableOption<{ value: Value }>> = options.map((option) => ({
    key: option.value,
    value: option.value,
    label: option.label,
    prepend: option.icon,
    append:
      option.badge !== undefined ? (
        <EuiNotificationBadge color="subdued" size="s">
          {option.badge}
        </EuiNotificationBadge>
      ) : option.note !== undefined || option.count !== undefined ? (
        <EuiText size="xs" color="subdued">
          {option.note ?? option.count}
        </EuiText>
      ) : undefined,
    className: option.dimmed ? DIMMED : undefined,
    title: option.title ?? option.label,
    checked: option.value === value ? 'on' : undefined,
    'data-test-subj': `${testSubject}Option-${option.value}`,
  }));
  const text = prefix ?? selected?.label ?? '';
  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      anchorPosition="downLeft"
      display={fullWidth ? 'block' : 'inlineBlock'}
      button={
        <EuiButton
          size="s"
          color="text"
          iconType="chevronSingleDown"
          iconSide="right"
          isDisabled={isDisabled}
          fullWidth={fullWidth}
          aria-label={ariaLabel ?? label}
          onClick={() => setIsOpen((open) => !open)}
          data-test-subj={testSubject}
        >
          {label ? (
            <>
              <span
                className={css`
                  opacity: 0.7;
                `}
              >
                {label}:
              </span>{' '}
              <strong>{text}</strong>
              {selected?.badge !== undefined ? (
                <>
                  {' '}
                  <EuiNotificationBadge color="subdued" size="s">
                    {selected.badge}
                  </EuiNotificationBadge>
                </>
              ) : null}
            </>
          ) : (
            text || ' '
          )}
        </EuiButton>
      }
    >
      <EuiSelectable<{ value: Value }>
        aria-label={ariaLabel ?? label ?? 'Options'}
        options={selectable}
        singleSelection="always"
        listProps={{ isVirtualized: false, bordered: false, rowHeight: 32 }}
        onChange={(next) => {
          const picked = next.find(({ checked }) => checked === 'on');
          if (picked?.value !== undefined) {
            onChange(picked.value);
          }
          setIsOpen(false);
        }}
      >
        {(list) => (
          <div
            data-test-subj={`${testSubject}Panel`}
            style={{ width: POPOVER_SELECT_WIDTH }}
            className={css`
              max-block-size: 320px;
              overflow-y: auto;
            `}
          >
            {list}
          </div>
        )}
      </EuiSelectable>
    </EuiPopover>
  );
};
