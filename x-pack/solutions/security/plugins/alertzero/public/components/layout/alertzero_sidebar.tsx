/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { ALERTZERO_WATCHES_SUBNAV_WIDTH } from './constants';

/**
 * Props for the sticky `EuiPageTemplate.Sidebar` of an AlertZero page. They are spread onto the
 * slot rather than wrapped in a component, because `EuiPageTemplate` finds its sidebar by the
 * type of its direct children. The max height follows the application scroll container, not the
 * viewport (see `WatchesSectionLayout`), so the nav stays pinned to the last scroll pixel. Nothing
 * between the sidebar and the chrome may set `overflow`.
 */
export const alertZeroSidebarProps = {
  paddingSize: 'none',
  minWidth: ALERTZERO_WATCHES_SUBNAV_WIDTH,
  sticky: true,
  css: css`
    max-block-size: calc(
      var(--kbn-layout--application-height, 100vh) -
        var(--kbn-layout--application-margin-top, 0px) -
        var(--kbn-layout--application-margin-bottom, 0px)
    ) !important;
  `,
} as const;
