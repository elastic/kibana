/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import {
  AgentBuilderErrorCode,
  ConversationOriginType,
  createConversationNotFoundError,
} from '@kbn/agent-builder-common';
import { CallbackDeliveryError } from '@kbn/agent-builder-server';
import type { ChatCallbackFailureResponse } from '../../../../common/http_api/chat_callback';
import {
  createConversationClientMock,
  createEmptyConversation,
} from '../../../test_utils/conversations';
import { CallbackDeliveryService } from './callback_delivery_service';

const callbackUrl = 'https://callback.example.com/v1/events?token=abc';

const failurePayload: ChatCallbackFailureResponse = {
  execution_id: 'execution-1',
  error: {
    code: AgentBuilderErrorCode.internalError,
    message: 'boom',
  },
  idempotency_key: 'execution-1',
};

const responseTimeout = 60000;
const createCallbackDeliveryService = (
  ensureUriAllowed = jest.fn(),
  relayClient?: {
    isRelayOrigin: jest.Mock;
    postCallback: jest.Mock;
  }
) =>
  new CallbackDeliveryService({
    logger: loggerMock.create(),
    actions: {
      getRelayClient: jest.fn().mockReturnValue(relayClient),
      getActionsConfigurationUtilities: jest.fn().mockReturnValue({
        ensureUriAllowed,
        getResponseSettings: jest.fn().mockReturnValue({
          maxContentLength: 1048576,
          timeout: responseTimeout,
        }),
      }),
    },
  } as never);

describe('validateCallbackUrl', () => {
  it('delegates callback URL validation to the Actions allowed-host validator', () => {
    const ensureUriAllowed = jest.fn();
    const callbackDeliveryService = createCallbackDeliveryService(ensureUriAllowed);

    callbackDeliveryService.validateCallbackUrl(callbackUrl);

    expect(ensureUriAllowed).toHaveBeenCalledWith(callbackUrl);
  });

  it.each(['', '   '])(
    'throws without delegating to the allowed-host validator for a blank callback URL (%p)',
    (blankUrl) => {
      const ensureUriAllowed = jest.fn();
      const callbackDeliveryService = createCallbackDeliveryService(ensureUriAllowed);

      expect(() => callbackDeliveryService.validateCallbackUrl(blankUrl)).toThrow(
        'Callback URL must be a non-empty string'
      );

      expect(ensureUriAllowed).not.toHaveBeenCalled();
    }
  );
});

