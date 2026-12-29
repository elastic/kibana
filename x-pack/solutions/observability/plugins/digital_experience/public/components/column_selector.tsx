/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiNotificationBadge,
  EuiPopover,
  EuiSelectable,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { EuiSelectableOption } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { APPLICATIONS_LIST_EBT_ELEMENTS, DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../ebt_constants';

const COLUMNS_LABEL = i18n.translate('xpack.digitalExperience.columnSelector.label', {
  defaultMessage: 'Columns',
});

const listCss = css({ inlineSize: 240 });

/** In `data`, which EuiSelectable keeps off the DOM, unlike other option keys. */
interface ColumnOptionData<TColumnId extends string> {
  data: { columnId: TColumnId };
}

/** A "Columns 6/9" button that opens a list to show or hide the table's optional columns. */
export function ColumnSelector<TColumnId extends string>({
  columns,
  visibleColumns,
  onChange,
  ebtElement = APPLICATIONS_LIST_EBT_ELEMENTS.COLUMN_SELECTOR,
  variant = 'button',
  totalColumns = columns.length,
  isOpen: controlledIsOpen,
  onOpenChange,
}: {
  columns: ReadonlyArray<{ id: TColumnId; label: string }>;
  visibleColumns: ReadonlySet<TColumnId>;
  onChange: (visibleColumnIds: TColumnId[]) => void;
  /** Names the table's selector in click telemetry. */
  ebtElement?: string;
  /** An icon button for a table's header, with the count in its tooltip. */
  variant?: 'button' | 'icon';
  /** The count the icon's tooltip gives: all of the table's columns, those that can't be hidden too. */
  totalColumns?: number;
  /**
   * Keeps the popover open as the caller says, for a selector that remounts when the columns do,
   * which would close it after each pick.
   */
  isOpen?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
}) {
  const [ownIsOpen, setOwnIsOpen] = useState(false);
  const isOpen = controlledIsOpen ?? ownIsOpen;
  const setIsOpen = (next: boolean | ((open: boolean) => boolean)) => {
    const value = typeof next === 'function' ? next(isOpen) : next;
    setOwnIsOpen(value);
    onOpenChange?.(value);
  };
  const shownColumns = totalColumns - columns.length + visibleColumns.size;
  const iconLabel = i18n.translate('xpack.digitalExperience.columnSelector.iconLabel', {
    defaultMessage: 'Columns, {shown} of {total} shown',
    values: { shown: shownColumns, total: totalColumns },
  });
  const popoverId = useGeneratedHtmlId({ prefix: 'digitalExperienceColumnSelector' });

  const options: Array<EuiSelectableOption<ColumnOptionData<TColumnId>>> = columns.map(
    ({ id, label }) => ({
      key: id,
      label,
      data: { columnId: id },
      checked: visibleColumns.has(id) ? 'on' : undefined,
      'data-test-subj': `digitalExperienceColumnSelectorOption-${id}`,
    })
  );

  return (
    <EuiPopover
      id={popoverId}
      aria-label={COLUMNS_LABEL}
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      anchorPosition="downRight"
      button={
        variant === 'icon' ? (
          <EuiToolTip content={iconLabel} disableScreenReaderOutput>
            <EuiButtonIcon
              data-test-subj="digitalExperienceColumnSelector"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SELECT_COLUMNS,
                element: ebtElement,
              })}
              size="xs"
              color="text"
              iconType="table"
              aria-label={iconLabel}
              aria-expanded={isOpen}
              onClick={() => setIsOpen((open) => !open)}
            />
          </EuiToolTip>
        ) : (
          <EuiButtonEmpty
            data-test-subj="digitalExperienceColumnSelector"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SELECT_COLUMNS,
              element: ebtElement,
            })}
            size="s"
            color="text"
            iconType="table"
            onClick={() => setIsOpen((open) => !open)}
          >
            {COLUMNS_LABEL}{' '}
            <EuiNotificationBadge color="subdued">
              {`${visibleColumns.size}/${columns.length}`}
            </EuiNotificationBadge>
          </EuiButtonEmpty>
        )
      }
    >
      <EuiSelectable<ColumnOptionData<TColumnId>>
        data-test-subj="digitalExperienceColumnSelectorList"
        aria-label={COLUMNS_LABEL}
        options={options}
        onChange={(newOptions) =>
          onChange(
            newOptions.filter(({ checked }) => checked === 'on').map(({ data }) => data.columnId)
          )
        }
        listProps={{ isVirtualized: false }}
      >
        {(list) => <div css={listCss}>{list}</div>}
      </EuiSelectable>
    </EuiPopover>
  );
}
