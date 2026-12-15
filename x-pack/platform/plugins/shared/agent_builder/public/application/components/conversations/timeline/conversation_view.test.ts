/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ConversationOriginType, EventActorType } from '@kbn/agent-builder-common';
import type { EventActor } from '@kbn/agent-builder-common';
import { createUserMessageEvent } from './items/user_message_event.factory';
import { createAttachmentItem } from './items/timeline_item.factory';
import type { TimelineItem } from './types';
import { isMultiUserConversation } from './conversation_view';

const message = (
  key: string,
  actor: EventActor,
  extra: { isPending?: boolean } = {}
): TimelineItem => ({
  kind: 'userMessage',
  key,
  event: createUserMessageEvent({ id: key, actor }),
  ...extra,
});

const kibanaUser = (id: string): EventActor => ({ type: EventActorType.user, id });
const slackUser = (id: string): EventActor => ({
  type: EventActorType.external,
  id,
  origin: { type: ConversationOriginType.Slack },
});

describe('isMultiUserConversation', () => {
  it('is single-user without messages', () => {
    expect(isMultiUserConversation([], 'me')).toBe(false);
  });

  it('is single-user when the only author is the current user', () => {
    const items = [message('m1', kibanaUser('me')), message('m2', kibanaUser('me'))];

    expect(isMultiUserConversation(items, 'me')).toBe(false);
  });

  it('is multi-user when the only author is not the current user', () => {
    expect(isMultiUserConversation([message('m1', kibanaUser('other'))], 'me')).toBe(true);
  });

  it('is multi-user when two people wrote messages', () => {
    const items = [message('m1', kibanaUser('me')), message('m2', kibanaUser('other'))];

    expect(isMultiUserConversation(items, 'me')).toBe(true);
  });

  it('counts an external author', () => {
    const items = [message('m1', kibanaUser('me')), message('m2', slackUser('U123'))];

    expect(isMultiUserConversation(items, 'me')).toBe(true);
  });

  it('tells a Slack id apart from a Kibana id that is the same string', () => {
    const items = [message('m1', kibanaUser('abc')), message('m2', slackUser('abc'))];

    expect(isMultiUserConversation(items, 'abc')).toBe(true);
  });

  it('ignores agent and system actors', () => {
    const items = [
      message('m1', kibanaUser('me')),
      message('m2', { type: EventActorType.agent, id: 'agent-1' }),
      message('m3', { type: EventActorType.system, id: 'system' }),
    ];

    expect(isMultiUserConversation(items, 'me')).toBe(false);
  });

  it('ignores items that are not messages', () => {
    const items = [message('m1', kibanaUser('me')), createAttachmentItem({ key: 'a1' })];

    expect(isMultiUserConversation(items, 'me')).toBe(false);
  });

  it('counts a message that is not saved yet as the current user', () => {
    const pending = message('pending', kibanaUser(''), { isPending: true });

    expect(isMultiUserConversation([pending], 'me')).toBe(false);
    expect(isMultiUserConversation([message('m1', kibanaUser('other')), pending], 'me')).toBe(true);
    expect(isMultiUserConversation([message('m1', kibanaUser('me')), pending], 'me')).toBe(false);
  });

  it('takes a lone author for the current user while the current user is loading', () => {
    expect(isMultiUserConversation([message('m1', kibanaUser('other'))], undefined)).toBe(false);
    expect(
      isMultiUserConversation(
        [message('m1', kibanaUser('a')), message('m2', kibanaUser('b'))],
        undefined
      )
    ).toBe(true);
  });
});
