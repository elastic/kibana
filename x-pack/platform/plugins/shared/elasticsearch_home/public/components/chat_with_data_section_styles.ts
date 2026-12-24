/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';

// The AI tool logos are bundled as SVG URLs, so `EuiIcon` renders them as `<img>` and its
// `color` prop is ignored. Mask the SVG and paint it with a theme color so it follows color mode.
// Defaults to `textParagraph`.
export const brandIcon =
  (icon: string, color: 'textParagraph' | 'textSubdued' = 'textParagraph') =>
  ({ euiTheme }: UseEuiTheme) =>
    css`
      display: inline-block;
      inline-size: ${euiTheme.size.base};
      block-size: ${euiTheme.size.base};
      background-color: ${euiTheme.colors[color]};
      mask-image: url(${icon});
      mask-size: contain;
      mask-repeat: no-repeat;
      mask-position: center;
    `;
