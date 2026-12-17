/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EMPTY,
  from,
  concatMap,
  concatWith,
  defer,
  catchError,
  filter,
  map,
  type Observable,
} from 'rxjs';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { Logger } from '@kbn/logging';
import {
  AgentExecutionMode,
  isExecutionAbortedEvent,
  isExecutionFailedEvent,
  isExecutionStartedEvent,
  isExecutionTerminatedEvent,
  isMessageChunkEvent,
  isModelReasoningChunkEvent,
  isMessageDeliveredEvent,
  isInterimAnswerEvent,
  isRoundCompleteEvent,
  isToolCallEvent,
  isToolResultEvent,
  type ChatCallbackEvent,
  type ChatCallbackToolCall,
  type ChatEvent,
  type ExecutionTerminatedEvent,
  type SurfacePayload,
} from '@kbn/agent-builder-common';
import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import type {
  AgentExecution,
  ConversationAgentExecution,
} from '@kbn/agent-builder-server/execution';
import type { ConversationService } from '../../conversation';
import type { SurfacesService } from '../../surfaces';
import { serializeExecutionError } from '../utils/serialize_execution_error';
import type { CallbackDeliveryService } from './callback_delivery_service';

/**
 * The execution's callback URL when it has a usable one: a URL the Actions config does not allow
 * is logged and skipped.
 */
const getCallbackUrl = ({
  execution,
  callbackDeliveryService,
  logger,
}: {
  execution: ConversationAgentExecution;
  callbackDeliveryService: CallbackDeliveryService;
  logger: Logger;
}): string | undefined => {
  const callbackUrl = execution.agentParams.callback?.url;

  if (!callbackUrl) {
    return undefined;
  }

  try {
    callbackDeliveryService.validateCallbackUrl(callbackUrl);
  } catch (error) {
    logger.error(
      `Skipping callback delivery for execution ${execution.executionId}: ${error.message}`
    );

    return undefined;
  }

  return callbackUrl;
};

/** Never rejects: a failed delivery is logged. */
const sendFailureCallback = async ({
  execution,
  error,
  callbackUrl,
  callbackDeliveryService,
  logger,
}: {
  execution: AgentExecution;
  error: unknown;
  callbackUrl: string;
  callbackDeliveryService: CallbackDeliveryService;
  logger: Logger;
}): Promise<void> => {
  try {
    await callbackDeliveryService.makeCallbackRequest({
      payload: {
        execution_id: execution.executionId,
        error: serializeExecutionError(error),
        idempotency_key: execution.executionId,
      },
      callbackUrl,
      retry: true,
    });
  } catch (deliveryError) {
    logger.warn(
      `Failed to deliver failure callback for execution ${execution.executionId}: ${deliveryError.message}`
    );
  }
};

/**
 * Delivers the failure callback of an execution that never streamed events, such as one aborted
 * before it started. Never rejects; a no-op when the execution has no callback.
 */
export const deliverFailureCallback = async ({
  execution,
  error,
  callbackDeliveryService,
  logger,
}: {
  execution: AgentExecution;
  error: unknown;
  callbackDeliveryService: CallbackDeliveryService;
  logger: Logger;
}): Promise<void> => {
  // Only conversation executions have callbacks.
  if (execution.executionMode !== AgentExecutionMode.conversation) {
    return;
  }

  const callbackUrl = getCallbackUrl({ execution, callbackDeliveryService, logger });

  if (!callbackUrl) {
    return;
  }

  await sendFailureCallback({ execution, error, callbackUrl, callbackDeliveryService, logger });
};

/**
 * Delivers the execution's events to its configured callback URL, resolving once every
 * delivery has finished. Never rejects; a no-op when the execution has no callback.
 *
 * The terminal event, execution_terminated, is deferred until the stream completes. It is not the
 * last event emitted: the conversation_created or conversation_updated event follows it, and the
 * terminal event must be the last one delivered. Deferring also delivers it only after the
 * conversation has been persisted. If the stream errors first (e.g. the persistence write failed),
 * it is skipped and a failure callback is sent instead. round_complete is not delivered:
 * execution_terminated is the only terminal event of a completed run.
 *
 * execution_terminated also carries two fields that are never stored: the response message ready
 * to post on the surface, rendered with the attachments of the stored conversation, and a summary
 * of the tool calls seen on the stream.
 */