describe('transport selection', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const deliver = (service: CallbackDeliveryService) =>
    service.makeCallbackRequest({ callbackUrl, payload: failurePayload, retry: false });

  it('posts the exact serialized JSON body through fetch without a signature', async () => {
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));

    await deliver(createCallbackDeliveryService());

    expect(fetchMock).toHaveBeenCalledWith(callbackUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(failurePayload),
      redirect: 'error',
      signal: expect.any(AbortSignal),
    });
  });

  it('posts through the built-in Relay transport for Relay callback URLs', async () => {
    const fetchMock = jest.spyOn(global, 'fetch');
    const relayClient = {
      isRelayOrigin: jest.fn().mockReturnValue(true),
      postCallback: jest.fn().mockResolvedValue({ status: 204, headers: new Headers() }),
    };

    await deliver(createCallbackDeliveryService(jest.fn(), relayClient));

    expect(relayClient.isRelayOrigin).toHaveBeenCalledWith(callbackUrl);
    expect(relayClient.postCallback).toHaveBeenCalledWith(
      callbackUrl,
      failurePayload,
      expect.any(AbortSignal)
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts through fetch when the URL is not a Relay origin', async () => {
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    const relayClient = {
      isRelayOrigin: jest.fn().mockReturnValue(false),
      postCallback: jest.fn(),
    };

    await deliver(createCallbackDeliveryService(jest.fn(), relayClient));

    expect(relayClient.postCallback).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('posts through the first registered transport that handles the URL', async () => {
    const fetchMock = jest.spyOn(global, 'fetch');
    const service = createCallbackDeliveryService();
    const skipped = { handles: jest.fn().mockReturnValue(false), send: jest.fn() };
    const first = {
      handles: jest.fn().mockReturnValue(true),
      send: jest.fn().mockResolvedValue(undefined),
    };
    const second = { handles: jest.fn().mockReturnValue(true), send: jest.fn() };
    const { registerTransport } = service.setup();
    registerTransport(skipped);
    registerTransport(first);
    registerTransport(second);

    await deliver(service);

    expect(first.send).toHaveBeenCalledWith(callbackUrl, failurePayload, expect.any(AbortSignal));
    expect(skipped.send).not.toHaveBeenCalled();
    expect(second.send).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('resolveConversation', () => {
  const context = {
    origin: { type: ConversationOriginType.Slack, external_conversation_id: 'thread-1' },
    spaceId: 'default',
    request: {} as KibanaRequest,
    input: 'investigate checkout',
  };

  const setupService = ({
    byOrigin,
    conversations = {},
  }: {
    byOrigin?: string;
    conversations?: Record<string, string>;
  } = {}) => {
    const client = createConversationClientMock();
    client.getByOrigin.mockResolvedValue(
      byOrigin ? createEmptyConversation({ id: byOrigin }) : undefined
    );
    client.get.mockImplementation(async (conversationId: string) => {
      const agentId = conversations[conversationId];
      if (!agentId) {
        throw createConversationNotFoundError({ conversationId });
      }
      return createEmptyConversation({ id: conversationId, agent_id: agentId });
    });
    const service = createCallbackDeliveryService();
    return { service, callbacks: service.setup(), client };
  };

  it('returns the first answer among registered resolvers, on its own agent', async () => {
    const { service, callbacks, client } = setupService({
      byOrigin: 'conversation-1',
      conversations: { 'investigation-1': 'investigation-agent', 'investigation-2': 'agent-2' },
    });
    const skipped = jest.fn().mockResolvedValue(undefined);
    const first = jest.fn().mockResolvedValue({ conversationId: 'investigation-1' });
    const second = jest.fn().mockResolvedValue({ conversationId: 'investigation-2' });
    callbacks.registerConversationResolver(skipped);
    callbacks.registerConversationResolver(first);
    callbacks.registerConversationResolver(second);

    await expect(service.resolveConversation(context, client)).resolves.toEqual({
      conversationId: 'investigation-1',
      agentId: 'investigation-agent',
    });
    expect(skipped).toHaveBeenCalledWith(context);
    expect(first).toHaveBeenCalledWith(context);
    expect(second).not.toHaveBeenCalled();
    expect(client.get).toHaveBeenCalledWith('investigation-1');
    expect(client.getByOrigin).not.toHaveBeenCalled();
  });

  it('skips an answer the caller cannot converse in and asks the next resolver', async () => {
    const { service, callbacks, client } = setupService({
      conversations: { 'investigation-2': 'agent-2' },
    });
    callbacks.registerConversationResolver(
      jest.fn().mockResolvedValue({ conversationId: 'investigation-1' })
    );
    callbacks.registerConversationResolver(
      jest.fn().mockResolvedValue({ conversationId: 'investigation-2' })
    );

    await expect(service.resolveConversation(context, client)).resolves.toEqual({
      conversationId: 'investigation-2',
      agentId: 'agent-2',
    });
  });

  it('hands the answer its release, which never throws, and gives back an answer it skips', async () => {
    const { service, callbacks, client } = setupService({
      conversations: { 'investigation-2': 'agent-2' },
    });
    const skippedRelease = jest.fn().mockRejectedValue(new Error('ledger down'));
    const keptRelease = jest.fn();
    callbacks.registerConversationResolver(
      jest.fn().mockResolvedValue({ conversationId: 'investigation-1', release: skippedRelease })
    );
    callbacks.registerConversationResolver(
      jest.fn().mockResolvedValue({ conversationId: 'investigation-2', release: keptRelease })
    );

    const resolution = await service.resolveConversation(context, client);

    expect(skippedRelease).toHaveBeenCalledTimes(1);
    expect(keptRelease).not.toHaveBeenCalled();
    await resolution?.release?.();
    expect(keptRelease).toHaveBeenCalledTimes(1);
  });

  it('returns the conversation that has the origin, without an agent, when no answer can be continued', async () => {
    const { service, callbacks, client } = setupService({ byOrigin: 'conversation-1' });
    callbacks.registerConversationResolver(jest.fn().mockResolvedValue(undefined));
    callbacks.registerConversationResolver(
      jest.fn().mockResolvedValue({ conversationId: 'investigation-1' })
    );

    await expect(service.resolveConversation(context, client)).resolves.toEqual({
      conversationId: 'conversation-1',
    });
    expect(client.getByOrigin).toHaveBeenCalledWith({ external_conversation_id: 'thread-1' });
  });

  it('returns undefined when no resolver is registered and no conversation has the origin', async () => {
    const { service, client } = setupService();

    await expect(service.resolveConversation(context, client)).resolves.toBeUndefined();
    expect(client.getByOrigin).toHaveBeenCalledTimes(1);
  });

  it('propagates a registered resolver error without asking the next', async () => {
    const { service, callbacks, client } = setupService({ byOrigin: 'conversation-1' });
    const next = jest.fn();
    callbacks.registerConversationResolver(jest.fn().mockRejectedValue(new Error('lookup failed')));
    callbacks.registerConversationResolver(next);

    await expect(service.resolveConversation(context, client)).rejects.toThrow('lookup failed');
    expect(next).not.toHaveBeenCalled();
    expect(client.getByOrigin).not.toHaveBeenCalled();
  });

  it('propagates a conversation read error other than not found', async () => {
    const { service, callbacks, client } = setupService({ byOrigin: 'conversation-1' });
    client.get.mockRejectedValueOnce(new Error('cluster unavailable'));
    callbacks.registerConversationResolver(
      jest.fn().mockResolvedValue({ conversationId: 'investigation-1' })
    );

    await expect(service.resolveConversation(context, client)).rejects.toThrow(
      'cluster unavailable'
    );
    expect(client.getByOrigin).not.toHaveBeenCalled();
  });
});

describe('runOnBeforeNewConversation', () => {
  const context = {
    origin: { type: ConversationOriginType.Slack, external_conversation_id: 'thread-1' },
    spaceId: 'default',
    request: {} as KibanaRequest,
    input: 'hello',
    agentId: 'agent-1',
  };

  it('allows the turn when no hook is registered', async () => {
    await expect(
      createCallbackDeliveryService().runOnBeforeNewConversation(context)
    ).resolves.toEqual(expect.any(Function));
  });

  it('gives back what earlier hooks took when a later hook refuses', async () => {
    const service = createCallbackDeliveryService();
    const release = jest.fn().mockResolvedValue(undefined);
    service.setup().registerOnBeforeNewConversation(jest.fn().mockResolvedValue(release));
    service
      .setup()
      .registerOnBeforeNewConversation(jest.fn().mockRejectedValue(new Error('refused')));

    await expect(service.runOnBeforeNewConversation(context)).rejects.toThrow('refused');
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('releases what every hook took once, without throwing when a release fails', async () => {
    const service = createCallbackDeliveryService();
    const failing = jest.fn().mockRejectedValue(new Error('storage down'));
    const release = jest.fn().mockResolvedValue(undefined);
    service.setup().registerOnBeforeNewConversation(jest.fn().mockResolvedValue(release));
    service.setup().registerOnBeforeNewConversation(jest.fn().mockResolvedValue(failing));

    const releaseAll = await service.runOnBeforeNewConversation(context);
    await expect(releaseAll()).resolves.toBeUndefined();
    await releaseAll();

    expect(failing).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('runs every registered hook in order', async () => {
    const service = createCallbackDeliveryService();
    const first = jest.fn().mockResolvedValue(undefined);
    const second = jest.fn().mockResolvedValue(undefined);
    service.setup().registerOnBeforeNewConversation(first);
    service.setup().registerOnBeforeNewConversation(second);

    await service.runOnBeforeNewConversation(context);

    expect(first).toHaveBeenCalledWith(context);
    expect(second).toHaveBeenCalledWith(context);
    expect(first.mock.invocationCallOrder[0]).toBeLessThan(second.mock.invocationCallOrder[0]);
  });

  it('propagates a refusal without running the next hook', async () => {
    const service = createCallbackDeliveryService();
    const next = jest.fn();
    service
      .setup()
      .registerOnBeforeNewConversation(jest.fn().mockRejectedValue(new Error('refused')));
    service.setup().registerOnBeforeNewConversation(next);

    await expect(service.runOnBeforeNewConversation(context)).rejects.toThrow('refused');
    expect(next).not.toHaveBeenCalled();
  });
});

describe('makeCallbackRequest', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  const deliverThrough = (transport: jest.Mock, retry: boolean) => {
    const service = createCallbackDeliveryService();
    service.setup().registerTransport({ handles: () => true, send: transport });
    return service.makeCallbackRequest({ callbackUrl, payload: failurePayload, retry });
  };

  const serverError = () => new CallbackDeliveryError('server error', { retryable: true });
  const rejected = () => new CallbackDeliveryError('rejected', { retryable: false });

  it('posts the payload once when the request succeeds', async () => {
    const transport = jest.fn().mockResolvedValue(undefined);

    await deliverThrough(transport, true);

    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith(callbackUrl, failurePayload, expect.any(AbortSignal));
  });

  it('aborts and retries requests that exceed the Actions response timeout', async () => {
    jest.useFakeTimers();
    const transport = jest.fn().mockImplementation(
      (_callbackUrl, _payload, signal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('The operation was aborted')));
        })
    );

    const delivery = deliverThrough(transport, true);
    const deliveryExpectation = expect(delivery).rejects.toThrow('The operation was aborted');

    await jest.advanceTimersByTimeAsync(responseTimeout * 4);

    await deliveryExpectation;
    expect(transport).toHaveBeenCalledTimes(3);
  });

  it('retries network errors and retryable delivery errors when retry is true', async () => {
    jest.useFakeTimers();
    const transport = jest
      .fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockRejectedValueOnce(serverError())
      .mockResolvedValueOnce(undefined);

    const delivery = deliverThrough(transport, true);
    const deliveryExpectation = expect(delivery).resolves.toBeUndefined();

    await jest.advanceTimersByTimeAsync(700);

    await deliveryExpectation;
    expect(transport).toHaveBeenCalledTimes(3);
  });

  it('does not retry when retry is false', async () => {
    const transport = jest.fn().mockRejectedValue(serverError());

    await expect(deliverThrough(transport, false)).rejects.toThrow('server error');

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('does not retry a delivery error that is not retryable', async () => {
    const transport = jest.fn().mockRejectedValue(rejected());

    await expect(deliverThrough(transport, true)).rejects.toThrow('rejected');

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('waits for the Retry-After delay instead of the backoff before retrying', async () => {
    jest.useFakeTimers();
    const transport = jest
      .fn()
      .mockRejectedValueOnce(
        new CallbackDeliveryError('throttled', { retryable: true, retryAfterMs: 30_000 })
      )
      .mockResolvedValueOnce(undefined);

    const delivery = deliverThrough(transport, true);

    await jest.advanceTimersByTimeAsync(29_999);
    expect(transport).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(1);
    await expect(delivery).resolves.toBeUndefined();
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('caps a Retry-After delay at 60 seconds and still retries', async () => {
    jest.useFakeTimers();
    const transport = jest
      .fn()
      .mockRejectedValueOnce(
        new CallbackDeliveryError('throttled', { retryable: true, retryAfterMs: 3_600_000 })
      )
      .mockResolvedValueOnce(undefined);

    const delivery = deliverThrough(transport, true);

    await jest.advanceTimersByTimeAsync(59_999);
    expect(transport).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(1);
    await expect(delivery).resolves.toBeUndefined();
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('throws after exhausting retryable delivery errors', async () => {
    jest.useFakeTimers();
    const transport = jest.fn().mockRejectedValue(serverError());

    const delivery = deliverThrough(transport, true);
    const deliveryExpectation = expect(delivery).rejects.toThrow('server error');

    await jest.advanceTimersByTimeAsync(700);

    await deliveryExpectation;
    expect(transport).toHaveBeenCalledTimes(3);
  });
});

describe('makeCallbackRequest response classification', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  const deliver = (retry: boolean) =>
    createCallbackDeliveryService().makeCallbackRequest({
      callbackUrl,
      payload: failurePayload,
      retry,
    });

  it('retries a 429 without Retry-After on the default backoff', async () => {
    jest.useFakeTimers();
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));

    const delivery = deliver(true);

    await jest.advanceTimersByTimeAsync(200);

    await expect(delivery).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('honors the Retry-After header of a 429 response', async () => {
    jest.useFakeTimers();
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '5' } }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));

    const delivery = deliver(true);

    await jest.advanceTimersByTimeAsync(4_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(1);
    await expect(delivery).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('honors the Retry-After of a Relay callback response', async () => {
    jest.useFakeTimers();
    const relayClient = {
      isRelayOrigin: jest.fn().mockReturnValue(true),
      postCallback: jest
        .fn()
        .mockResolvedValueOnce({ status: 429, headers: new Headers({ 'Retry-After': '5' }) })
        .mockResolvedValueOnce({ status: 204, headers: new Headers() }),
    };

    const delivery = createCallbackDeliveryService(jest.fn(), relayClient).makeCallbackRequest({
      callbackUrl,
      payload: failurePayload,
      retry: true,
    });

    await jest.advanceTimersByTimeAsync(4_999);
    expect(relayClient.postCallback).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(1);
    await expect(delivery).resolves.toBeUndefined();
    expect(relayClient.postCallback).toHaveBeenCalledTimes(2);
  });

  it('does not retry a 429 when retry is false', async () => {
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(null, { status: 429, headers: { 'Retry-After': '5' } }));

    await expect(deliver(false)).rejects.toThrow('Callback delivery failed with status 429');

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry a 4xx other than 429', async () => {
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(null, { status: 400, headers: { 'Retry-After': '5' } }));

    await expect(deliver(true)).rejects.toThrow('Callback delivery failed with status 400');

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
