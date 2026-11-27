/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  IClusterClient,
  KibanaRequest,
  Logger,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import type { SpaceId } from '@kbn/core-spaces-common';
import {
  appendDualAnyEvent,
  connectorTypeIsDual,
  getConnectorSpec,
  isDualConnectorSpec,
  type HandleEventsHttpResponse,
  MAX_CONNECTOR_TYPE_ID_LENGTH,
  normalizeConnectorTypeId,
  parseHandleEventsResult,
  validateEmittedEvents,
} from '@kbn/connector-specs';

import type { IngestEventsRequestQuery } from '../../common/routes/events/apis/ingest';
import type { InMemoryConnector, RawAction } from '../types';
import { resolveConnectorEventScheduleRequest } from './event_identity';
import {
  INBOUND_EVENTS_DISABLED_MESSAGE,
  INBOUND_EVENTS_UNEXPECTED_ERROR_MESSAGE,
} from './constants';
import { logInboundIngressOutcome } from './log_inbound_ingress_outcome';
import { publishConnectorEvent } from './publish_connector_event';
import type { ConnectorEventEmitParams, DispatchConnectorEventsResult } from './types';
import { resolveKibanaInboundRequest } from './resolve_kibana_inbound_request';
import { extractIngestToken, verifyIngestToken } from './verify_ingress_auth';
import { loadIngressCredential, parseIngestToken } from './ingress_credential';
import type { InboundEventRateLimiter } from './inbound_event_rate_limiter';
import { loadInboundConnector } from './load_inbound_connector';
import { readIngressQuery } from './read_ingress_query';
import { validateSpokeHttpHeaders } from './spoke_http';

export type IngestInboundEventResult =
  | { status: 'forbidden'; body: string }
  | { status: 'not_found' }
  | { status: 'error'; statusCode: 500; body: string }
  | { status: 'accepted'; body: { ok: true } }
  | { status: 'rate_limited'; retryAfterSeconds: number; budget: 'connector' }
  | {
      status: 'spoke_http';
      statusCode: number;
      body?: unknown;
      headers?: Record<string, string>;
    };

export interface IngestInboundEventInput {
  connectorTypeId: string;
  connectorId: string;
  spaceId: SpaceId;
  /**
   * The route request. Headers, query, body, the socket address, and the request id are
   * read from it. A UIAM service-account bearer is authenticated on this same object.
   */
  request: KibanaRequest<unknown, IngestEventsRequestQuery, unknown>;
}

export interface IngestInboundEventParams extends IngestInboundEventInput {
  inboundEventsEnabled: boolean;
  isActionTypeEnabled: (actionTypeId: string) => boolean;
  maxEmitted: number;
  maxBodyBytes: number;
  emitConnectorEvents: (params: ConnectorEventEmitParams) => Promise<DispatchConnectorEventsResult>;
  logger: Logger;
  getUnsecuredSavedObjectsClient: (spaceId: string) => Promise<SavedObjectsClientContract>;
  getDecryptedConnectorAttributes: (connectorId: string, spaceId: string) => Promise<RawAction>;
  getElasticsearchClient: () => Promise<IClusterClient>;
  getKibanaRequestAccess: (request: KibanaRequest) => Promise<boolean>;
  inMemoryConnectors: InMemoryConnector[];
  rateLimiter: InboundEventRateLimiter;
}

const toEmittedHttpResult = (
  httpResponse: HandleEventsHttpResponse,
  headers: Record<string, string> | undefined
): IngestInboundEventResult => {
  const { status, body: spokeBody } = httpResponse;
  return {
    status: 'spoke_http',
    statusCode: status,
    ...(spokeBody !== undefined ? { body: spokeBody } : {}),
    ...(headers !== undefined ? { headers } : {}),
  };
};

/** Legacy `config.ingestTokenHash`. Nothing reads it; the live hash is on the ingress credential. */
const stripIngestTokenHash = (config: Record<string, unknown>): Record<string, unknown> => {
  const { ingestTokenHash: _omit, ...spokeConfig } = config;
  return spokeConfig;
};

/**
 * Orchestrates inbound connector event ingest and maps connector HTTP acks to the caller.
 */