export const deliverCallbackEvents = ({
  execution,
  events$,
  request,
  callbackDeliveryService,
  conversationService,
  surfacesService,
  logger,
}: {
  execution: AgentExecution;
  events$: Observable<ChatEvent>;
  request: KibanaRequest;
  callbackDeliveryService: CallbackDeliveryService;
  conversationService: ConversationService;
  surfacesService: SurfacesService;
  logger: Logger;
}): Promise<void> => {
  // Only conversation executions have callbacks.
  if (execution.executionMode !== AgentExecutionMode.conversation) {
    return Promise.resolve();
  }

  const callbackUrl = getCallbackUrl({ execution, callbackDeliveryService, logger });

  if (!callbackUrl) {
    return Promise.resolve();
  }

  const deliverEvent = (event?: ChatCallbackEvent) => {
    if (!event) {
      return EMPTY;
    }

    const isTerminal = isExecutionTerminatedEvent(event);

    // Deferred so the request only starts once subscribed, after the previous delivery settled.
    return defer(() =>
      callbackDeliveryService.makeCallbackRequest({
        payload: {
          execution_id: execution.executionId,
          event,
          ...(isTerminal ? { idempotency_key: execution.executionId } : {}),
        },
        callbackUrl,
        retry: isTerminal,
      })
    ).pipe(
      catchError((error) => {
        logger.warn(
          `Failed to deliver callback event for execution ${execution.executionId}: ${error.message}`
        );

        return EMPTY;
      })
    );
  };

  return new Promise<void>((resolve) => {
    let executionTerminatedEvent: ExecutionTerminatedEvent | undefined;

    const toolCalls = new Map<string, ChatCallbackToolCall>();

    events$
      .pipe(
        filter(
          (event) =>
            !isMessageChunkEvent(event) &&
            !isModelReasoningChunkEvent(event) &&
            !isExecutionStartedEvent(event) &&
            // These notifications are not delivered on the callback.
            !isMessageDeliveredEvent(event) &&
            !isInterimAnswerEvent(event) &&
            // execution_terminated is the terminal event consumers act on.
            !isRoundCompleteEvent(event) &&
            // The failure callback is the only terminal representation of a failed or aborted run.
            !isExecutionFailedEvent(event) &&
            !isExecutionAbortedEvent(event)
        ),
        map((event): ChatCallbackEvent => {
          if (isToolCallEvent(event)) {
            const { tool_call_id: toolCallId, tool_id: toolId, intent } = event.data;

            toolCalls.set(toolCallId, {
              tool_call_id: toolCallId,
              tool_id: toolId,
              ...(intent ? { intent } : {}),
            });
          } else if (isToolResultEvent(event)) {
            // Capture the intent before delivery queues the result and a later call can reuse its ID.
            const intent = toolCalls.get(event.data.tool_call_id)?.intent;
            if (intent) {
              return { ...event, data: { ...event.data, intent } };
            }
          }

          return event;
        }),
        concatMap((event) => {
          // Hold the terminal event back until the stream completes (persistence succeeded).
          if (isExecutionTerminatedEvent(event)) {
            executionTerminatedEvent = event;

            return EMPTY;
          }

          return deliverEvent(event);
        }),
        // Deliver the buffered terminal event last, only on successful completion. On a stream
        // error concatWith propagates it to catchError below, skipping this delivery.
        concatWith(
          defer(() =>
            from(
              executionTerminatedEvent
                ? renderSurfacePayload({
                    event: executionTerminatedEvent,
                    execution,
                    request,
                    conversationService,
                    surfacesService,
                    logger,
                  })
                : Promise.resolve(undefined)
            )
          ).pipe(
            concatMap((surfacePayload) =>
              deliverEvent(
                executionTerminatedEvent && {
                  ...executionTerminatedEvent,
                  surface_payload: surfacePayload,
                  tool_calls: [...toolCalls.values()],
                }
              )
            )
          )
        ),
        catchError((error) =>
          from(
            sendFailureCallback({ execution, error, callbackUrl, callbackDeliveryService, logger })
          )
        )
      )
      .subscribe({
        complete: () => resolve(),
        error: () => resolve(),
      });
  });
};

const readAttachments = async ({
  execution,
  request,
  conversationService,
}: {
  execution: ConversationAgentExecution;
  request: KibanaRequest;
  conversationService: ConversationService;
}): Promise<VersionedAttachment[]> => {
  const { owner, runAs } = execution;
  const { conversationId, storeConversation } = execution.agentParams;

  if (!owner || !conversationId || storeConversation === false) {
    return [];
  }

  const conversationClient = await conversationService.getScopedClientAsUser({
    request,
    user: { ...owner, isAdmin: false },
    ...(runAs ? { runAs: runAs.serviceAccountId } : {}),
  });
  const { attachments = [] } = await conversationClient.get(conversationId);

  return attachments;
};

const renderSurfacePayload = async ({
  event: {
    data: { outcome },
  },
  execution,
  request,
  conversationService,
  surfacesService,
  logger,
}: {
  event: ExecutionTerminatedEvent;
  execution: ConversationAgentExecution;
  request: KibanaRequest;
  conversationService: ConversationService;
  surfacesService: SurfacesService;
  logger: Logger;
}): Promise<SurfacePayload | undefined> => {
  if (outcome.type !== 'responded') {
    return undefined;
  }

  try {
    const attachments = await readAttachments({ execution, request, conversationService });

    return await surfacesService.renderPayload(
      { message: outcome.response.message, attachments },
      {
        originType: execution.agentParams.origin?.type,
        agentId: execution.agentId,
        request,
        spaceId: execution.spaceId,
      }
    );
  } catch (error) {
    logger.warn(
      `Failed to read the attachments of execution ${execution.executionId} for its callback: ${error.message}`
    );

    return undefined;
  }
};
