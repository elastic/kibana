/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { useContentListPagination, useContentListPhase } from '@kbn/content-list-provider';
import { PaginationComponent } from './pagination_component';
import { FooterSkeleton } from './skeleton/footer_skeleton';

/**
 * Props for the {@link ContentListFooter} component.
 */
export interface ContentListFooterProps {
  /** Optional `data-test-subj` attribute for testing. */
  'data-test-subj'?: string;
}

/** Pagination controls for a Content List. Renders nothing when pagination is disabled. */
export const ContentListFooter = ({
  'data-test-subj': dataTestSubj = 'contentListFooter',
}: ContentListFooterProps) => {
  const phase = useContentListPhase();
  const {
    isSupported,
    pageIndex,
    pageSize,
    totalItems,
    pageSizeOptions,
    setPageIndex,
    setPageSize,
  } = useContentListPagination();

  // Early exit if pagination is disabled. The `totalItems` guard is handled by
  // `PaginationComponent` itself, so we only check `isSupported` here.
  if (!isSupported) {
    return null;
  }

  // Phase-aware rendering:
  //   - 'initialLoad': a layout-matched skeleton so there's no vertical jump
  //     when the real pagination row replaces it.
  //   - 'filtered': pagination is meaningless when a filter returns zero
  //     results — the table itself renders "no items match" and the footer
  //     gets out of the way.
  //   - Other phases ('filtering', 'populated'): render the real pagination.
  //   - 'empty' never reaches this component — `<ContentList>` swaps the
  //     whole region to its `emptyState` node.
  if (phase === 'initialLoad') {
    return (
      <div data-test-subj={dataTestSubj}>
        <FooterSkeleton data-test-subj={`${dataTestSubj}-skeleton`} />
      </div>
    );
  }

  if (phase === 'filtered') {
    return null;
  }

  return (
    <div data-test-subj={dataTestSubj}>
      <PaginationComponent
        {...{ pageIndex, pageSize, totalItems, pageSizeOptions }}
        onPageChange={setPageIndex}
        onPageSizeChange={setPageSize}
      />
    </div>
  );
};
