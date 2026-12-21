/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment';
import type { TimelineItem } from './types';
import { isAbortedTurn, isFailedTurn } from './timeline_item_utils';

export const itemDate = (item: TimelineItem): string =>
  item.kind === 'agentTurn' ? item.startedAt : item.event.created_at;

const findPreviousPersonOrThreadStart = (
  items: TimelineItem[],
  index: number
): TimelineItem | undefined => {
  for (let i = index - 1; i >= 0; i--) {
    if (items[i].kind === 'userMessage' || items[i].kind === 'threadStarted') return items[i];
  }
  return undefined;
};

/**
 * The date line goes before a person's message that is sent on a different day than the previous
 * person's message (or the start of the thread). The first message and replies never get one.
 */
export const showsDateDivider = (items: TimelineItem[], index: number): boolean => {
  const item = items[index];
  if (item.kind !== 'userMessage') return false;

  const previous = findPreviousPersonOrThreadStart(items, index);
  if (!previous) return false;

  return !moment(itemDate(item)).isSame(moment(itemDate(previous)), 'day');
};

export type TimelineSpace = 'xs' | 'l' | 'xl' | 'xlWithoutActions';

/**
 * The space above an item, or none when it is undefined. A person's message reserves its footer
 * row, so a reply directly under it needs none, and the next message after a person's is only 4px
 * away. A reply is followed by 32px, measured from the bottom of its own footer row; a failed or
 * aborted reply has no actions row, so it gets that row's height added to keep the same rhythm.
 */
export const spaceBefore = (
  previous: TimelineItem | undefined,
  item: TimelineItem
): TimelineSpace | undefined => {
  if (!previous) return undefined;
  if (previous.kind === 'agentTurn') {
    return isFailedTurn(previous) || isAbortedTurn(previous) ? 'xlWithoutActions' : 'xl';
  }
  if (previous.kind === 'userMessage' && item.kind === 'userMessage') return 'xs';
  if (previous.kind === 'userMessage' && item.kind === 'agentTurn') return undefined;
  return 'l';
};
