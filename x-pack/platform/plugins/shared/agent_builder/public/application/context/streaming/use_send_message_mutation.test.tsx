/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { PropsWithChildren } from 'react';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { of, Subject } from 'rxjs';
import type { ChatEvent, Conversation } from '@kbn/agent-builder-common';
import { ChatEventType, TimelineEventType } from '@kbn/agent-builder-common';
import { ConversationStreamService } from '../../../services/events/conversation_stream_service';
import {
  EXECUTION_STREAMING_EVENT_TYPE,
  type ExecutionStreamingEvent,
  type TimelineDisplayEvent,
} from '../../../services/events/sse_to_events';
import { createExecutionStartedEvent } from '../../components/conversations/timeline/items/execution_started.factory';
import { createExecutionTerminatedEvent } from '../../components/conversations/timeline/items/execution_terminated_event.factory';
import { createExecutionAbortedEvent } from '../../components/conversations/timeline/items/execution_aborted_event.factory';
import { createUserMessageEvent } from '../../components/conversations/timeline/items/user_message_event.factory';
import { queryKeys } from '../../query_keys';
import { useSendMessageMutation } from './use_send_message_mutation';

const mockChat = jest.fn();
const mockAbort = jest.fn().mockResolvedValue({ acknowledged: true, terminal_persisted: true });
const mockGet = jest.fn();

jest.mock('../../hooks/use_agent_builder_service', () => ({
  useAgentBuilderServices: () => ({
    chatService: { chat: mockChat, abort: mockAbort },
    conversationsService: { get: mockGet },
  }),
}));
const mockAddDanger = jest.fn();
const mockServices = {
  application: { currentAppId$: of(undefined) },
  plugins: {},
  notifications: { toasts: { addDanger: mockAddDanger } },
};
jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: mockServices }),
}));

const conversationId = 'conv-1';
const streamId = 'stream-1';
const vars = { message: 'hello', conversationId, agentId: 'agent-1', streamId };

const started = createExecutionStartedEvent({
  execution_id: 'round-1::execution',
  trigger_event_id: 'round-1::user_message',
});
const terminated = createExecutionTerminatedEvent({
  execution_id: 'round-1::execution',
  trigger_event_id: 'round-1::user_message',
});
const savedUserMessage = createUserMessageEvent({ id: 'round-1::user_message' });
const aborted = createExecutionAbortedEvent({
  execution_id: 'round-1::execution',
  trigger_event_id: 'round-1::user_message',
});

const savedConversation = (events: Conversation['events']) =>
  ({ id: conversationId, rounds: [], events }) as unknown as Conversation;

const setup = () => {
  const conversationStreamService = new ConversationStreamService();
  const bindings = {
    conversationStreamService,
    setPendingMessage: jest.fn(),
    clearPendingMessage: jest.fn(),
    clearActiveStream: jest.fn(),
    markStreamStarted: jest.fn(),
  };
  const source = new Subject<ChatEvent>();
  mockChat.mockReturnValue(source);

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  queryClient.setQueryData(queryKeys.conversations.byId(conversationId), savedConversation([]));
  const Wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useSendMessageMutation(bindings), { wrapper: Wrapper });
  // Keep the live events observed so they are retained until released.
  const observer = conversationStreamService.getActiveStream$(conversationId).subscribe();

  return { bindings, source, result, conversationStreamService, observer, queryClient };
};

const chunk = (text: string): ChatEvent =>
  ({ type: ChatEventType.messageChunk, data: { message_id: 'm', text_chunk: text } }) as ChatEvent;

const streamToCompletion = (source: Subject<ChatEvent>) => {
  source.next(started as ChatEvent);
  source.next(chunk('Hi'));
  source.next(terminated as ChatEvent);
  source.complete();
};

const messageOf = (events: TimelineDisplayEvent[]): string | undefined =>
  events.find(
    (event): event is ExecutionStreamingEvent => event.type === EXECUTION_STREAMING_EVENT_TYPE
  )?.data.message;

