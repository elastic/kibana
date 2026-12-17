/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StyleHandle } from '@elastic/distillate';
import { isomerDistillery } from '@kbn/isomer-theme';

export const DOT_COLORS = ['neutral', 'primary', 'success', 'warning', 'risk', 'danger'] as const;

export type DotColor = (typeof DOT_COLORS)[number];

const { handles } = isomerDistillery.createStyleModule(
  'componentsDot',
  ({ css, tokens: { color, size } }) => ({
    dot: css`
      display: inline-block;
      flex: none;
      width: ${size.s};
      height: ${size.s};
      border-radius: 50%;
    `,
    neutral: css`
      background: ${color.background.filled.neutral};
    `,
    primary: css`
      background: ${color.background.filled.primary};
    `,
    success: css`
      background: ${color.background.filled.success};
    `,
    warning: css`
      background: ${color.background.filled.warning};
    `,
    risk: css`
      background: ${color.background.filled.risk};
    `,
    danger: css`
      background: ${color.background.filled.danger};
    `,
  })
);

/** The style handles of a small filled circle of `color`. */
export const dotHandles = (color: DotColor): StyleHandle[] => [handles.dot, handles[color]];
