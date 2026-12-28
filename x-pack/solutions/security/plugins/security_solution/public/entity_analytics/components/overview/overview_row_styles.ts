/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';

/**
 * For the link of a row: it stretches over the whole row, so a click anywhere on the row follows
 * it. The row (`li` of `OverviewSection`) is its positioned ancestor.
 */
export const stretchedLinkCss = css`
  &::after {
    content: '';
    position: absolute;
    inset: 0;
  }
`;

/** For what must stay above the stretched link, such as a bar's parts or an icon with a tooltip. */
export const aboveStretchedLinkCss = css`
  position: relative;
`;

/**
 * For an action that takes room only while its row is hovered or focused. It stays above the
 * stretched link, so a click on it is not taken by the link. The row is the `li` of
 * `OverviewSection`.
 */
export const hoverActionCss = css`
  ${aboveStretchedLinkCss}
  display: none;
  li:hover &,
  li:focus-within & {
    display: flex;
  }
`;
