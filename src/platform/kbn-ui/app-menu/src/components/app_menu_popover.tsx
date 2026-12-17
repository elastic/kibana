/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect, useMemo, useState, type ReactElement } from 'react';
import {
  EuiContextMenu,
  EuiFieldSearch,
  EuiPopover,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  type PopoverAnchorPosition,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { asOptionalPlainText, asPlainText } from '../as_plain_text';
import { getPopoverPanels, getTooltip } from '../utils';
import { APP_MENU_TEST_SUBJECTS } from '../test_subjects';
import type {
  AppMenuItemType,
  AppMenuPopoverItem,
  AppMenuPrimaryActionItem,
  AppMenuSwitch,
} from '../types';

interface AppMenuContextMenuProps {
  tooltipContent?: string | (() => string | undefined);
  tooltipTitle?: string | (() => string | undefined);
  anchorElement: ReactElement;
  anchorDomElement?: HTMLElement;
  items: AppMenuPopoverItem[];
  staticItems?: AppMenuItemType[];
  isOpen: boolean;
  popoverWidth?: number;
  searchable?: boolean;
  searchPlaceholder?: string;
  primaryActionItem?: AppMenuPrimaryActionItem;
  switchConfig?: AppMenuSwitch;
  popoverTestId?: string;
  anchorPosition?: PopoverAnchorPosition;
  repositionToCrossAxis?: boolean;
  onClose: () => void;
  onCloseOverflowButton?: () => void;
}

export const AppMenuPopover = ({
  items,
  staticItems,
  anchorElement,
  anchorDomElement,
  tooltipContent,
  tooltipTitle,
  isOpen,
  popoverWidth,
  searchable = false,
  searchPlaceholder,
  primaryActionItem,
  switchConfig,
  popoverTestId = APP_MENU_TEST_SUBJECTS.popover,
  anchorPosition = 'downLeft',
  repositionToCrossAxis,
  onClose,
  onCloseOverflowButton,
}: AppMenuContextMenuProps) => {
  const { euiTheme } = useEuiTheme();
  const [searchValue, setSearchValue] = useState('');

  useEffect(() => {
    if (!isOpen) setSearchValue('');
  }, [isOpen]);

  const normalizedQuery = searchValue.trim().toLowerCase();
  const { listItems, footerItems } = useMemo(() => {
    if (!searchable) {
      return { listItems: items, footerItems: [] as AppMenuPopoverItem[] };
    }

    const footer = items.filter((item) => item.pinned);
    const list = items.filter((item) => {
      if (item.pinned) return false;
      if (!normalizedQuery) return true;
      const label = asPlainText(item.label).toLowerCase();
      const description = (asOptionalPlainText(item.description) ?? '').toLowerCase();
      return label.includes(normalizedQuery) || description.includes(normalizedQuery);
    });
    return { listItems: list, footerItems: footer };
  }, [items, normalizedQuery, searchable]);

  const panels = useMemo(
    () =>
      getPopoverPanels({
        items: listItems,
        staticItems,
        primaryActionItem,
        switchConfig,
        rootPanelWidth: popoverWidth,
        rootPopoverTestId: popoverTestId,
        onClose,
        onCloseOverflowButton,
        anchorDomElement,
      }),
    [
      listItems,
      staticItems,
      primaryActionItem,
      switchConfig,
      popoverWidth,
      popoverTestId,
      onClose,
      onCloseOverflowButton,
      anchorDomElement,
    ]
  );

  const footerPanels = useMemo(
    () =>
      footerItems.length === 0
        ? []
        : getPopoverPanels({
            items: footerItems,
            rootPanelWidth: popoverWidth,
            onClose,
            onCloseOverflowButton,
            anchorDomElement,
          }),
    [anchorDomElement, footerItems, onClose, onCloseOverflowButton, popoverWidth]
  );

  if (!searchable && panels.length === 0) {
    return null;
  }

  const { content, title } = getTooltip({ tooltipContent, tooltipTitle });
  const showTooltip = Boolean(content || title);

  const button = showTooltip ? (
    <EuiToolTip content={content} title={title}>
      {anchorElement}
    </EuiToolTip>
  ) : (
    anchorElement
  );

  const menu = <EuiContextMenu initialPanelId={0} panels={panels} css={contextMenuCss} />;

  const scrollsWithContent = items.some((item) => item.searchable);
  const searchFieldId = `${popoverTestId}-search`;
  const resolvedSearchPlaceholder =
    searchPlaceholder ??
    i18n.translate('kbnUI.appMenu.searchPlaceholder', { defaultMessage: 'Search' });

  return (
    <EuiPopover
      button={button}
      isOpen={isOpen}
      closePopover={onClose}
      panelPaddingSize="none"
      hasArrow={false}
      anchorPosition={anchorPosition}
      aria-label={title || content}
      repositionToCrossAxis={repositionToCrossAxis}
      initialFocus={searchable ? `[data-test-subj="${searchFieldId}"]` : undefined}
    >
      {searchable ? (
        <div
          css={css`
            width: ${popoverWidth ?? 320}px;
            max-width: 100%;
          `}
        >
          <div
            css={css`
              padding: ${euiTheme.size.s};
            `}
          >
            <EuiFieldSearch
              compressed
              fullWidth
              incremental
              value={searchValue}
              onChange={(event) => setSearchValue(event.target.value)}
              placeholder={resolvedSearchPlaceholder}
              aria-label={resolvedSearchPlaceholder}
              data-test-subj={searchFieldId}
            />
          </div>
          <div css={scrollableListCss}>
            {listItems.length === 0 ? (
              <EuiText
                size="s"
                color="subdued"
                css={css`
                  padding: ${euiTheme.size.s};
                  padding-block-start: 0;
                `}
              >
                {i18n.translate('kbnUI.appMenu.noMatchingItems', {
                  defaultMessage: 'No matching items',
                })}
              </EuiText>
            ) : (
              menu
            )}
          </div>
          {footerPanels.length > 0 ? (
            <EuiContextMenu initialPanelId={0} panels={footerPanels} css={contextMenuCss} />
          ) : null}
        </div>
      ) : scrollsWithContent ? (
        <div css={scrollableListCss}>{menu}</div>
      ) : (
        menu
      )}
    </EuiPopover>
  );
};

const contextMenuCss = { minWidth: 180 };

const scrollableListCss = css`
  max-height: min(320px, 50vh);
  overflow-y: auto;
  .euiContextMenuItem__text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`;
