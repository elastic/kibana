/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { useMemo } from 'react';

/** Below this the title gets too narrow to read next to the Content / Document toggle. */
const TITLE_MIN_WIDTH = '200px';

export const useKiViewerStyles = () => {
  const { euiTheme } = useEuiTheme();

  return useMemo(
    () => ({
      panel: css({
        borderRadius: euiTheme.border.radius.panel,
      }),
      titleRow: css({
        gap: euiTheme.size.m,
        marginBottom: euiTheme.size.m,
      }),
      // The title keeps a readable width; when the row is too narrow, the toggle wraps below it.
      titleItem: css({
        flex: `1 1 ${TITLE_MIN_WIDTH}`,
        minWidth: 0,
      }),
      breadcrumb: css({
        marginBottom: euiTheme.size.xs,
      }),
      title: css({
        overflowWrap: 'anywhere',
      }),
      badgesRow: css({
        marginBottom: euiTheme.size.base,
      }),
      details: css({
        marginTop: euiTheme.size.base,
        paddingTop: euiTheme.size.m,
        borderTop: `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain}`,
      }),
      detailsTitle: css({
        fontWeight: euiTheme.font.weight.bold,
      }),
      // A multi-line button link has its baseline on the last line, which pushes the title down.
      connectionsList: css({
        alignItems: 'start',
      }),
      actions: css({
        marginTop: euiTheme.size.l,
      }),
    }),
    [euiTheme]
  );
};
