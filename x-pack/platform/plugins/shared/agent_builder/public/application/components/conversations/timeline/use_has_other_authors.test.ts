/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ConversationOriginType, EventActorType } from '@kbn/agent-builder-common';
import type { EventActor } from '@kbn/agent-builder-common';
import { createUserMessageEvent } from './items/user_message_event.factory';
import { createExecutionStartedEvent } from './items/execution_started.factory';
import { hasOtherAuthors } from './use_has_other_authors';

const message = (id: string, actor: EventActor) => createUserMessageEvent({ id, actor });

const kibanaUser = (id: string): EventActor => ({ type: EventActorType.user, id });
const slackUser = (id: string): EventActor => ({
  type: EventActorType.external,
  id,
  origin: { type: ConversationOriginType.Slack },
});

describe('hasOtherAuthors', () => {
  it('is false without messages', () => {
    expect(hasOtherAuthors([], 'me')).toBe(false);
  });

  it('is false when the only author is the current user', () => {
    const events = [message('m1', kibanaUser('me')), message('m2', kibanaUser('me'))];

    expect(hasOtherAuthors(events, 'me')).toBe(false);
  });

  it('is true when the only author is not the current user', () => {
    expect(hasOtherAuthors([message('m1', kibanaUser('other'))], 'me')).toBe(true);
  });

  it('is true when two people wrote messages', () => {
    const events = [message('m1', kibanaUser('me')), message('m2', kibanaUser('other'))];

    expect(hasOtherAuthors(events, 'me')).toBe(true);
  });

  it('counts an external author', () => {
    const events = [message('m1', kibanaUser('me')), message('m2', slackUser('U123'))];

    expect(hasOtherAuthors(events, 'me')).toBe(true);
  });

  it('tells a Slack id apart from a Kibana id that is the same string', () => {
    const events = [message('m1', kibanaUser('abc')), message('m2', slackUser('abc'))];

    expect(hasOtherAuthors(events, 'abc')).toBe(true);
  });

  it('ignores agent and system actors', () => {
    const events = [
      message('m1', kibanaUser('me')),
      message('m2', { type: EventActorType.agent, id: 'agent-1' }),
      message('m3', { type: EventActorType.system, id: 'system' }),
    ];

    expect(hasOtherAuthors(events, 'me')).toBe(false);
  });

  it('ignores events that are not messages', () => {
    const events = [
      message('m1', kibanaUser('me')),
      createExecutionStartedEvent({ actor: kibanaUser('other') }),
    ];

    expect(hasOtherAuthors(events, 'me')).toBe(false);
  });

  it('takes a lone author for the current user while the current user is loading', () => {
    expect(hasOtherAuthors([message('m1', kibanaUser('other'))], undefined)).toBe(false);
    expect(
      hasOtherAuthors([message('m1', kibanaUser('a')), message('m2', kibanaUser('b'))], undefined)
    ).toBe(true);
  });
});
