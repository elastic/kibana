/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EventActorType } from '@kbn/agent-builder-common';
import type { TimelineItem } from './types';

// A Slack id can clash with a Kibana id, so an author is the id plus the system it comes from.
const authorKey = (id: string, originType?: string): string => `${originType ?? ''}:${id}`;

/**
 * Whether the conversation reads as one between several people, so each message shows who wrote
 * it: when any message was written by someone other than the current user. That covers two
 * authors, and a reader of someone else's conversation. Agents and system actors do not count, and
 * a message that is not saved yet is the current user's.
 */
export const isMultiUserConversation = (
  items: TimelineItem[],
  currentUserId: string | undefined
): boolean => {
  const authors = items.flatMap((item) => {
    if (item.kind !== 'userMessage' || item.isPending) return [];

    const { type, id, origin } = item.event.actor;
    const isPerson = type === EventActorType.user || type === EventActorType.external;
    return isPerson ? [authorKey(id, origin?.type)] : [];
  });

  // While the current user is loading, the first author stands in for them.
  const currentUser = currentUserId === undefined ? authors[0] : authorKey(currentUserId);
  return authors.some((author) => author !== currentUser);
};
