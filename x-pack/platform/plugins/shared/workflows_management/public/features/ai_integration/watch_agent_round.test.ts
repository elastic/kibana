/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject, Subject } from 'rxjs';
import type { ActiveConversation, BrowserChatEvent } from '@kbn/agent-builder-browser';
import { ChatEventType } from '@kbn/agent-builder-common';
import { WORKFLOW_YAML_CHANGED_EVENT } from '@kbn/workflows/common/constants';
import { watchAgentRound } from './watch_agent_round';

const yamlChanged = {
  type: ChatEventType.toolUi,
  data: { custom_event: WORKFLOW_YAML_CHANGED_EVENT },
};
const otherToolUi = { type: ChatEventType.toolUi, data: { custom_event: 'something:else' } };
const roundComplete = { type: ChatEventType.roundComplete, data: {} };
const messageChunk = { type: ChatEventType.messageChunk, data: {} };

const setup = (initial: ActiveConversation | null = { id: 'old' }) => {
  const activeConversation$ = new BehaviorSubject<ActiveConversation | null>(initial);
  const streams = new Map<string, Subject<BrowserChatEvent>>();
  const streamFor = (id: string) => {
    if (!streams.has(id)) streams.set(id, new Subject<BrowserChatEvent>());
    return streams.get(id)!;
  };
  const onSettled = jest.fn();
  const watcher = watchAgentRound({
    activeConversation$,
    getChatEvents$: (id) => streamFor(id).asObservable(),
    previousConversationId: 'old',
    onSettled,
  });
  const emit = (id: string, event: object) => streamFor(id).next(event as BrowserChatEvent);
  return { activeConversation$, streamFor, onSettled, watcher, emit };
};

describe('watchAgentRound', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('settles with `proposal` when the agent proposes a workflow change', () => {
    const { activeConversation$, emit, onSettled } = setup();
    activeConversation$.next({ id: 'new' });
    emit('new', messageChunk);
    expect(onSettled).not.toHaveBeenCalled();
    emit('new', yamlChanged);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith('proposal');
  });

  it('settles with `completed` when the round ends without a proposal', () => {
    const { activeConversation$, emit, onSettled } = setup();
    activeConversation$.next({ id: 'new' });
    emit('new', roundComplete);
    expect(onSettled).toHaveBeenCalledWith('completed');
  });

  it('ignores other tool UI events', () => {
    const { activeConversation$, emit, onSettled } = setup();
    activeConversation$.next({ id: 'new' });
    emit('new', otherToolUi);
    expect(onSettled).not.toHaveBeenCalled();
  });

  it('settles once, on the first outcome', () => {
    const { activeConversation$, emit, onSettled } = setup();
    activeConversation$.next({ id: 'new' });
    emit('new', yamlChanged);
    emit('new', roundComplete);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('does not follow the conversation that was open before', () => {
    const { activeConversation$, emit, onSettled } = setup({ id: 'old' });
    // The binding still holds the old conversation, which is not the one that was asked.
    emit('old', yamlChanged);
    expect(onSettled).not.toHaveBeenCalled();
    activeConversation$.next({ id: 'new' });
    emit('new', roundComplete);
    expect(onSettled).toHaveBeenCalledWith('completed');
  });

  it('waits through a binding with no id yet', () => {
    const { activeConversation$, emit, onSettled } = setup({ id: 'old' });
    activeConversation$.next({});
    activeConversation$.next(null);
    expect(onSettled).not.toHaveBeenCalled();
    activeConversation$.next({ id: 'new' });
    emit('new', yamlChanged);
    expect(onSettled).toHaveBeenCalledWith('proposal');
  });

  it('settles with `ended` when the event stream fails', () => {
    const { activeConversation$, streamFor, onSettled } = setup();
    activeConversation$.next({ id: 'new' });
    streamFor('new').error(new Error('boom'));
    expect(onSettled).toHaveBeenCalledWith('ended');
  });

  it('settles with `ended` when the event stream completes without an outcome', () => {
    const { activeConversation$, streamFor, onSettled } = setup();
    activeConversation$.next({ id: 'new' });
    streamFor('new').complete();
    expect(onSettled).toHaveBeenCalledWith('ended');
  });

  it('settles with `ended` when asked to end, for example when the chat is closed', () => {
    const { activeConversation$, emit, onSettled, watcher } = setup();
    activeConversation$.next({ id: 'new' });
    watcher.end();
    expect(onSettled).toHaveBeenCalledWith('ended');
    emit('new', yamlChanged);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('settles with `ended` when no outcome arrives in time', () => {
    const { onSettled } = setup();
    jest.advanceTimersByTime(10 * 60 * 1000);
    expect(onSettled).toHaveBeenCalledWith('ended');
  });

  it('stops listening to the conversation once settled', () => {
    const { activeConversation$, streamFor, emit } = setup();
    activeConversation$.next({ id: 'new' });
    expect(streamFor('new').observed).toBe(true);
    emit('new', roundComplete);
    expect(streamFor('new').observed).toBe(false);
  });
});
