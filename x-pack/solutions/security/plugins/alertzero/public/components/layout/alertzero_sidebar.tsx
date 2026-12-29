/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { ALERTZERO_APPLICATION_HEIGHT, ALERTZERO_WATCHES_SUBNAV_WIDTH } from './constants';

/**
 * Props for the sticky `EuiPageTemplate.Sidebar` of an AlertZero page. They are spread onto the
 * slot rather than wrapped in a component, because `EuiPageTemplate` finds its sidebar by the
 * type of its direct children. The max height is the application scroll container's, not the
 * viewport's, so the nav card stays pinned and ends level with the page card. Nothing between the
 * sidebar and the chrome may set `overflow`.
 */
export const alertZeroSidebarProps = {
  paddingSize: 'none',
  minWidth: ALERTZERO_WATCHES_SUBNAV_WIDTH,
  sticky: true,
  css: css`
    max-block-size: ${ALERTZERO_APPLICATION_HEIGHT} !important;
  `,
} as const;
