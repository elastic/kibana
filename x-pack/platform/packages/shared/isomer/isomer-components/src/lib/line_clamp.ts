/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StyleHandle } from '@elastic/distillate';
import { z } from '@elastic/isomer-sdk';
import { isomerDistillery } from '@kbn/isomer-theme';

/** The most lines a drawn block shows before it ends with an ellipsis. */
export const lineClamp = () =>
  z
    .literal([1, 2, 3])
    .optional()
    .describe(
      'The most lines to draw, ending with an ellipsis. Text, Markdown and Slack show it whole.'
    );

export type LineClamp = z.infer<ReturnType<typeof lineClamp>>;

const { handles } = isomerDistillery.createStyleModule('componentsLineClamp', ({ css }) => {
  const clamp = (lines: number) => css`
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: ${lines};

    /* A clipped link must be visible while it has keyboard focus. */
    &:has(:focus-visible) {
      overflow: visible;
      -webkit-line-clamp: none;
    }
  `;
  return { lines1: clamp(1), lines2: clamp(2), lines3: clamp(3) };
});

/** The style handle that clamps a block to `lines`, if any. */
export const lineClampHandle = (lines: LineClamp): StyleHandle | undefined =>
  lines ? handles[`lines${lines}`] : undefined;
