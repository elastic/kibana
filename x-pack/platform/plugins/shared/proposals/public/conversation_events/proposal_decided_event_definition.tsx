/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { lazy, Suspense, type ComponentType } from 'react';
import { EuiAvatar, EuiLoadingSpinner } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type {
  ConversationEventHeaderData,
  ConversationEventUIDefinition,
} from '@kbn/agent-builder-browser';
import {
  EventActorType,
  getEventActorDisplayName,
  type EventActor,
} from '@kbn/agent-builder-common';
import { PROPOSAL_DECIDED_EVENT_TYPE, type ProposalDecidedEventData } from '@kbn/proposals-common';
import { getProposalDecisionLabel } from './decision_label';

// The event renders the live proposal card when opened, which is too much to load with the plugin.
const LazyProposalDecidedEvent = lazy(() =>
  import('./proposal_decided_event').then(({ ProposalDecidedEvent }) => ({
    default: ProposalDecidedEvent,
  }))
);

const LazyProposalDecidedEventAvatar = lazy(() =>
  import('./proposal_decided_event_avatar').then(({ ProposalDecidedEventAvatar }) => ({
    default: ProposalDecidedEventAvatar,
  }))
);

const UNKNOWN_ACTOR = i18n.translate('xpack.proposals.decidedEvent.unknownActor', {
  defaultMessage: 'A user',
});

/**
 * One component per author, so the avatar is not remounted each time the timeline asks for the
 * header. The timeline names the event's author beside it, so the avatar is theirs too.
 */
const avatarIcons = new Map<string, ComponentType>();

const getAvatarIcon = (actor: EventActor, name: string): ComponentType => {
  const uid = actor.type === EventActorType.user && !actor.origin ? actor.id : undefined;
  const key = `${uid ?? ''}|${name}`;
  const cached = avatarIcons.get(key);
  if (cached) {
    return cached;
  }
  const AvatarIcon = () => (
    <Suspense fallback={<EuiAvatar size="s" name={name} />}>
      <LazyProposalDecidedEventAvatar uid={uid} name={name} />
    </Suspense>
  );
  avatarIcons.set(key, AvatarIcon);
  return AvatarIcon;
};

/**
 * The header the timeline shows: the author's avatar and name, with what happened left to the
 * body, as on a chat message. An automatic approval was nobody's call, so it keeps an icon.
 */
export const getProposalDecidedEventHeader = (
  data: ProposalDecidedEventData,
  actor: EventActor
): ConversationEventHeaderData => {
  if (data.decisionMode === 'auto') {
    return { icon: 'checkCircle', iconTitle: getProposalDecisionLabel(data) };
  }
  const name = getEventActorDisplayName(actor) ?? UNKNOWN_ACTOR;
  return { icon: getAvatarIcon(actor, name), iconTitle: name };
};

export const proposalDecidedEventUiDefinition: ConversationEventUIDefinition<
  typeof PROPOSAL_DECIDED_EVENT_TYPE,
  ProposalDecidedEventData
> = {
  type: PROPOSAL_DECIDED_EVENT_TYPE,
  getHeader: ({ data, actor }) => getProposalDecidedEventHeader(data, actor),
  render: ({ data, actor }) => (
    <Suspense fallback={<EuiLoadingSpinner size="m" />}>
      <LazyProposalDecidedEvent data={data} actor={actor} />
    </Suspense>
  ),
};
