/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import { EuiButtonIcon, EuiFlexGroup, EuiText, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { FlyoutLoading } from '../../../shared/components/flyout_loading';
import { useFlyoutPagination } from '../../pagination/use_flyout_pagination';
import { useFlyoutMenuLeadingControls } from '../../../shared/hooks/use_flyout_menu_leading_controls';
import { FLYOUT_V2_DOCUMENT_PAGINATION_TEST_ID } from './test_ids';

const PAGINATION_ARIA_LABEL = i18n.translate(
  'xpack.securitySolution.flyoutV2.document.header.paginationAriaLabel',
  {
    defaultMessage: 'Navigate between documents',
  }
);

const PREVIOUS_DOCUMENT_ARIA_LABEL = i18n.translate(
  'xpack.securitySolution.flyoutV2.document.header.previousDocumentAriaLabel',
  {
    defaultMessage: 'Previous document',
  }
);

const NEXT_DOCUMENT_ARIA_LABEL = i18n.translate(
  'xpack.securitySolution.flyoutV2.document.header.nextDocumentAriaLabel',
  {
    defaultMessage: 'Next document',
  }
);

// Approximate widths of EUI's own controls at the start of the flyout menu bar, which the pager
// has to sit next to: the Back button (undo icon + "Back"), and the history popover button.
const BACK_BUTTON_WIDTH = 64;
const HISTORY_MENU_WIDTH = 40;

/**
 * Whether the current pagination slice has more than one document to step through.
 * Absent when the flyout was opened without a `PaginationStoreProvider`.
 */
export const useShowDocumentPagination = (): boolean => {
  const { totalDocumentCount, flyoutDocumentIndex } = useFlyoutPagination();
  return totalDocumentCount > 1 && flyoutDocumentIndex != null && flyoutDocumentIndex >= 0;
};

/**
 * Pager for the document flyout, rendered in the flyout's top menu bar: up/down chevrons around a
 * "{current} of {total}" counter. Reads the current index from the pagination store, so it stays
 * correct while the document body is still loading.
 *
 * Absolutely positioned relative to the flyout (the nearest positioned ancestor), at the start of
 * the menu bar and with the same block offset EUI applies to its close button, so it lines up with
 * it. Same approach as `FlyoutHeaderActions` on the opposite side. When the flyout has a Back
 * button (and history popover) at the start of the menu bar, the pager sits right after them.
 */
export const DocumentPagination = memo(() => {
  const { euiTheme } = useEuiTheme();
  const { hasBackButton, hasHistoryMenu } = useFlyoutMenuLeadingControls();
  const { flyoutDocumentIndex, totalDocumentCount, openDocumentFlyout } = useFlyoutPagination();
  const showPagination = useShowDocumentPagination();

  if (!showPagination || flyoutDocumentIndex == null) {
    return null;
  }

  // Next to the Back button (and the history popover) when the flyout has them, else at the start.
  const leadingControlsWidth =
    (hasBackButton ? BACK_BUTTON_WIDTH + euiTheme.base / 2 : 0) +
    (hasHistoryMenu ? HISTORY_MENU_WIDTH : 0);

  const pagerStyles = css`
    position: absolute;
    inset-inline-start: calc(${euiTheme.size.s} + ${leadingControlsWidth}px);
    inset-block-start: calc(${euiTheme.size.m} + ${euiTheme.border.width.thin});
    z-index: ${euiTheme.levels.content};
  `;

  return (
    <EuiFlexGroup
      css={pagerStyles}
      role="group"
      aria-label={PAGINATION_ARIA_LABEL}
      gutterSize="xs"
      alignItems="center"
      responsive={false}
      data-test-subj={FLYOUT_V2_DOCUMENT_PAGINATION_TEST_ID}
    >
      <EuiToolTip content={PREVIOUS_DOCUMENT_ARIA_LABEL} disableScreenReaderOutput>
        <EuiButtonIcon
          iconType="chevronSingleUp"
          color="text"
          size="xs"
          aria-label={PREVIOUS_DOCUMENT_ARIA_LABEL}
          isDisabled={flyoutDocumentIndex <= 0}
          onClick={() => openDocumentFlyout(flyoutDocumentIndex - 1)}
          data-test-subj="pagination-button-previous"
        />
      </EuiToolTip>
      <EuiText size="s" component="span">
        {i18n.translate('xpack.securitySolution.flyoutV2.document.header.paginationPosition', {
          defaultMessage: '{current} of {total}',
          values: { current: flyoutDocumentIndex + 1, total: totalDocumentCount },
        })}
      </EuiText>
      <EuiToolTip content={NEXT_DOCUMENT_ARIA_LABEL} disableScreenReaderOutput>
        <EuiButtonIcon
          iconType="chevronSingleDown"
          color="text"
          size="xs"
          aria-label={NEXT_DOCUMENT_ARIA_LABEL}
          isDisabled={flyoutDocumentIndex >= totalDocumentCount - 1}
          onClick={() => openDocumentFlyout(flyoutDocumentIndex + 1)}
          data-test-subj="pagination-button-next"
        />
      </EuiToolTip>
    </EuiFlexGroup>
  );
});

DocumentPagination.displayName = 'DocumentPagination';

/**
 * Pager only, for states where there is no document to render a full header for (loading the next
 * document, or it could not be resolved). It sits in the flyout's menu bar, so nothing else is
 * needed here.
 */
export const DocumentPaginationHeader = memo(() => <DocumentPagination />);

DocumentPaginationHeader.displayName = 'DocumentPaginationHeader';

/**
 * Centered spinner under the menu bar, shown while the next document is being resolved.
 */
export const DocumentPaginationLoading = memo(
  ({ 'data-test-subj': dataTestSubj }: { 'data-test-subj'?: string }) => (
    <>
      <DocumentPaginationHeader />
      <FlyoutLoading data-test-subj={dataTestSubj} />
    </>
  )
);

DocumentPaginationLoading.displayName = 'DocumentPaginationLoading';
