/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CSSProperties } from 'react';
import { i18n } from '@kbn/i18n';

export const BAR_HEIGHT = 40;

/** Places a tooltip anchor on the bar, from its runtime offset and width. */
export const anchorStyle = (position: CSSProperties): CSSProperties => ({
  position: 'absolute',
  top: 0,
  bottom: 0,
  minWidth: 3,
  ...position,
});

/** The position of the pointer on the bar, in percent of it; null when the bar has no width to say. */
export const percentAt = (bar: HTMLElement, clientX: number): number | null => {
  const { left, width } = bar.getBoundingClientRect();
  return width > 0 ? Math.min(100, Math.max(0, ((clientX - left) / width) * 100)) : null;
};

export const JUMP_HINT = i18n.translate(
  'xpack.digitalExperience.sessionDetail.waterfall.clickHint',
  { defaultMessage: 'Click to go to this visit' }
);