describe('useSendMessageMutation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('adds each streamed chunk to the live events exactly once, before the run ends', async () => {
    const { source, result, conversationStreamService } = setup();

    act(() => result.current.mutate(vars));
    await waitFor(() => expect(mockChat).toHaveBeenCalled());
    act(() => {
      source.next(started as ChatEvent);
      source.next(chunk('Hi'));
    });
    expect(messageOf(conversationStreamService.getSnapshot(conversationId))).toBe('Hi');

    act(() => source.next(chunk(' there')));
    expect(messageOf(conversationStreamService.getSnapshot(conversationId))).toBe('Hi there');
  });

  it('skips the release when the connection is closed locally: no refetch, composer and pending message untouched', async () => {
    const { bindings, source, result } = setup();
    const removeAttachments = jest.fn();

    act(() => result.current.mutate({ ...vars, removeAttachments }));
    await waitFor(() => expect(mockChat).toHaveBeenCalled());
    act(() => source.next(started as ChatEvent));
    act(() => {
      result.current.detachAll();
      // The aborted fetch rejects, as core http does once the signal fires.
      source.error(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' }));
    });

    await waitFor(() =>
      expect(bindings.clearActiveStream).toHaveBeenCalledWith(conversationId, streamId)
    );
    expect(mockGet).not.toHaveBeenCalled();
    expect(removeAttachments).not.toHaveBeenCalled();
    expect(bindings.clearPendingMessage).not.toHaveBeenCalled();
    expect(mockAbort).not.toHaveBeenCalled();
  });

  it('records the staged attachments with the pending message, not the screen context', async () => {
    const { bindings, result } = setup();
    const attachment = { id: 'a-1', type: 'text', data: { content: 'hello' } };

    act(() => result.current.mutate({ ...vars, attachments: [attachment] }));
    await waitFor(() => expect(mockChat).toHaveBeenCalled());

    expect(bindings.setPendingMessage).toHaveBeenCalledWith(conversationId, 'hello', {
      fallbackAttachments: [expect.objectContaining({ id: 'a-1', data: { content: 'hello' } })],
      attachmentRefs: [expect.objectContaining({ attachment_id: 'a-1', version: 1 })],
    });
  });

  it('sends a pasted PDF as its file id only, and shows it with the pending message', async () => {
    const { bindings, result } = setup();
    const pdf = { type: 'binary', origin: 'file-1', description: 'invoice.pdf' };

    act(() => result.current.mutate({ ...vars, attachments: [pdf] }));
    await waitFor(() => expect(mockChat).toHaveBeenCalled());

    // The server reads the file on Send, so the request carries no data.
    expect(mockChat.mock.calls[0][0].attachments[0]).toEqual(pdf);
    expect(bindings.setPendingMessage).toHaveBeenCalledWith(conversationId, 'hello', {
      fallbackAttachments: [
        expect.objectContaining({
          type: 'binary',
          origin: 'file-1',
          description: 'invoice.pdf',
          data: {},
        }),
      ],
      attachmentRefs: [expect.objectContaining({ version: 1 })],
    });
  });

  it('removes a sent PDF from the composer and clears only its own stream when the run ends', async () => {
    const { bindings, source, result } = setup();
    mockGet.mockResolvedValue(savedConversation([savedUserMessage, started, terminated]));
    const removeAttachments = jest.fn();
    const pdf = { type: 'binary', origin: 'file-1', description: 'invoice.pdf' };

    act(() => result.current.mutate({ ...vars, attachments: [pdf], removeAttachments }));
    await waitFor(() => expect(mockChat).toHaveBeenCalled());
    act(() => streamToCompletion(source));

    await waitFor(() => expect(bindings.clearPendingMessage).toHaveBeenCalledWith(conversationId));
    expect(removeAttachments).toHaveBeenCalledWith([pdf]);
    expect(bindings.clearActiveStream).toHaveBeenCalledWith(conversationId, streamId);
  });

  it('releases the pending message and live events once the refetch has their saved copies', async () => {
    const { bindings, source, result, conversationStreamService } = setup();
    mockGet.mockResolvedValue(savedConversation([savedUserMessage, started, terminated]));

    act(() => result.current.mutate(vars));
    await waitFor(() => expect(mockChat).toHaveBeenCalled());
    act(() => streamToCompletion(source));

    await waitFor(() => expect(bindings.clearPendingMessage).toHaveBeenCalledWith(conversationId));
    expect(bindings.clearActiveStream).toHaveBeenCalledWith(conversationId, streamId);
    expect(conversationStreamService.getSnapshot(conversationId)).toEqual([]);
  });

  it('keeps the pending message and live events when the refetch lacks the saved copies', async () => {
    const { bindings, source, result, conversationStreamService } = setup();
    mockGet.mockResolvedValue(savedConversation([createUserMessageEvent({ id: 'other' })]));

    act(() => result.current.mutate(vars));
    await waitFor(() => expect(mockChat).toHaveBeenCalled());
    act(() => streamToCompletion(source));

    await waitFor(() =>
      expect(bindings.clearActiveStream).toHaveBeenCalledWith(conversationId, streamId)
    );
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
    await act(async () => {});
    expect(bindings.clearPendingMessage).not.toHaveBeenCalled();
    expect(
      conversationStreamService
        .getSnapshot(conversationId)
        .some((event) => event.type === TimelineEventType.executionTerminated)
    ).toBe(true);
  });

  it('removes only the sent attachments from the composer when the run ends', async () => {
    const { bindings, source, result } = setup();
    mockGet.mockResolvedValue(savedConversation([savedUserMessage, started, terminated]));
    const removeAttachments = jest.fn();
    const sent = [{ id: 'a-1', type: 'text', data: { content: 'hello' } }];

    act(() => result.current.mutate({ ...vars, attachments: sent, removeAttachments }));
    await waitFor(() => expect(mockChat).toHaveBeenCalled());
    act(() => streamToCompletion(source));

    await waitFor(() => expect(bindings.clearPendingMessage).toHaveBeenCalledWith(conversationId));
    expect(removeAttachments).toHaveBeenCalledWith(sent);
  });

  it('clears the pending message when the refetch fails', async () => {
    const { bindings, source, result } = setup();
    mockGet.mockRejectedValue(new Error('refresh failed'));

    act(() => result.current.mutate(vars));
    await waitFor(() => expect(mockChat).toHaveBeenCalled());
    act(() => streamToCompletion(source));

    await waitFor(() => expect(bindings.clearPendingMessage).toHaveBeenCalledWith(conversationId));
  });

  it('Stop asks the server to abort and keeps the fetch open while the run winds down', async () => {
    const { bindings, source, result, conversationStreamService } = setup();
    mockGet.mockResolvedValue(savedConversation([savedUserMessage, started, aborted]));

    act(() => result.current.mutate(vars));
    await waitFor(() => expect(mockChat).toHaveBeenCalled());
    const { signal, executionId } = mockChat.mock.calls[0][0];

    act(() => {
      source.next(started as ChatEvent);
      result.current.cancel(conversationId);
    });

    await waitFor(() => expect(mockAbort).toHaveBeenCalledWith(executionId));
    expect(signal.aborted).toBe(false);
    expect(bindings.markStreamStarted).toHaveBeenCalledWith(conversationId);

    act(() => {
      source.next(aborted as ChatEvent);
      source.error(new Error('Converse request was aborted'));
    });

    await waitFor(() =>
      expect(bindings.clearActiveStream).toHaveBeenCalledWith(conversationId, streamId)
    );
    expect(mockGet).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(conversationStreamService.getSnapshot(conversationId)).toEqual([]));
  });

  it('drops the fetch when the server could not record the aborted terminal', async () => {
    mockAbort.mockResolvedValueOnce({ acknowledged: false, terminal_persisted: false });
    const { source, result } = setup();
    mockGet.mockResolvedValue(savedConversation([savedUserMessage]));

    act(() => result.current.mutate(vars));
    await waitFor(() => expect(mockChat).toHaveBeenCalled());
    const { signal } = mockChat.mock.calls[0][0];

    act(() => {
      source.next(started as ChatEvent);
      result.current.cancel(conversationId);
    });

    await waitFor(() => expect(signal.aborted).toBe(true));
  });

  it('keeps the live events when nobody is looking at the conversation before the run starts', async () => {
    const { source, result, conversationStreamService, observer } = setup();
    mockGet.mockResolvedValue(savedConversation([savedUserMessage, started, terminated]));

    act(() => result.current.mutate(vars));
    await waitFor(() => expect(mockChat).toHaveBeenCalled());
    // The user switches conversation before the first event arrives.
    observer.unsubscribe();

    act(() => {
      source.next(started as ChatEvent);
      source.next({
        type: ChatEventType.messageChunk,
        data: { message_id: 'm', text_chunk: 'Hi' },
      } as ChatEvent);
    });

    // Coming back finds the run's events, not an empty stream.
    let seen: unknown[] = [];
    const back = conversationStreamService
      .getActiveStream$(conversationId)
      .subscribe((events) => (seen = events));
    expect(seen).toHaveLength(2);
    back.unsubscribe();

    act(() => {
      source.next(terminated as ChatEvent);
      source.complete();
    });
    await waitFor(() => expect(conversationStreamService.getSnapshot(conversationId)).toEqual([]));
  });

  it('ends a stream that errors like a completed one: refetch, then release', async () => {
    const { bindings, source, result, conversationStreamService } = setup();
    mockGet.mockResolvedValue(savedConversation([savedUserMessage, started, terminated]));

    act(() => result.current.mutate(vars));
    await waitFor(() => expect(mockChat).toHaveBeenCalled());
    act(() => {
      source.next(started as ChatEvent);
      source.next({ type: ChatEventType.reasoning, data: { reasoning: 'thinking' } } as ChatEvent);
      source.error(new Error('boom'));
    });

    await waitFor(() => expect(bindings.clearPendingMessage).toHaveBeenCalledWith(conversationId));
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(bindings.clearActiveStream).toHaveBeenCalledWith(conversationId, streamId);
    expect(conversationStreamService.getSnapshot(conversationId)).toEqual([]);
    expect(mockAddDanger).not.toHaveBeenCalled();
  });

  it('shows a toast when the server rejects the request before running anything', async () => {
    const { bindings, source, result } = setup();
    mockGet.mockResolvedValue(savedConversation([]));
    const payloadTooLarge = Object.assign(new Error('Request Entity Too Large'), {
      name: 'HttpFetchError',
      request: {},
      response: { status: 413 },
      body: { statusCode: 413, message: 'Payload content length greater than maximum allowed' },
    });

    act(() => result.current.mutate(vars));
    await waitFor(() => expect(mockChat).toHaveBeenCalled());
    act(() => source.error(payloadTooLarge));

    await waitFor(() => expect(mockAddDanger).toHaveBeenCalledTimes(1));
    expect(mockAddDanger).toHaveBeenCalledWith({
      title: expect.stringMatching(/too large to send/),
    });
    expect(bindings.clearPendingMessage).toHaveBeenCalledWith(conversationId);
  });

  it.each([400, 403, 404, 500])(
    'shows the server message when the request fails with %s',
    async (status) => {
      const { source, result } = setup();
      mockGet.mockResolvedValue(savedConversation([]));
      const rejected = Object.assign(new Error('Rejected'), {
        name: 'HttpFetchError',
        request: {},
        response: { status },
        body: { statusCode: status, message: 'Something the user can act on' },
      });

      act(() => result.current.mutate(vars));
      await waitFor(() => expect(mockChat).toHaveBeenCalled());
      act(() => source.error(rejected));

      await waitFor(() =>
        expect(mockAddDanger).toHaveBeenCalledWith({ title: 'Something the user can act on' })
      );
    }
  );

  it('does not show a toast for an HTTP error that arrives after the run started', async () => {
    const { bindings, source, result } = setup();
    mockGet.mockResolvedValue(savedConversation([savedUserMessage, started, terminated]));
    const reattachError = Object.assign(new Error('Internal Server Error'), {
      name: 'HttpFetchError',
      request: {},
      response: { status: 500 },
    });

    act(() => result.current.mutate(vars));
    await waitFor(() => expect(mockChat).toHaveBeenCalled());
    act(() => {
      source.next(started as ChatEvent);
      source.error(reattachError);
    });

    await waitFor(() => expect(bindings.clearPendingMessage).toHaveBeenCalledWith(conversationId));
    expect(mockAddDanger).not.toHaveBeenCalled();
  });

  describe('a rejection the caller handles', () => {
    const busy = Object.assign(new Error('Conversation busy'), {
      name: 'HttpFetchError',
      request: {},
      response: { status: 409 },
      body: {
        statusCode: 409,
        message: 'Conversation busy',
        attributes: { code: 'conversationBusy' },
      },
    });

    it('shows no toast when the caller takes the rejection', async () => {
      const { bindings, source, result } = setup();
      mockGet.mockResolvedValue(savedConversation([]));
      const onRejected = jest.fn().mockReturnValue(true);

      act(() => result.current.mutate({ ...vars, onRejected }));
      await waitFor(() => expect(mockChat).toHaveBeenCalled());
      act(() => source.error(busy));

      await waitFor(() =>
        expect(bindings.clearPendingMessage).toHaveBeenCalledWith(conversationId)
      );
      expect(onRejected).toHaveBeenCalledWith(busy);
      expect(mockAddDanger).not.toHaveBeenCalled();
    });

    it('shows the toast when the caller declines the rejection', async () => {
      const { source, result } = setup();
      mockGet.mockResolvedValue(savedConversation([]));
      const onRejected = jest.fn().mockReturnValue(false);

      act(() => result.current.mutate({ ...vars, onRejected }));
      await waitFor(() => expect(mockChat).toHaveBeenCalled());
      act(() => source.error(busy));

      await waitFor(() =>
        expect(mockAddDanger).toHaveBeenCalledWith({ title: 'Conversation busy' })
      );
      expect(onRejected).toHaveBeenCalledWith(busy);
    });

    it('keeps the attachments of a refused send in the composer', async () => {
      const { bindings, source, result } = setup();
      mockGet.mockResolvedValue(savedConversation([]));
      const removeAttachments = jest.fn();
      const pdf = { type: 'binary', origin: 'file-1', description: 'invoice.pdf' };
      const refused = Object.assign(new Error('Attachment validation failed'), {
        name: 'HttpFetchError',
        request: {},
        response: { status: 400 },
        body: { statusCode: 400, message: 'Attachment validation failed' },
      });

      act(() => result.current.mutate({ ...vars, attachments: [pdf], removeAttachments }));
      await waitFor(() => expect(mockChat).toHaveBeenCalled());
      act(() => source.error(refused));

      await waitFor(() =>
        expect(bindings.clearPendingMessage).toHaveBeenCalledWith(conversationId)
      );
      expect(mockAddDanger).toHaveBeenCalledWith({ title: 'Attachment validation failed' });
      expect(removeAttachments).not.toHaveBeenCalled();
    });

    it('still removes the attachments of a run that started and failed later', async () => {
      const { bindings, source, result } = setup();
      mockGet.mockResolvedValue(savedConversation([savedUserMessage, started, terminated]));
      const removeAttachments = jest.fn();
      const pdf = { type: 'binary', origin: 'file-1', description: 'invoice.pdf' };

      act(() => result.current.mutate({ ...vars, attachments: [pdf], removeAttachments }));
      await waitFor(() => expect(mockChat).toHaveBeenCalled());
      act(() => {
        source.next(started as ChatEvent);
        source.error(busy);
      });

      await waitFor(() =>
        expect(bindings.clearPendingMessage).toHaveBeenCalledWith(conversationId)
      );
      expect(removeAttachments).toHaveBeenCalledWith([pdf]);
    });

    it('does not consult the caller for an error after the run started', async () => {
      const { bindings, source, result } = setup();
      mockGet.mockResolvedValue(savedConversation([savedUserMessage, started, terminated]));
      const onRejected = jest.fn().mockReturnValue(true);

      act(() => result.current.mutate({ ...vars, onRejected }));
      await waitFor(() => expect(mockChat).toHaveBeenCalled());
      act(() => {
        source.next(started as ChatEvent);
        source.error(busy);
      });

      await waitFor(() =>
        expect(bindings.clearPendingMessage).toHaveBeenCalledWith(conversationId)
      );
      expect(onRejected).not.toHaveBeenCalled();
    });
  });

  it.each([502, 503, 504])(
    'does not show a toast for a %s gateway error, which is left to the reattach logic',
    async (status) => {
      const { bindings, source, result } = setup();
      mockGet.mockResolvedValue(savedConversation([]));
      const gatewayError = Object.assign(new Error('Bad Gateway'), {
        name: 'HttpFetchError',
        request: {},
        response: { status },
      });

      act(() => result.current.mutate(vars));
      await waitFor(() => expect(mockChat).toHaveBeenCalled());
      act(() => source.error(gatewayError));

      await waitFor(() =>
        expect(bindings.clearPendingMessage).toHaveBeenCalledWith(conversationId)
      );
      expect(mockAddDanger).not.toHaveBeenCalled();
    }
  );
});