export async function ingestInboundEvent({
  connectorTypeId: connectorTypeIdParam,
  connectorId,
  spaceId,
  request,
  inboundEventsEnabled,
  isActionTypeEnabled,
  maxEmitted,
  maxBodyBytes,
  emitConnectorEvents,
  logger,
  getUnsecuredSavedObjectsClient,
  getDecryptedConnectorAttributes,
  getElasticsearchClient,
  getKibanaRequestAccess,
  inMemoryConnectors,
  rateLimiter,
}: IngestInboundEventParams): Promise<IngestInboundEventResult> {
  const { headers, query, body, id: requestId } = request;
  const remoteAddress = request.socket.remoteAddress;
  const connectorTypeId = normalizeConnectorTypeId(connectorTypeIdParam);
  const baseLog = {
    spaceId,
    connectorId,
    connectorTypeId,
    requestId,
  };

  if (!inboundEventsEnabled) {
    logInboundIngressOutcome(logger, { ...baseLog, outcome: 'disabled' });
    return { status: 'forbidden', body: INBOUND_EVENTS_DISABLED_MESSAGE };
  }

  // Socket plus connector. Behind a proxy the socket is shared, so each connector has its own bucket.
  const remoteAddressKey = `${
    remoteAddress || 'unknown'
  }\0${spaceId}\0${connectorTypeId}\0${connectorId}`;

  const rateLimited = (retryAfterSeconds: number): IngestInboundEventResult => {
    logInboundIngressOutcome(logger, {
      ...baseLog,
      outcome: 'rate_limited',
      detail: `budget=connector retryAfter=${retryAfterSeconds}`,
      budget: 'connector',
      retryAfterSeconds,
    });
    return { status: 'rate_limited', retryAfterSeconds, budget: 'connector' };
  };

  const notFound = (
    outcome: 'no_spec' | 'load_miss' | 'auth_fail',
    detail?: string
  ): IngestInboundEventResult => {
    logInboundIngressOutcome(logger, {
      ...baseLog,
      outcome,
      ...(detail !== undefined ? { detail } : {}),
    });
    // A missing type or connector must not take a key. The id is chosen by the caller.
    if (outcome === 'auth_fail') {
      rateLimiter.recordRemoteAddressFailure(remoteAddressKey);
    }
    return { status: 'not_found' };
  };

  const addressDecision = rateLimiter.peekRemoteAddress(remoteAddressKey);
  if (!addressDecision.allowed) {
    logInboundIngressOutcome(logger, {
      ...baseLog,
      outcome: 'rate_limited',
      detail: `budget=remote_address retryAfter=${addressDecision.retryAfterSeconds}`,
      budget: 'remoteAddress',
      retryAfterSeconds: addressDecision.retryAfterSeconds,
    });
    // Same 404 as a missing connector. A 429 here would show that the connector exists.
    return { status: 'not_found' };
  }

  // Path schema maxLength is pre-normalize; reject post-normalize oversize (e.g. undotted 64 + '.').
  if (connectorTypeId.length > MAX_CONNECTOR_TYPE_ID_LENGTH) {
    return notFound('no_spec');
  }

  const spec = getConnectorSpec(connectorTypeId);
  if (!spec?.events) {
    return notFound('no_spec');
  }

  if (!isActionTypeEnabled(connectorTypeId)) {
    return notFound('no_spec', 'type_disabled');
  }

  const unsecuredSavedObjectsClient = await getUnsecuredSavedObjectsClient(spaceId);

  const connector = await loadInboundConnector({
    connectorId,
    connectorTypeId,
    spaceId,
    unsecuredSavedObjectsClient,
    inMemoryConnectors,
    logger,
  });
  if (!connector) {
    return notFound('load_miss');
  }

  const connectorEventsEnabled = connector.hasPreconfiguredInboundEvents === true;

  if (
    connectorTypeIsDual(connector.connectorTypeId) &&
    !connectorEventsEnabled &&
    connector.hasInboundEventIdentity !== true
  ) {
    return notFound('load_miss', 'inbound_events_disabled');
  }

  let kibanaScheduleRequest: KibanaRequest | undefined;
  let authenticatedUser: string | undefined;
  // In-memory events-on connectors have no ingest token. A saved identity stays on the token path.
  if (connectorEventsEnabled && connector.hasInboundEventIdentity !== true) {
    try {
      const resolvedInboundRequest = await resolveKibanaInboundRequest({
        inboundRequest: request,
        spaceId,
        elasticsearchClient: await getElasticsearchClient(),
        getKibanaRequestAccess,
      });
      kibanaScheduleRequest = resolvedInboundRequest?.request;
      authenticatedUser = resolvedInboundRequest?.authenticatedUser;
    } catch (error) {
      logInboundIngressOutcome(logger, {
        ...baseLog,
        outcome: 'handle_fail',
        detail: error instanceof Error ? error.message : String(error),
      });
      return {
        status: 'error',
        statusCode: 500,
        body: INBOUND_EVENTS_UNEXPECTED_ERROR_MESSAGE,
      };
    }
    if (!kibanaScheduleRequest) {
      return notFound('auth_fail');
    }
  } else {
    const providedToken = extractIngestToken({
      query,
      headers,
    });
    const parsedToken = providedToken ? parseIngestToken(providedToken) : undefined;
    if (!providedToken || !parsedToken) {
      return notFound('auth_fail');
    }

    const credential = await loadIngressCredential({
      unsecuredSavedObjectsClient,
      credentialId: parsedToken.credentialId,
      connectorId,
    });
    if (
      !credential ||
      !verifyIngestToken({
        connectorId,
        spaceId,
        providedToken,
        ingestTokenHash: credential.ingestTokenHash,
      })
    ) {
      return notFound('auth_fail');
    }
  }

  const connectorDecision = rateLimiter.consume(
    'connector',
    `${spaceId}\0${connectorTypeId}\0${connectorId}`
  );
  if (!connectorDecision.allowed) {
    return rateLimited(connectorDecision.retryAfterSeconds);
  }

  const ingressQuery = readIngressQuery(query);

  try {
    const parsed = parseHandleEventsResult(
      await spec.events.handleEvents({
        connectorId,
        connectorTypeId,
        spaceId,
        config: stripIngestTokenHash(connector.config),
        rawBody: body,
        headers: Object.fromEntries(
          (spec.events.headers ?? []).map((name) => [name, headers[name]])
        ),
        log: logger,
        ...(Object.keys(ingressQuery).length > 0 ? { query: ingressQuery } : {}),
      }),
      { maxEvents: maxEmitted, maxPayloadBytes: maxBodyBytes }
    );
    if (!parsed.ok) {
      logInboundIngressOutcome(logger, {
        ...baseLog,
        outcome: 'handle_fail',
        detail: `invalid_handleEvents_result ${parsed.message}`,
      });
      return {
        status: 'error',
        statusCode: 500,
        body: INBOUND_EVENTS_UNEXPECTED_ERROR_MESSAGE,
      };
    }
    const result = parsed.data;

    if (result.type === 'http') {
      const spokeHeaders = validateSpokeHttpHeaders(result.httpResponse.headers);
      if (spokeHeaders === 'invalid') {
        logInboundIngressOutcome(logger, {
          ...baseLog,
          outcome: 'handle_fail',
          detail: 'invalid_http_ack',
        });
        return {
          status: 'error',
          statusCode: 500,
          body: INBOUND_EVENTS_UNEXPECTED_ERROR_MESSAGE,
        };
      }
      const { status, body: spokeBody } = result.httpResponse;
      logInboundIngressOutcome(logger, {
        ...baseLog,
        outcome: 'http_ack',
        detail: `status=${status}`,
      });
      return {
        status: 'spoke_http',
        statusCode: status,
        ...(spokeBody !== undefined ? { body: spokeBody } : {}),
        ...(spokeHeaders !== undefined ? { headers: spokeHeaders } : {}),
      };
    }

    const emitHttpResponse = result.httpResponse;
    let emitHttpHeaders: Record<string, string> | undefined;
    if (emitHttpResponse !== undefined) {
      const spokeHeaders = validateSpokeHttpHeaders(emitHttpResponse.headers);
      if (spokeHeaders === 'invalid') {
        logInboundIngressOutcome(logger, {
          ...baseLog,
          outcome: 'handle_fail',
          detail: 'invalid_http_ack',
        });
        return {
          status: 'error',
          statusCode: 500,
          body: INBOUND_EVENTS_UNEXPECTED_ERROR_MESSAGE,
        };
      }
      emitHttpHeaders = spokeHeaders;
    }

    const finishEmit = (): IngestInboundEventResult =>
      emitHttpResponse !== undefined
        ? toEmittedHttpResult(emitHttpResponse, emitHttpHeaders)
        : { status: 'accepted', body: { ok: true } };

    if (result.events.length > maxEmitted) {
      logInboundIngressOutcome(logger, {
        ...baseLog,
        outcome: 'handle_fail',
        detail: `emitted_events=${result.events.length}_max=${maxEmitted}`,
      });
      return {
        status: 'error',
        statusCode: 500,
        body: INBOUND_EVENTS_UNEXPECTED_ERROR_MESSAGE,
      };
    }

    const validation = validateEmittedEvents(spec.events?.definitions ?? {}, result.events);
    const validationErrors = validation.ok ? [] : validation.errors;
    const droppedNamedEvents =
      isDualConnectorSpec(spec) &&
      validationErrors.length > 0 &&
      validationErrors.every(
        (error) => error.type === 'invalid_payload' || error.type === 'unknown_event_id'
      );
    if (!validation.ok && !droppedNamedEvents) {
      logInboundIngressOutcome(logger, {
        ...baseLog,
        outcome: 'validate_fail',
        detail: JSON.stringify(validation.errors),
      });
      return {
        status: 'error',
        statusCode: 500,
        body: INBOUND_EVENTS_UNEXPECTED_ERROR_MESSAGE,
      };
    }

    const droppedIndexes = new Set(validationErrors.map((error) => error.index));
    if (droppedNamedEvents) {
      logger.warn(
        `Dropped connector events that failed validation (eventIds=${validationErrors
          .map((error) => error.eventId)
          .join(',')})`
      );
    }
    const spokeEvents = result.events.filter((_, index) => !droppedIndexes.has(index));
    const publishableEvents = appendDualAnyEvent({ spec, events: spokeEvents, rawBody: body });

    if (publishableEvents.length === 0) {
      logInboundIngressOutcome(logger, {
        ...baseLog,
        outcome: 'accepted',
      });
      return finishEmit();
    }

    for (const event of publishableEvents) {
      await publishConnectorEvent(event.eventId, {
        ...event.payload,
        connectorId,
        connectorTypeId,
        spaceId,
        correlationKey: event.correlationKey,
      });
    }

    let scheduleRequest = kibanaScheduleRequest;
    if (!scheduleRequest) {
      try {
        const attributes = await getDecryptedConnectorAttributes(connectorId, spaceId);
        scheduleRequest = resolveConnectorEventScheduleRequest(attributes, spaceId);
      } catch (error) {
        logInboundIngressOutcome(logger, {
          ...baseLog,
          outcome: 'identity_missing',
          detail: `decrypt_failed ${error instanceof Error ? error.message : String(error)}`,
        });
        return finishEmit();
      }
    }

    if (!scheduleRequest) {
      logInboundIngressOutcome(logger, {
        ...baseLog,
        outcome: 'identity_missing',
        detail: 'missing_api_key',
      });
      return finishEmit();
    }

    let emitFailures = 0;
    const emitFailureDetails: string[] = [];
    for (const event of publishableEvents) {
      try {
        const emitResult = await emitConnectorEvents({
          eventId: event.eventId,
          payload: event.payload,
          spaceId,
          connectorId,
          connectorTypeId,
          correlationKey: event.correlationKey,
          request: scheduleRequest,
          ...(authenticatedUser ? { authenticatedUser } : {}),
        });
        // HTTP stays 202; ingest logs a single emit_partial outcome.
        if (!emitResult.ok) {
          emitFailures += 1;
          emitFailureDetails.push(`${event.eventId} ${emitResult.reason}: ${emitResult.message}`);
        }
      } catch (error) {
        emitFailures += 1;
        emitFailureDetails.push(
          `${event.eventId} threw: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    if (emitFailures > 0) {
      logInboundIngressOutcome(logger, {
        ...baseLog,
        outcome: 'emit_partial',
        detail: `emit_failures=${emitFailures}_of=${
          publishableEvents.length
        } ${emitFailureDetails.join('; ')}`,
      });
    } else {
      logInboundIngressOutcome(logger, {
        ...baseLog,
        outcome: 'accepted',
        detail: publishableEvents.map((event) => event.eventId).join(','),
      });
    }

    return finishEmit();
  } catch (error) {
    logInboundIngressOutcome(logger, {
      ...baseLog,
      outcome: 'handle_fail',
      detail: error instanceof Error ? error.message : String(error),
    });
    return {
      status: 'error',
      statusCode: 500,
      body: INBOUND_EVENTS_UNEXPECTED_ERROR_MESSAGE,
    };
  }
}
