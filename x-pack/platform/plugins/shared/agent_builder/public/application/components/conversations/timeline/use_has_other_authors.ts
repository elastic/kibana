/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { ConversationEvent, EventActor } from '@kbn/agent-builder-common';
import { EventActorType, isUserMessageEvent } from '@kbn/agent-builder-common';
import { useConversation } from '../../../hooks/use_conversation';
import { useCurrentUser } from '../../../hooks/use_current_user';

// A Slack id can clash with a Kibana id, so an author is the id plus the system it comes from.
const authorKey = ({ id, origin }: Pick<EventActor, 'id' | 'origin'>): string =>
  `${origin?.type ?? ''}:${id}`;

const isPerson = ({ type }: EventActor): boolean =>
  type === EventActorType.user || type === EventActorType.external;

/**
 * Whether a person other than the current user wrote a message. Until the current user loads, the
 * first author stands in for them.
 */
export const hasOtherAuthors = (
  events: ConversationEvent[],
  currentUserId: string | undefined
): boolean => {
  const authors = events
    .filter(isUserMessageEvent)
    .map(({ actor }) => actor)
    .filter(isPerson)
    .map(authorKey);
  const currentUser = currentUserId === undefined ? authors[0] : authorKey({ id: currentUserId });
  return authors.some((author) => author !== currentUser);
};

/** Whether the open conversation has a message from someone other than the current user. */
export const useHasOtherAuthors = (): boolean => {
  const { conversation } = useConversation();
  const { currentUser } = useCurrentUser();
  const events = conversation?.events;
  const currentUserId = currentUser?.uid;
  return useMemo(() => hasOtherAuthors(events ?? [], currentUserId), [events, currentUserId]);
};
