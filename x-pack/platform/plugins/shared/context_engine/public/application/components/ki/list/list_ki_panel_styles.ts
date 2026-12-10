/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { useMemo } from 'react';

/** Under this width the list and the viewer stack in one column. */
const KNOWLEDGE_DOCUMENTS_NARROW_BREAKPOINT = '1100px';
const narrowMedia = `@media (max-width: ${KNOWLEDGE_DOCUMENTS_NARROW_BREAKPOINT})`;

/** The tree column; the filters row uses it too, so the search box is as wide as the tree. */
export const KNOWLEDGE_DOCUMENTS_LIST_COLUMN = 'minmax(300px, 380px)';
export const KNOWLEDGE_DOCUMENTS_NARROW_MEDIA = narrowMedia;

export const useListKiPanelStyles = () => {
  const { euiTheme } = useEuiTheme();

  return useMemo(
    () => ({
      panel: css({
        borderRadius: euiTheme.border.radius.panel,
      }),
      split: css({
        display: 'grid',
        gridTemplateColumns: `${KNOWLEDGE_DOCUMENTS_LIST_COLUMN} minmax(0, 1fr)`,
        gap: euiTheme.size.base,
        alignItems: 'start',
        marginTop: euiTheme.size.base,
        [narrowMedia]: {
          gridTemplateColumns: 'minmax(0, 1fr)',
        },
      }),
      list: css({
        // The tree grows with its content and the page scrolls; the viewer beside it is sticky.
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: euiTheme.colors.backgroundBasePlain,
        border: `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain}`,
        borderRadius: euiTheme.border.radius.panel,
        // Clips the edge-to-edge row backgrounds to the rounded corners.
        overflow: 'hidden',
      }),
      listNote: css({
        padding: `0 ${euiTheme.size.m} ${euiTheme.size.s}`,
      }),
      viewerColumn: css({
        position: 'sticky',
        top: `calc(var(--euiFixedHeadersOffset, 0px) + ${euiTheme.size.base})`,
        minWidth: 0,
        [narrowMedia]: {
          position: 'static',
          // One column: the open document comes first, the list below it.
          order: -1,
        },
      }),
      // Nothing open: in one column the tree comes first, without an empty viewer above it.
      viewerColumnPlaceholder: css({
        [narrowMedia]: {
          display: 'none',
        },
      }),
    }),
    [euiTheme]
  );
};
