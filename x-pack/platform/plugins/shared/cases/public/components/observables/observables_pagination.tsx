/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPopover,
  EuiText,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { ObservablesList } from './use_observables_list';
import { OBSERVABLES_PAGE_SIZES } from './use_observables_list';
import * as i18n from './translations';

export type ObservablesPaginationProps = Pick<
  ObservablesList,
  | 'pageIndex'
  | 'pageSize'
  | 'total'
  | 'hasPreviousPage'
  | 'hasNextPage'
  | 'isPreviousData'
  | 'goToPreviousPage'
  | 'goToNextPage'
  | 'setPageSize'
> & {
  /** How many observables the current page shows. */
  pageItemCount: number;
};

/**
 * Rows per page, the range shown and previous / next buttons. Pages move with a cursor, so there
 * are no page numbers to jump to. The range is left out while the rows on screen still belong to
 * the page before, so it is never announced for the wrong rows.
 */
export const ObservablesPagination = ({
  pageIndex,
  pageSize,
  total,
  pageItemCount,
  hasPreviousPage,
  hasNextPage,
  isPreviousData,
  goToPreviousPage,
  goToNextPage,
  setPageSize,
}: ObservablesPaginationProps) => {
  const [isPageSizePopoverOpen, setIsPageSizePopoverOpen] = useState(false);
  const pageSizeMenuId = useGeneratedHtmlId({ prefix: 'observablesPageSize' });

  const closePageSizePopover = useCallback(() => setIsPageSizePopoverOpen(false), []);
  const togglePageSizePopover = useCallback(
    () => setIsPageSizePopoverOpen((isOpen) => !isOpen),
    []
  );

  const pageSizeItems = useMemo(
    () =>
      OBSERVABLES_PAGE_SIZES.map((size) => (
        <EuiContextMenuItem
          key={size}
          icon={size === pageSize ? 'check' : 'empty'}
          onClick={() => {
            closePageSizePopover();
            setPageSize(size);
          }}
          data-test-subj={`cases-observables-table-page-size-${size}`}
        >
          {i18n.OBSERVABLES_ROWS_PER_PAGE_OPTION(size)}
        </EuiContextMenuItem>
      )),
    [closePageSizePopover, pageSize, setPageSize]
  );

  const first = pageIndex * pageSize + 1;
  const last = pageIndex * pageSize + pageItemCount;

  return (
    <EuiFlexGroup
      justifyContent="spaceBetween"
      alignItems="center"
      responsive={false}
      gutterSize="s"
      data-test-subj="cases-observables-table-pagination"
    >
      <EuiFlexItem grow={false}>
        <EuiPopover
          aria-label={i18n.OBSERVABLES_ROWS_PER_PAGE_MENU}
          button={
            <EuiButtonEmpty
              size="xs"
              color="text"
              iconType="chevronSingleDown"
              iconSide="right"
              aria-controls={pageSizeMenuId}
              aria-expanded={isPageSizePopoverOpen}
              onClick={togglePageSizePopover}
              data-test-subj="cases-observables-table-page-size"
            >
              {i18n.OBSERVABLES_ROWS_PER_PAGE(pageSize)}
            </EuiButtonEmpty>
          }
          isOpen={isPageSizePopoverOpen}
          closePopover={closePageSizePopover}
          panelPaddingSize="none"
          anchorPosition="upRight"
        >
          <EuiContextMenuPanel id={pageSizeMenuId} items={pageSizeItems} />
        </EuiPopover>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <nav aria-label={i18n.OBSERVABLES_PAGINATION}>
          <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiText
                size="xs"
                aria-live="polite"
                data-test-subj="cases-observables-table-page-range"
              >
                {pageItemCount > 0 && !isPreviousData
                  ? i18n.OBSERVABLES_PAGE_RANGE(first, last, total)
                  : null}
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiToolTip content={i18n.OBSERVABLES_PREVIOUS_PAGE} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="chevronSingleLeft"
                  color="text"
                  aria-label={i18n.OBSERVABLES_PREVIOUS_PAGE}
                  isDisabled={!hasPreviousPage}
                  onClick={goToPreviousPage}
                  data-test-subj="cases-observables-table-previous-page"
                />
              </EuiToolTip>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiToolTip content={i18n.OBSERVABLES_NEXT_PAGE} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="chevronSingleRight"
                  color="text"
                  aria-label={i18n.OBSERVABLES_NEXT_PAGE}
                  isDisabled={!hasNextPage}
                  onClick={goToNextPage}
                  data-test-subj="cases-observables-table-next-page"
                />
              </EuiToolTip>
            </EuiFlexItem>
          </EuiFlexGroup>
        </nav>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

ObservablesPagination.displayName = 'ObservablesPagination';
