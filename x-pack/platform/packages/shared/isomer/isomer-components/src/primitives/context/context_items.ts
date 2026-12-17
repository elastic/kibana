/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatDisplayValue } from '@elastic/isomer-sdk';

import { oneLine, type BadgeColor } from '../../lib';

export interface ContextItem {
  text: string;
  badge?: BadgeColor;
  time?: string;
}

export const relativeTime = (time: string, now?: Date): string =>
  formatDisplayValue({ raw: time, format: 'relativeTime' }, { now });

export const absoluteTime = (time: string): string =>
  `${formatDisplayValue({ raw: time, format: 'date' })} UTC`;

/** The item's text, followed by its time as `formatTime` writes it. */
export const itemText = (
  { text, time }: ContextItem,
  formatTime: (time: string) => string
): string => (time ? `${oneLine(text)} ${formatTime(time)}` : oneLine(text));

/** Items on one line for a surface that draws no badges, with each time written absolutely. */
export const joinedItems = (items: readonly ContextItem[], separator: string): string =>
  items.map((item) => itemText(item, absoluteTime)).join(separator);
