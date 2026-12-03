/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Socket } from 'node:net';

import { errors } from '@elastic/elasticsearch';
import { computeTokenHmac } from '@kbn/crypto';
import type { DiagnosticResult, TransportResult } from '@elastic/elasticsearch';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { DEFAULT_SPACE_ID, type SpaceId } from '@kbn/core-spaces-common';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import { SavedObjectsErrorHelpers, defineTopic, type Topic } from '@kbn/core/server';
import { coreMock } from '@kbn/core/server/mocks';
import { CLOUD_SERVICE_ACCOUNT_REALM_TYPE } from '@kbn/core-security-common';
import {
  ES_CLIENT_AUTHENTICATION_HEADER,
  isExternalUiamCredential,
} from '@kbn/core-security-server';
import { z } from '@kbn/zod/v4';
import type { ConnectorEventHubFields } from '@kbn/connector-topics';
import {
  buildEventId,
  MAX_CONNECTOR_TYPE_ID_LENGTH,
  MAX_HANDSHAKE_CHALLENGE_LENGTH,
} from '@kbn/connector-specs';

import { CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE } from '../constants/saved_objects';
import { composeIngestToken } from './ingress_credential';
import { INBOUND_EVENTS_DISABLED_MESSAGE, INBOUND_EVENTS_MAX_EMITTED_DEFAULT } from './constants';
import { dispatchConnectorEvents } from './dispatch_connector_events';
import { ingestInboundEvent } from './ingest';
import { setConnectorEventPublisher } from './publish_connector_event';
import { InboundEventRateLimiter } from './inbound_event_rate_limiter';
import { mapIngestResultToResponse } from './map_ingest_result_to_response';
import {
  INBOUND_INGRESS_OUTCOME_DETAIL_MAX_LENGTH,
  truncateInboundIngressDetail,
} from './log_inbound_ingress_outcome';
import type { InMemoryConnector, RawAction } from '../types';
import { encodeApiKey } from './event_identity/encode_api_key';
import type {
  ConnectorEventEmitParams,
  ConnectorEventEmitter,
  DispatchConnectorEventsResult,
} from './types';

jest.mock('@kbn/connector-specs', () => {
  const actual = jest.requireActual('@kbn/connector-specs');
  return {
    ...actual,
    getConnectorSpec: jest.fn(),
    connectorTypeIsDual: jest.fn((actionTypeId: string) =>
      actual.connectorTypeIsDual(actionTypeId)
    ),
  };
});

import { connectorTypeIsDual, connectorsSpecs, getConnectorSpec } from '@kbn/connector-specs';

const getConnectorSpecMock = getConnectorSpec as jest.MockedFunction<typeof getConnectorSpec>;

describe('ingestInboundEvent', () => {
  const logger = loggingSystemMock.createLogger();
  const unsecuredSavedObjectsClient = savedObjectsClientMock.create();
  const getUnsecuredSavedObjectsClient = jest.fn().mockResolvedValue(unsecuredSavedObjectsClient);
  const emitConnectorEvents = jest
    .fn<Promise<DispatchConnectorEventsResult>, [ConnectorEventEmitParams]>()
    .mockResolvedValue({ ok: true });
  const storedApiKey = encodeApiKey('es-id', 'es-secret')!;
  const getDecryptedConnectorAttributes = jest.fn<Promise<RawAction>, [string, string]>();
  const elasticsearchClient = elasticsearchClientMock.createClusterClient();
  const getElasticsearchClient = jest.fn().mockResolvedValue(elasticsearchClient);
  const getKibanaRequestAccess = jest.fn().mockResolvedValue(true);
  let rateLimiter: InboundEventRateLimiter;

  const connectorId = 'connector-1';
  const credentialId = 'cred-1';
  const token = composeIngestToken(credentialId, 'ingest-token-value');
  const spaceId = DEFAULT_SPACE_ID;
  const ingestTokenHash = computeTokenHmac(token, connectorId, spaceId);

  const mockConnectorGet = (config: Record<string, unknown> = { other: 'kept' }) => ({
    id: connectorId,
    type: 'action',
    references: [],
    attributes: {
      actionTypeId: '.myConnector',
      name: 'Test',
      isMissingSecrets: false,
      config,
      secrets: { apiKey: 'should-not-reach-spoke' },
    },
  });

  const mockCredentialGet = (
    overrides: {
      id?: string;
      connectorId?: string;
      ingestTokenHash?: string;
    } = {}
  ) => ({
    id: overrides.id ?? credentialId,
    type: CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE,
    references: [],
    attributes: {
      connectorId: overrides.connectorId ?? connectorId,
      ingestTokenHash: overrides.ingestTokenHash ?? ingestTokenHash,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  });

  const createFakeSpec = (handleEvents: jest.Mock, headers?: string[]) =>
    ({
      metadata: {
        id: '.myConnector',
        displayName: 'My Connector',
        description: 'test',
        minimumLicense: 'gold',
        supportedFeatureIds: ['workflows'],
      },
      actions: {},
      test: { enabled: false, handler: async () => ({}) },
      events: {
        definitions: {
          received: {
            eventId: buildEventId('.myConnector', 'received'),
            title: 'Received',
            description: 'test',
            eventSchema: z.object({ body: z.unknown() }),
          },
        },
        headers,
        handleEvents,
      },
    }) as ReturnType<typeof getConnectorSpec>;

  beforeEach(() => {
    jest.clearAllMocks();
    (connectorTypeIsDual as jest.Mock).mockImplementation((actionTypeId: string) =>
      jest.requireActual('@kbn/connector-specs').connectorTypeIsDual(actionTypeId)
    );
    emitConnectorEvents.mockResolvedValue({ ok: true });
    getDecryptedConnectorAttributes.mockResolvedValue({
      actionTypeId: '.myConnector',
      name: 'Test',
      isMissingSecrets: false,
      config: {},
      secrets: {},
      apiKey: storedApiKey,
    });
    getUnsecuredSavedObjectsClient.mockResolvedValue(unsecuredSavedObjectsClient);
    unsecuredSavedObjectsClient.get.mockImplementation(async (type, id) => {
      if (type === CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE) {
        if (id !== credentialId) {
          throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
        }
        return mockCredentialGet() as never;
      }
      return mockConnectorGet() as never;
    });
    setConnectorEventPublisher(undefined);
    rateLimiter = new InboundEventRateLimiter({
      enabled: false,
      maxKeys: 10_000,
      remoteAddress: { limit: 10, windowMs: 60_000 },
      connector: { limit: 300, windowMs: 60_000 },
    });
  });

  const run = async (overrides?: {
    enabled?: boolean;
    isActionTypeEnabled?: (actionTypeId: string) => boolean;
    maxEmitted?: number;
    maxBodyBytes?: number;
    connectorTypeId?: string;
    connectorId?: string;
    spaceId?: SpaceId;
    query?: Record<string, unknown>;
    headers?: Record<string, string>;
    emit?: (params: ConnectorEventEmitParams) => Promise<DispatchConnectorEventsResult>;
    inMemoryConnectors?: InMemoryConnector[];
    remoteAddress?: string;
    omitRemoteAddress?: boolean;
    rateLimiter?: InboundEventRateLimiter;
  }) => {
    const response = httpServerMock.createResponseFactory();
    const headers = overrides?.headers ?? {};
    const query = overrides?.query ?? { token };
    const body = { hello: 'world' };
    const socket = new Socket();
    if (!overrides?.omitRemoteAddress) {
      const address = overrides?.remoteAddress ?? '203.0.113.4';
      Object.defineProperty(socket, 'remoteAddress', { get: () => address });
    }
    const result = await ingestInboundEvent({
      connectorTypeId: overrides?.connectorTypeId ?? 'myConnector',
      connectorId: overrides?.connectorId ?? connectorId,
      spaceId: overrides?.spaceId ?? spaceId,
      request: httpServerMock.createKibanaRequest({
        headers,
        query,
        body,
        socket,
      }),
      inboundEventsEnabled: overrides?.enabled ?? true,
      isActionTypeEnabled: overrides?.isActionTypeEnabled ?? (() => true),
      maxEmitted: overrides?.maxEmitted ?? INBOUND_EVENTS_MAX_EMITTED_DEFAULT,
      maxBodyBytes: overrides?.maxBodyBytes ?? 1024 * 1024,
      emitConnectorEvents: overrides?.emit ?? emitConnectorEvents,
      logger,
      getUnsecuredSavedObjectsClient,
      getDecryptedConnectorAttributes,
      getElasticsearchClient,
      getKibanaRequestAccess,
      inMemoryConnectors: overrides?.inMemoryConnectors ?? [],
      rateLimiter: overrides?.rateLimiter ?? rateLimiter,
    });
    mapIngestResultToResponse(result, response);
    return { response, result };
  };

  const expectOutcome = (level: 'debug' | 'info' | 'warn' | 'error', outcome: string) => {
    expect(logger[level]).toHaveBeenCalledWith(
      expect.stringContaining(`outcome=${outcome}`),
      expect.objectContaining({
        inboundEvents: expect.objectContaining({
          outcome,
          spaceId: 'default',
          connectorId,
          connectorTypeId: expect.any(String),
          requestId: expect.any(String),
        }),
      })
    );
  };

  it('returns 403 when inbound events are disabled', async () => {
    const { response: res } = await run({ enabled: false });
    expect(res.forbidden).toHaveBeenCalledWith({ body: INBOUND_EVENTS_DISABLED_MESSAGE });
    expect(getUnsecuredSavedObjectsClient).not.toHaveBeenCalled();
    expect(unsecuredSavedObjectsClient.get).not.toHaveBeenCalled();
    expectOutcome('warn', 'disabled');
  });

  it('returns 404 when the spec has no events', async () => {
    getConnectorSpecMock.mockReturnValue(undefined);
    const { response: res } = await run();
    expect(res.notFound).toHaveBeenCalled();
    expectOutcome('debug', 'no_spec');
  });

  it('returns 404 when a dual connector is not enabled for inbound events', async () => {
    (connectorTypeIsDual as jest.Mock).mockReturnValue(true);
    const handleEvents = jest.fn();
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run();
    expect(res.notFound).toHaveBeenCalled();
    expect(handleEvents).not.toHaveBeenCalled();
    expectOutcome('debug', 'load_miss');
  });

  it('accepts a dual connector that still has inbound events enabled', async () => {
    (connectorTypeIsDual as jest.Mock).mockReturnValue(true);
    const handleEvents = jest.fn().mockResolvedValue({ type: 'emit', events: [] });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );
    unsecuredSavedObjectsClient.get.mockImplementation(async (type, id) => {
      if (type === CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE) {
        if (id !== credentialId) {
          throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
        }
        return mockCredentialGet() as never;
      }
      return {
        ...mockConnectorGet(),
        attributes: {
          ...mockConnectorGet().attributes,
          hasInboundEventIdentity: true,
        },
      } as never;
    });
    const { response: res } = await run();
    expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
    expect(handleEvents).toHaveBeenCalled();
  });

  const memoryConnector = (eventsEnabled = false): InMemoryConnector => ({
    id: connectorId,
    actionTypeId: '.myConnector',
    name: 'Memory',
    config: { other: 'kept' },
    secrets: {},
    isMissingSecrets: false,
    isPreconfigured: true,
    isSystemAction: false,
    isDeprecated: false,
    isConnectorTypeDeprecated: false,
    isDynamic: true,
    ...(eventsEnabled ? { isInboundEventsEnabled: true } : {}),
  });

  it('returns 404 when an in-memory dual connector has events off', async () => {
    (connectorTypeIsDual as jest.Mock).mockReturnValue(true);
    const handleEvents = jest.fn();
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run({
      query: {},
      headers: { authorization: 'ApiKey install-key' },
      inMemoryConnectors: [memoryConnector(false)],
    });
    expect(res.notFound).toHaveBeenCalled();
    expect(handleEvents).not.toHaveBeenCalled();
    expect(logger.debug).toHaveBeenCalledWith(
      expect.stringContaining('detail=inbound_events_disabled'),
      expect.anything()
    );
  });

  it('emits for an in-memory connector with events enabled and an ApiKey', async () => {
    (connectorTypeIsDual as jest.Mock).mockReturnValue(true);
    const apiKey = Buffer.from('es-id:es-secret').toString('base64');
    const eventId = buildEventId('.myConnector', 'received');
    const handleEvents = jest.fn().mockResolvedValue({
      type: 'emit',
      events: [{ eventId, correlationKey: 'corr-1', payload: { body: { hello: 'world' } } }],
    });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run({
      query: {},
      headers: { authorization: `ApiKey ${apiKey}` },
      inMemoryConnectors: [memoryConnector(true)],
    });
    expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
    expect(handleEvents).toHaveBeenCalled();
    expect(getDecryptedConnectorAttributes).not.toHaveBeenCalled();
    expect(emitConnectorEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId,
        request: expect.objectContaining({
          headers: expect.objectContaining({ authorization: `ApiKey ${apiKey}` }),
        }),
      })
    );
  });

  it('emits for an in-memory connector when a service-account bearer is accepted', async () => {
    (connectorTypeIsDual as jest.Mock).mockReturnValue(true);
    const authorization = 'Bearer essu_exchange';
    const clientAuthentication = 'gateway-secret';
    const eventId = buildEventId('.myConnector', 'received');
    elasticsearchClient.asScoped().asCurrentUser.security.authenticate.mockResolvedValueOnce({
      username: 'sa-id',
      authentication_realm: {
        name: CLOUD_SERVICE_ACCOUNT_REALM_TYPE,
        type: CLOUD_SERVICE_ACCOUNT_REALM_TYPE,
      },
    } as never);
    const handleEvents = jest.fn().mockResolvedValue({
      type: 'emit',
      events: [{ eventId, correlationKey: 'corr-1', payload: { body: { hello: 'world' } } }],
    });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );

    const { response: res } = await run({
      query: {},
      headers: {
        authorization,
        [ES_CLIENT_AUTHENTICATION_HEADER]: clientAuthentication,
      },
      inMemoryConnectors: [memoryConnector(true)],
    });

    expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
    expect(elasticsearchClient.asScoped).toHaveBeenCalledWith(
      expect.objectContaining({ isFakeRequest: false })
    );
    expect(getDecryptedConnectorAttributes).not.toHaveBeenCalled();
    expect(emitConnectorEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId,
        request: expect.objectContaining({
          isFakeRequest: true,
          headers: expect.objectContaining({
            authorization,
            [ES_CLIENT_AUTHENTICATION_HEADER]: clientAuthentication,
          }),
        }),
      })
    );
    const emitted = emitConnectorEvents.mock.calls[0]?.[0];
    if (!emitted) {
      throw new Error('expected emitConnectorEvents to be called');
    }
    expect(isExternalUiamCredential(emitted.request)).toBe(false);
  });

  it('returns 404 and does not emit when the bearer is not a service account', async () => {
    (connectorTypeIsDual as jest.Mock).mockReturnValue(true);
    elasticsearchClient.asScoped().asCurrentUser.security.authenticate.mockResolvedValueOnce({
      username: 'user',
      authentication_realm: { name: 'cloud', type: 'cloud' },
    } as never);
    const handleEvents = jest.fn();
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );

    const { response: res } = await run({
      query: {},
      headers: {
        authorization: 'Bearer essu_user',
        [ES_CLIENT_AUTHENTICATION_HEADER]: 'gateway-secret',
      },
      inMemoryConnectors: [memoryConnector(true)],
    });

    expect(res.notFound).toHaveBeenCalled();
    expect(handleEvents).not.toHaveBeenCalled();
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expect(getKibanaRequestAccess).not.toHaveBeenCalled();
    expectOutcome('debug', 'auth_fail');
  });

  it('returns 404 when Elasticsearch rejects the ApiKey', async () => {
    (connectorTypeIsDual as jest.Mock).mockReturnValue(true);
    const apiKey = Buffer.from('es-id:es-secret').toString('base64');
    const unauthorized = new errors.ResponseError({
      body: {},
      statusCode: 401,
      headers: {},
      warnings: [],
      meta: {} as DiagnosticResult['meta'],
    } as TransportResult);
    elasticsearchClient
      .asScoped()
      .asCurrentUser.security.authenticate.mockRejectedValueOnce(unauthorized);
    const handleEvents = jest.fn();
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run({
      query: {},
      headers: { authorization: `ApiKey ${apiKey}` },
      inMemoryConnectors: [memoryConnector(true)],
    });
    expect(res.notFound).toHaveBeenCalled();
    expect(handleEvents).not.toHaveBeenCalled();
    expectOutcome('debug', 'auth_fail');
  });

  it('returns 404 when the ApiKey cannot access the request space', async () => {
    (connectorTypeIsDual as jest.Mock).mockReturnValue(true);
    const apiKey = Buffer.from('es-id:es-secret').toString('base64');
    getKibanaRequestAccess.mockResolvedValueOnce(false);
    const handleEvents = jest.fn();
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run({
      query: {},
      headers: { authorization: `ApiKey ${apiKey}` },
      inMemoryConnectors: [memoryConnector(true)],
    });
    expect(res.notFound).toHaveBeenCalled();
    expect(handleEvents).not.toHaveBeenCalled();
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expectOutcome('debug', 'auth_fail');
  });

  it('returns 500 when Elasticsearch fails for a reason other than 401', async () => {
    (connectorTypeIsDual as jest.Mock).mockReturnValue(true);
    const apiKey = Buffer.from('es-id:es-secret').toString('base64');
    const unavailable = new errors.ResponseError({
      body: {},
      statusCode: 503,
      headers: {},
      warnings: [],
      meta: {} as DiagnosticResult['meta'],
    } as TransportResult);
    elasticsearchClient
      .asScoped()
      .asCurrentUser.security.authenticate.mockRejectedValueOnce(unavailable);
    const handleEvents = jest.fn();
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run({
      query: {},
      headers: { authorization: `ApiKey ${apiKey}` },
      inMemoryConnectors: [memoryConnector(true)],
    });
    expect(res.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500 }));
    expect(handleEvents).not.toHaveBeenCalled();
    expectOutcome('error', 'handle_fail');
  });

  it('returns 404 when events are enabled and the ApiKey is not a Kibana API key', async () => {
    (connectorTypeIsDual as jest.Mock).mockReturnValue(true);
    const handleEvents = jest.fn();
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run({
      query: {},
      headers: { authorization: 'ApiKey install-key' },
      inMemoryConnectors: [memoryConnector(true)],
    });
    expect(res.notFound).toHaveBeenCalled();
    expect(handleEvents).not.toHaveBeenCalled();
    expectOutcome('debug', 'auth_fail');
  });

  it('returns 404 when events are enabled and the caller has no ApiKey', async () => {
    (connectorTypeIsDual as jest.Mock).mockReturnValue(true);
    const handleEvents = jest.fn();
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run({
      query: {},
      headers: { authorization: `Bearer ${token}` },
      inMemoryConnectors: [memoryConnector(true)],
    });
    expect(res.notFound).toHaveBeenCalled();
    expect(handleEvents).not.toHaveBeenCalled();
    expect(getDecryptedConnectorAttributes).not.toHaveBeenCalled();
    expectOutcome('debug', 'auth_fail');
  });

  it('returns 404 when the kibana-auth connector is not registered', async () => {
    const handleEvents = jest.fn();
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );
    unsecuredSavedObjectsClient.get.mockRejectedValue(new Error('not found'));
    const { response: res } = await run({
      query: {},
      headers: { authorization: 'ApiKey install-key' },
      inMemoryConnectors: [],
    });
    expect(res.notFound).toHaveBeenCalled();
    expect(handleEvents).not.toHaveBeenCalled();
    expectOutcome('debug', 'load_miss');
  });

  it('returns 404 when the connector type is disabled in config', async () => {
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(jest.fn()) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run({ isActionTypeEnabled: () => false });
    expect(res.notFound).toHaveBeenCalled();
    expect(getUnsecuredSavedObjectsClient).not.toHaveBeenCalled();
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expect(logger.debug).toHaveBeenCalledWith(
      expect.stringContaining('outcome=no_spec'),
      expect.objectContaining({
        inboundEvents: expect.objectContaining({
          outcome: 'no_spec',
          detail: 'type_disabled',
        }),
      })
    );
  });

  it('returns 404 when loadInboundConnector returns undefined (type mismatch / miss)', async () => {
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(jest.fn()) as ReturnType<typeof getConnectorSpec>
    );
    unsecuredSavedObjectsClient.get.mockImplementation(async (type, id) => {
      if (type === CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE) {
        return mockCredentialGet() as never;
      }
      return {
        ...mockConnectorGet(),
        attributes: {
          ...mockConnectorGet().attributes,
          actionTypeId: '.otherConnector',
        },
      } as never;
    });
    const { response: res } = await run();
    expect(res.notFound).toHaveBeenCalled();
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expectOutcome('debug', 'load_miss');
  });

  it('returns 404 when normalized connectorTypeId exceeds max length', async () => {
    const undotted = 'a'.repeat(MAX_CONNECTOR_TYPE_ID_LENGTH);
    const { response: res } = await run({ connectorTypeId: undotted });
    expect(res.notFound).toHaveBeenCalled();
    expect(getConnectorSpecMock).not.toHaveBeenCalled();
    expectOutcome('debug', 'no_spec');
  });

  it('returns 404 when the ingest credential is missing', async () => {
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(jest.fn()) as ReturnType<typeof getConnectorSpec>
    );
    unsecuredSavedObjectsClient.get.mockImplementation(async (type, id) => {
      if (type === CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE) {
        throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
      }
      return mockConnectorGet() as never;
    });
    const { response: res } = await run();
    expect(res.notFound).toHaveBeenCalled();
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expectOutcome('debug', 'auth_fail');
  });

  it('returns 404 when the token is missing', async () => {
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(jest.fn()) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run({ query: {} });
    expect(res.notFound).toHaveBeenCalled();
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expect(unsecuredSavedObjectsClient.get).not.toHaveBeenCalledWith(
      CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE,
      expect.anything()
    );
    expectOutcome('debug', 'auth_fail');
  });

  it.each(['wrong', 'opaque-preview-token'])(
    'returns 404 without loading a credential for unparseable token %j',
    async (badToken) => {
      getConnectorSpecMock.mockReturnValue(
        createFakeSpec(jest.fn()) as ReturnType<typeof getConnectorSpec>
      );
      const { response: res } = await run({ query: { token: badToken } });
      expect(res.notFound).toHaveBeenCalled();
      expect(emitConnectorEvents).not.toHaveBeenCalled();
      expect(unsecuredSavedObjectsClient.get).not.toHaveBeenCalledWith(
        CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE,
        expect.anything()
      );
      expectOutcome('debug', 'auth_fail');
    }
  );

  it('returns 404 for the previous token after rotate', async () => {
    const rotatedCredentialId = 'cred-2';
    const rotatedToken = composeIngestToken(rotatedCredentialId, 'rotated-secret');
    const rotatedHash = computeTokenHmac(rotatedToken, connectorId, spaceId);
    const eventId = buildEventId('.myConnector', 'received');
    const handleEvents = jest.fn().mockResolvedValue({
      type: 'emit',
      events: [{ eventId, correlationKey: 'corr-1', payload: { body: { hello: 'world' } } }],
    });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );
    unsecuredSavedObjectsClient.get.mockImplementation(async (type, id) => {
      if (type === CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE) {
        if (id === rotatedCredentialId) {
          return mockCredentialGet({
            id: rotatedCredentialId,
            ingestTokenHash: rotatedHash,
          }) as never;
        }
        throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
      }
      return mockConnectorGet() as never;
    });

    const { response: rejected } = await run({ query: { token } });
    expect(rejected.notFound).toHaveBeenCalled();
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expectOutcome('debug', 'auth_fail');

    const { response: accepted } = await run({ query: { token: rotatedToken } });
    expect(accepted.accepted).toHaveBeenCalledWith({ body: { ok: true } });
    expect(emitConnectorEvents).toHaveBeenCalled();
  });

  it('accepts Authorization Bearer when query token is absent', async () => {
    const eventId = buildEventId('.myConnector', 'received');
    const handleEvents = jest.fn().mockResolvedValue({
      type: 'emit',
      events: [{ eventId, correlationKey: 'corr-1', payload: { body: { hello: 'world' } } }],
    });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );

    const authenticate = elasticsearchClient.asScoped().asCurrentUser.security.authenticate;
    const { response: res } = await run({
      query: {},
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
    expect(authenticate).not.toHaveBeenCalled();
    expect(getKibanaRequestAccess).not.toHaveBeenCalled();
    expect(getDecryptedConnectorAttributes).toHaveBeenCalled();
    expect(emitConnectorEvents).toHaveBeenCalled();
  });

  it('passes only the headers the spec declares to the event handler', async () => {
    const handleEvents = jest.fn().mockResolvedValue({ type: 'emit', events: [] });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents, ['x-vendor-event', 'x-vendor-delivery'])
    );

    await run({
      headers: {
        authorization: `Bearer ${token}`,
        cookie: 'session=private',
        'x-vendor-signature': 'private-signature',
        'x-vendor-event': 'issues',
      },
    });

    expect(handleEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: { 'x-vendor-event': 'issues', 'x-vendor-delivery': undefined },
      })
    );
  });

  it('passes no headers when the spec declares none', async () => {
    const handleEvents = jest.fn().mockResolvedValue({ type: 'emit', events: [] });
    getConnectorSpecMock.mockReturnValue(createFakeSpec(handleEvents));

    await run({ headers: { authorization: `Bearer ${token}`, 'x-vendor-event': 'issues' } });

    expect(handleEvents).toHaveBeenCalledWith(expect.objectContaining({ headers: {} }));
  });

  it('returns 202 and emits on the happy path without secrets', async () => {
    const eventId = buildEventId('.myConnector', 'received');
    const handleEvents = jest.fn().mockResolvedValue({
      type: 'emit',
      events: [
        {
          eventId,
          correlationKey: 'corr-1',
          payload: { body: { hello: 'world' } },
        },
      ],
    });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );

    const { response: res } = await run();
    expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
    expect(handleEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        connectorId,
        connectorTypeId: '.myConnector',
        spaceId: 'default',
        rawBody: { hello: 'world' },
        config: { other: 'kept' },
      })
    );
    expect(handleEvents.mock.calls[0][0]).not.toHaveProperty('secrets');
    expect(emitConnectorEvents).toHaveBeenCalledWith({
      eventId,
      payload: { body: { hello: 'world' } },
      spaceId: 'default',
      connectorId,
      connectorTypeId: '.myConnector',
      correlationKey: 'corr-1',
      request: expect.objectContaining({
        headers: expect.objectContaining({
          authorization: `ApiKey ${storedApiKey}`,
        }),
      }),
    });
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain('es-secret');
    expectOutcome('info', 'accepted');
  });

  it('returns 202 for an empty events list', async () => {
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(jest.fn().mockResolvedValue({ type: 'emit', events: [] })) as ReturnType<
        typeof getConnectorSpec
      >
    );
    const { response: res } = await run();
    expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expect(getDecryptedConnectorAttributes).not.toHaveBeenCalled();
    expectOutcome('info', 'accepted');
  });

  describe('event bus', () => {
    const busDataCap = 256 * 1024;

    const installPublisher = (...eventIds: string[]) => {
      const pubsub = coreMock.createStart().pubsub;
      setConnectorEventPublisher({
        pubsub,
        logger,
        topics: new Map(
          eventIds.map((eventId) => [
            eventId,
            defineTopic<Topic<ConnectorEventHubFields, string>>(eventId),
          ])
        ),
      });
      return pubsub;
    };

    const specEmitting = (
      events: Array<{ eventId: string; correlationKey: string; payload: Record<string, unknown> }>
    ) => {
      const handleEvents = jest.fn().mockResolvedValue({ type: 'emit', events });
      const definitions = Object.fromEntries(
        events.map((event) => [
          event.eventId,
          {
            eventId: event.eventId,
            title: 'Received',
            description: 'test',
            eventSchema: z.object({ body: z.unknown() }),
          },
        ])
      );
      getConnectorSpecMock.mockReturnValue({
        ...createFakeSpec(handleEvents),
        events: { definitions, handleEvents },
      } as ReturnType<typeof getConnectorSpec>);
    };

    const publishedNames = (pubsub: ReturnType<typeof installPublisher>) =>
      pubsub.publish.mock.calls.map(([topic]) => topic.name);

    it('publishes slack2.message and still emits', async () => {
      const pubsub = installPublisher('slack2.message');
      specEmitting([
        {
          eventId: 'slack2.message',
          correlationKey: 'corr-1',
          payload: { body: { hello: 'world' } },
        },
      ]);

      const { response: res } = await run();

      expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
      expect(pubsub.publish).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'slack2.message' }),
        expect.objectContaining({
          id: JSON.stringify(['default', connectorId, 'slack2.message', 'corr-1']),
          data: expect.objectContaining({
            body: { hello: 'world' },
            connectorId,
            connectorTypeId: '.myConnector',
            spaceId: 'default',
            correlationKey: 'corr-1',
          }),
        })
      );
      expect(emitConnectorEvents).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: 'slack2.message' })
      );
    });

    it('publishes github.issues and does not publish slack2.message', async () => {
      const pubsub = installPublisher('slack2.message', 'github.issues');
      specEmitting([
        {
          eventId: 'github.issues',
          correlationKey: 'corr-1',
          payload: { body: { hello: 'world' } },
        },
      ]);

      await run();

      expect(publishedNames(pubsub)).toEqual(['github.issues']);
      expect(emitConnectorEvents).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: 'github.issues' })
      );
    });

    it('does not publish slack2.hitl_action and still emits', async () => {
      const pubsub = installPublisher('slack2.message');
      specEmitting([
        {
          eventId: 'slack2.hitl_action',
          correlationKey: 'corr-1',
          payload: { body: { hello: 'world' } },
        },
      ]);

      const { response: res } = await run();

      expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
      expect(pubsub.publish).not.toHaveBeenCalled();
      expect(emitConnectorEvents).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: 'slack2.hitl_action' })
      );
      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.debug).toHaveBeenCalledWith(
        'Connector event is not a bus topic (eventId=slack2.hitl_action)'
      );
      expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('emit_partial');
    });

    it('publishes when the last-saver identity is missing and does not emit', async () => {
      const pubsub = installPublisher('slack2.message');
      getDecryptedConnectorAttributes.mockResolvedValueOnce({
        actionTypeId: '.myConnector',
        name: 'Test',
        isMissingSecrets: false,
        config: {},
        secrets: {},
      });
      specEmitting([
        {
          eventId: 'slack2.message',
          correlationKey: 'corr-1',
          payload: { body: { hello: 'world' } },
        },
      ]);

      const { response: res } = await run();

      expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
      expect(publishedNames(pubsub)).toEqual(['slack2.message']);
      expect(emitConnectorEvents).not.toHaveBeenCalled();
      expectOutcome('warn', 'identity_missing');
    });

    it('returns 202 and still emits when publish throws', async () => {
      const pubsub = installPublisher('slack2.message');
      pubsub.publish.mockRejectedValue(new Error('bus stopped'));
      specEmitting([
        {
          eventId: 'slack2.message',
          correlationKey: 'corr-1',
          payload: { body: { hello: 'world' } },
        },
      ]);

      const { response: res } = await run();

      expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
      expect(emitConnectorEvents).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: 'slack2.message' })
      );
      expectOutcome('info', 'accepted');
      expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('emit_partial');
      expect(logger.warn).toHaveBeenCalledWith(
        'Failed to publish connector event (eventId=slack2.message): bus stopped'
      );
    });

    it('returns 202 and still emits when the bus rejects an oversized payload', async () => {
      const pubsub = installPublisher('slack2.message');
      pubsub.publish.mockImplementation(async (_topic, event) => {
        const bytes = Buffer.byteLength(JSON.stringify(event.data), 'utf8');
        if (bytes > busDataCap) {
          throw new Error(
            `Pubsub event data is ${bytes} bytes, which exceeds the ${busDataCap} byte limit.`
          );
        }
        return { id: event.id, acceptedAt: '2026-01-01T00:00:00.000Z' };
      });
      specEmitting([
        {
          eventId: 'slack2.message',
          correlationKey: 'corr-1',
          payload: { body: 'x'.repeat(busDataCap) },
        },
      ]);

      const { response: res } = await run();

      expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
      expect(pubsub.publish).toHaveBeenCalled();
      expect(emitConnectorEvents).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: 'slack2.message' })
      );
      expectOutcome('info', 'accepted');
      expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('emit_partial');
    });

    it('publishes nothing when a later event in the batch fails validation', async () => {
      const pubsub = installPublisher('slack2.message');
      const handleEvents = jest.fn().mockResolvedValue({
        type: 'emit',
        events: [
          {
            eventId: 'slack2.message',
            correlationKey: 'corr-1',
            payload: { body: { hello: 'world' } },
          },
          {
            eventId: 'slack2.not_a_topic',
            correlationKey: 'corr-2',
            payload: { body: {} },
          },
        ],
      });
      getConnectorSpecMock.mockReturnValue({
        ...createFakeSpec(handleEvents),
        events: {
          definitions: {
            message: {
              eventId: 'slack2.message',
              title: 'Received',
              description: 'test',
              eventSchema: z.object({ body: z.unknown() }),
            },
          },
          handleEvents,
        },
      } as ReturnType<typeof getConnectorSpec>);

      const { response: res } = await run();

      expect(res.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500 }));
      expect(pubsub.publish).not.toHaveBeenCalled();
      expect(emitConnectorEvents).not.toHaveBeenCalled();
      expectOutcome('error', 'validate_fail');
    });

    const useCatalogSpec = (
      spec: NonNullable<ReturnType<typeof getConnectorSpec>>,
      handleEvents: jest.Mock
    ) => {
      getConnectorSpecMock.mockReturnValue({
        ...spec,
        events: {
          ...spec.events,
          handleEvents,
        },
      } as ReturnType<typeof getConnectorSpec>);
    };

    const slackMessage = {
      eventId: 'slack2.message',
      correlationKey: 'corr-1',
      payload: { channel: 'C123', messageId: '1700000000.000100' },
    };

    it('publishes and emits a named event and any event for a dual spec', async () => {
      const pubsub = installPublisher('slack2.message', 'slack2.any');
      useCatalogSpec(
        connectorsSpecs.Slack,
        jest.fn().mockResolvedValue({ type: 'emit', events: [slackMessage] })
      );

      const { response: res } = await run();

      expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
      expect(publishedNames(pubsub)).toEqual(['slack2.message', 'slack2.any']);
      expect(pubsub.publish).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ name: 'slack2.any' }),
        expect.objectContaining({
          data: expect.objectContaining({
            body: { hello: 'world' },
            correlationKey: 'corr-1',
          }),
        })
      );
      expect(emitConnectorEvents).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ eventId: 'slack2.message' })
      );
      expect(emitConnectorEvents).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          eventId: 'slack2.any',
          payload: { body: { hello: 'world' } },
        })
      );
    });

    it('publishes and emits only any event when a dual spec emits nothing', async () => {
      const pubsub = installPublisher('slack2.any');
      useCatalogSpec(
        connectorsSpecs.Slack,
        jest.fn().mockResolvedValue({ type: 'emit', events: [] })
      );

      const { response: res } = await run();

      expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
      expect(publishedNames(pubsub)).toEqual(['slack2.any']);
      expect(emitConnectorEvents).toHaveBeenCalledTimes(1);
      expect(emitConnectorEvents).toHaveBeenCalledWith(
        expect.objectContaining({
          eventId: 'slack2.any',
          payload: { body: { hello: 'world' } },
        })
      );
    });

    it('publishes nothing when a dual spec returns an http ack', async () => {
      const pubsub = installPublisher('slack2.any');
      useCatalogSpec(
        connectorsSpecs.Slack,
        jest.fn().mockResolvedValue({
          type: 'http',
          httpResponse: { status: 200 },
        })
      );

      const { response: res } = await run();

      expect(res.custom).toHaveBeenCalledWith({ statusCode: 200 });
      expect(pubsub.publish).not.toHaveBeenCalled();
      expect(emitConnectorEvents).not.toHaveBeenCalled();
    });

    it('emits a HITL event and does not publish any event', async () => {
      const pubsub = installPublisher('slack2.any', 'slack2.hitl_action');
      useCatalogSpec(
        connectorsSpecs.Slack,
        jest.fn().mockResolvedValue({
          type: 'emit',
          events: [
            {
              eventId: 'slack2.hitl_action',
              correlationKey: 'corr-1',
              payload: {
                executionId: 'exec-1',
                stepId: 'step-1',
                token: 'resume-token',
                spaceId: 'default',
                kind: 'approval',
                approved: true,
              },
            },
          ],
        })
      );

      const { response: res } = await run();

      expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
      expect(publishedNames(pubsub)).not.toContain('slack2.any');
      expect(emitConnectorEvents).toHaveBeenCalledTimes(1);
      expect(emitConnectorEvents).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: 'slack2.hitl_action' })
      );
    });

    it('publishes only the emitted event for an inbound-only spec', async () => {
      const eventId = buildEventId('.myConnector', 'received');
      const pubsub = installPublisher(eventId, buildEventId('.myConnector', 'any'));
      specEmitting([
        {
          eventId,
          correlationKey: 'corr-1',
          payload: { body: { hello: 'world' } },
        },
      ]);

      await run();

      expect(publishedNames(pubsub)).toEqual([eventId]);
      expect(emitConnectorEvents).toHaveBeenCalledTimes(1);
      expect(emitConnectorEvents).toHaveBeenCalledWith(expect.objectContaining({ eventId }));
    });

    it('publishes nothing when the spoke list exceeds maxEmitted', async () => {
      const pubsub = installPublisher('slack2.message', 'slack2.any');
      useCatalogSpec(
        connectorsSpecs.Slack,
        jest.fn().mockResolvedValue({
          type: 'emit',
          events: [slackMessage, { ...slackMessage, correlationKey: 'corr-2' }],
        })
      );

      const { response: res } = await run({ maxEmitted: 1 });

      expect(res.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500 }));
      expect(pubsub.publish).not.toHaveBeenCalled();
      expect(emitConnectorEvents).not.toHaveBeenCalled();
      expectOutcome('error', 'handle_fail');
    });

    it('publishes any event and does not emit when the last-saver identity is missing', async () => {
      const pubsub = installPublisher('slack2.message', 'slack2.any');
      getDecryptedConnectorAttributes.mockResolvedValueOnce({
        actionTypeId: '.slack2',
        name: 'Test',
        isMissingSecrets: false,
        config: {},
        secrets: {},
      });
      useCatalogSpec(
        connectorsSpecs.Slack,
        jest.fn().mockResolvedValue({ type: 'emit', events: [slackMessage] })
      );

      const { response: res } = await run();

      expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
      expect(publishedNames(pubsub)).toEqual(['slack2.message', 'slack2.any']);
      expect(emitConnectorEvents).not.toHaveBeenCalled();
      expectOutcome('warn', 'identity_missing');
    });

    it('returns 202 and still emits when publishing any event throws', async () => {
      const pubsub = installPublisher('slack2.message', 'slack2.any');
      pubsub.publish.mockRejectedValue(new Error('bus stopped'));
      useCatalogSpec(
        connectorsSpecs.Slack,
        jest.fn().mockResolvedValue({ type: 'emit', events: [slackMessage] })
      );

      const { response: res } = await run();

      expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
      expect(emitConnectorEvents).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: 'slack2.message' })
      );
      expect(emitConnectorEvents).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: 'slack2.any' })
      );
      expectOutcome('info', 'accepted');
      expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('emit_partial');
    });

    it('publishes any event when a named event fails schema validation', async () => {
      const pubsub = installPublisher('slack2.message', 'slack2.any');
      useCatalogSpec(
        connectorsSpecs.Slack,
        jest.fn().mockResolvedValue({
          type: 'emit',
          events: [
            {
              eventId: 'slack2.message',
              correlationKey: 'corr-1',
              payload: { body: { hello: 'world' } },
            },
          ],
        })
      );

      const { response: res } = await run();

      expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
      expect(publishedNames(pubsub)).toEqual(['slack2.any']);
      expect(emitConnectorEvents).toHaveBeenCalledTimes(1);
      expect(emitConnectorEvents).toHaveBeenCalledWith(
        expect.objectContaining({
          eventId: 'slack2.any',
          payload: { body: { hello: 'world' } },
        })
      );
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('slack2.message'));
    });

    it('publishes any event when a dual spec emits an unknown event id', async () => {
      const pubsub = installPublisher('slack2.any');
      useCatalogSpec(
        connectorsSpecs.Slack,
        jest.fn().mockResolvedValue({
          type: 'emit',
          events: [
            {
              eventId: 'slack2.not_a_topic',
              correlationKey: 'corr-1',
              payload: { body: {} },
            },
          ],
        })
      );

      const { response: res } = await run();

      expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
      expect(publishedNames(pubsub)).toEqual(['slack2.any']);
      expect(emitConnectorEvents).toHaveBeenCalledTimes(1);
      expect(emitConnectorEvents).toHaveBeenCalledWith(
        expect.objectContaining({
          eventId: 'slack2.any',
          payload: { body: { hello: 'world' } },
        })
      );
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('slack2.not_a_topic'));
    });

    it('publishes nothing when no events are emitted', async () => {
      const pubsub = installPublisher('slack2.message');
      getConnectorSpecMock.mockReturnValue(
        createFakeSpec(jest.fn().mockResolvedValue({ type: 'emit', events: [] })) as ReturnType<
          typeof getConnectorSpec
        >
      );

      await run();

      expect(pubsub.publish).not.toHaveBeenCalled();
      expect(emitConnectorEvents).not.toHaveBeenCalled();
    });
  });

  it('returns 202 with emit_partial when emitConnectorEvents returns ok:false', async () => {
    const eventId = buildEventId('.myConnector', 'received');
    emitConnectorEvents.mockResolvedValueOnce({
      ok: false,
      reason: 'emit_threw',
      message: 'bridge down',
    });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'emit',
          events: [{ eventId, correlationKey: 'corr-1', payload: { body: {} } }],
        })
      ) as ReturnType<typeof getConnectorSpec>
    );

    const { response: res } = await run();
    expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
    expectOutcome('warn', 'emit_partial');
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('bridge down'),
      expect.anything()
    );
  });

  it('returns 202 with emit_partial when emitConnectorEvents throws', async () => {
    const eventId = buildEventId('.myConnector', 'received');
    emitConnectorEvents.mockRejectedValueOnce(new Error('adapter threw'));
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'emit',
          events: [{ eventId, correlationKey: 'corr-1', payload: { body: {} } }],
        })
      ) as ReturnType<typeof getConnectorSpec>
    );

    const { response: res } = await run();
    expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
    expectOutcome('warn', 'emit_partial');
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('adapter threw'),
      expect.anything()
    );
    expect(res.customError).not.toHaveBeenCalled();
  });

  it('continues emitting after a partial failure (1 of N)', async () => {
    const eventId = buildEventId('.myConnector', 'received');
    emitConnectorEvents
      .mockResolvedValueOnce({ ok: false, reason: 'emit_threw', message: 'first failed' })
      .mockResolvedValueOnce({ ok: true });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'emit',
          events: [
            { eventId, correlationKey: 'corr-1', payload: { body: {} } },
            { eventId, correlationKey: 'corr-2', payload: { body: {} } },
          ],
        })
      ) as ReturnType<typeof getConnectorSpec>
    );

    const { response: res } = await run();
    expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
    expect(emitConnectorEvents).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('emit_failures=1_of=2'),
      expect.anything()
    );
  });

  it('returns 202 with emit_partial when production dispatch has no emitter', async () => {
    const eventId = buildEventId('.myConnector', 'received');
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'emit',
          events: [{ eventId, correlationKey: 'corr-1', payload: { body: {} } }],
        })
      ) as ReturnType<typeof getConnectorSpec>
    );

    const { response: res } = await run({
      emit: (params) => dispatchConnectorEvents({ emitter: undefined, params }),
    });
    expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
    expectOutcome('warn', 'emit_partial');
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('No connector event emitter registered'),
      expect.anything()
    );
  });

  it('returns 202 with emit_partial when production dispatch emitter throws', async () => {
    const eventId = buildEventId('.myConnector', 'received');
    const emitter: ConnectorEventEmitter = {
      emit: jest.fn().mockRejectedValue(new Error('bridge down')),
    };
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'emit',
          events: [{ eventId, correlationKey: 'corr-1', payload: { body: {} } }],
        })
      ) as ReturnType<typeof getConnectorSpec>
    );

    const { response: res } = await run({
      emit: (params) => dispatchConnectorEvents({ emitter, params }),
    });
    expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
    expectOutcome('warn', 'emit_partial');
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('bridge down'),
      expect.anything()
    );
  });

  it('returns 500 when handleEvents throws', async () => {
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(jest.fn().mockRejectedValue(new Error('spoke failed'))) as ReturnType<
        typeof getConnectorSpec
      >
    );
    const { response: res } = await run();
    expect(res.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500 }));
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expectOutcome('error', 'handle_fail');
  });

  it('returns spoke HTTP without emitters when handleEvents type is http', async () => {
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'http',
          httpResponse: {
            status: 200,
            body: { challenge: 'abc' },
            headers: { 'content-type': 'application/json' },
          },
        })
      ) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run();
    expect(res.custom).toHaveBeenCalledWith({
      statusCode: 200,
      body: { challenge: 'abc' },
      headers: { 'content-type': 'application/json' },
    });
    expect(res.accepted).not.toHaveBeenCalled();
    expect(res.customError).not.toHaveBeenCalled();
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expect(getDecryptedConnectorAttributes).not.toHaveBeenCalled();
    expectOutcome('info', 'http_ack');
  });

  it('forwards a body on a connector HTTP 202 ack', async () => {
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'http',
          httpResponse: { status: 202, body: { ok: true } },
        })
      ) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run();
    expect(res.custom).toHaveBeenCalledWith({
      statusCode: 202,
      body: { ok: true },
    });
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expectOutcome('info', 'http_ack');
  });

  it('returns 500 when handleEvents http includes Location', async () => {
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'http',
          httpResponse: {
            status: 200,
            body: { challenge: 'abc' },
            headers: { Location: 'https://evil.example' },
          },
        })
      ) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run();
    expect(res.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500 }));
    expect(res.custom).not.toHaveBeenCalled();
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expectOutcome('error', 'handle_fail');
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('invalid_http_ack'),
      expect.anything()
    );
  });

  it('returns 500 when handleEvents http body is not JSON-serializable', async () => {
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'http',
          httpResponse: {
            status: 200,
            body: () => 'nope',
          },
        })
      ) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run();
    expect(res.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500 }));
    expect(res.custom).not.toHaveBeenCalled();
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expectOutcome('error', 'handle_fail');
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('invalid_handleEvents_result'),
      expect.anything()
    );
  });

  it('returns 500 when handleEvents http status is out of range', async () => {
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'http',
          httpResponse: { status: 99 },
        })
      ) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run();
    expect(res.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500 }));
    expect(res.custom).not.toHaveBeenCalled();
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expectOutcome('error', 'handle_fail');
  });

  it('returns 500 when handleEvents returns an unknown type', async () => {
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'http',
          status: 200,
          body: {},
        })
      ) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run();
    expect(res.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500 }));
    expectOutcome('error', 'handle_fail');
    expect(emitConnectorEvents).not.toHaveBeenCalled();
  });

  it('returns 500 when emitted event count exceeds the max', async () => {
    const eventId = buildEventId('.myConnector', 'received');
    const events = Array.from({ length: INBOUND_EVENTS_MAX_EMITTED_DEFAULT + 1 }, (_, i) => ({
      eventId,
      correlationKey: `corr-${i}`,
      payload: { body: {} },
    }));
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(jest.fn().mockResolvedValue({ type: 'emit', events })) as ReturnType<
        typeof getConnectorSpec
      >
    );
    const { response: res } = await run();
    expect(res.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500 }));
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expectOutcome('error', 'handle_fail');
  });

  it('respects a configured maxEmitted', async () => {
    const eventId = buildEventId('.myConnector', 'received');
    const events = Array.from({ length: 3 }, (_, i) => ({
      eventId,
      correlationKey: `corr-${i}`,
      payload: { body: {} },
    }));
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(jest.fn().mockResolvedValue({ type: 'emit', events })) as ReturnType<
        typeof getConnectorSpec
      >
    );
    const { response: res } = await run({ maxEmitted: 2 });
    expect(res.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500 }));
    expect(emitConnectorEvents).not.toHaveBeenCalled();
  });

  it('emits when the event count is within a raised maxEmitted', async () => {
    const eventId = buildEventId('.myConnector', 'received');
    const events = Array.from({ length: INBOUND_EVENTS_MAX_EMITTED_DEFAULT + 1 }, (_, i) => ({
      eventId,
      correlationKey: `corr-${i}`,
      payload: { body: {} },
    }));
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(jest.fn().mockResolvedValue({ type: 'emit', events })) as ReturnType<
        typeof getConnectorSpec
      >
    );
    const { response: res } = await run({ maxEmitted: INBOUND_EVENTS_MAX_EMITTED_DEFAULT + 1 });
    expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
    expect(emitConnectorEvents).toHaveBeenCalled();
  });

  it('returns 500 when the emit payload exceeds a tighter maxBodyBytes', async () => {
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'emit',
          events: [
            {
              eventId: buildEventId('.myConnector', 'received'),
              correlationKey: 'c1',
              payload: { body: 'x'.repeat(200) },
            },
          ],
        })
      ) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run({ maxBodyBytes: 50 });
    expect(res.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500 }));
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expectOutcome('error', 'handle_fail');
  });

  it('returns 500 when emitted events fail validation', async () => {
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'emit',
          events: [
            {
              eventId: 'unknown.event',
              correlationKey: 'corr-1',
              payload: { body: {} },
            },
          ],
        })
      ) as ReturnType<typeof getConnectorSpec>
    );
    const { response: res } = await run();
    expect(res.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500 }));
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expectOutcome('error', 'validate_fail');
  });

  it('returns 202 and does not emit when the connector has no last-saver apiKey', async () => {
    const eventId = buildEventId('.myConnector', 'received');
    getDecryptedConnectorAttributes.mockResolvedValueOnce({
      actionTypeId: '.myConnector',
      name: 'Test',
      isMissingSecrets: false,
      config: {},
      secrets: {},
    });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'emit',
          events: [{ eventId, correlationKey: 'corr-1', payload: { body: {} } }],
        })
      ) as ReturnType<typeof getConnectorSpec>
    );

    const { response: res } = await run();
    expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expectOutcome('warn', 'identity_missing');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('missing_api_key'),
      expect.anything()
    );
  });

  it('returns 202 and does not emit when identity decrypt fails', async () => {
    const eventId = buildEventId('.myConnector', 'received');
    getDecryptedConnectorAttributes.mockRejectedValueOnce(new Error('cannot decrypt'));
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'emit',
          events: [{ eventId, correlationKey: 'corr-1', payload: { body: {} } }],
        })
      ) as ReturnType<typeof getConnectorSpec>
    );

    const { response: res } = await run();
    expect(res.accepted).toHaveBeenCalledWith({ body: { ok: true } });
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expectOutcome('warn', 'identity_missing');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('decrypt_failed'),
      expect.anything()
    );
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('es-secret');
  });

  it('returns the emit HTTP ack and still schedules events', async () => {
    const eventId = buildEventId('.myConnector', 'received');
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'emit',
          events: [{ eventId, correlationKey: 'corr-1', payload: { body: {} } }],
          httpResponse: { status: 200 },
        })
      ) as ReturnType<typeof getConnectorSpec>
    );

    const { response: res } = await run();
    expect(res.custom).toHaveBeenCalledWith({ statusCode: 200 });
    expect(res.accepted).not.toHaveBeenCalled();
    expect(emitConnectorEvents).toHaveBeenCalledTimes(1);
    expectOutcome('info', 'accepted');
  });

  it('returns the emit HTTP ack and does not schedule when the connector has no last-saver apiKey', async () => {
    const eventId = buildEventId('.myConnector', 'received');
    getDecryptedConnectorAttributes.mockResolvedValueOnce({
      actionTypeId: '.myConnector',
      name: 'Test',
      isMissingSecrets: false,
      config: {},
      secrets: {},
    });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'emit',
          events: [{ eventId, correlationKey: 'corr-1', payload: { body: {} } }],
          httpResponse: { status: 200 },
        })
      ) as ReturnType<typeof getConnectorSpec>
    );

    const { response: res } = await run();
    expect(res.custom).toHaveBeenCalledWith({ statusCode: 200 });
    expect(res.accepted).not.toHaveBeenCalled();
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expectOutcome('warn', 'identity_missing');
  });

  it('returns 500 and does not emit when an emit HTTP ack includes Location', async () => {
    const eventId = buildEventId('.myConnector', 'received');
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(
        jest.fn().mockResolvedValue({
          type: 'emit',
          events: [{ eventId, correlationKey: 'corr-1', payload: { body: {} } }],
          httpResponse: {
            status: 200,
            headers: { Location: 'https://evil.example' },
          },
        })
      ) as ReturnType<typeof getConnectorSpec>
    );

    const { response: res } = await run();
    expect(res.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500 }));
    expect(res.custom).not.toHaveBeenCalled();
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expectOutcome('error', 'handle_fail');
  });

  const windowLimiter = ({
    enabled = true,
    remoteAddressLimit = 10,
    connectorLimit = 300,
  }: {
    enabled?: boolean;
    remoteAddressLimit?: number;
    connectorLimit?: number;
  } = {}) =>
    new InboundEventRateLimiter({
      enabled,
      maxKeys: 100,
      remoteAddress: { limit: remoteAddressLimit, windowMs: 60_000 },
      connector: { limit: connectorLimit, windowMs: 60_000 },
    });

  const addressFailureKey = (address: string, id = connectorId) =>
    `${address}\0${spaceId}\0.myConnector\0${id}`;

  const emptyEmitSpec = () =>
    createFakeSpec(jest.fn().mockResolvedValue({ type: 'emit', events: [] })) as ReturnType<
      typeof getConnectorSpec
    >;

  it('returns 404 before the saved-object read when the address budget is already spent', async () => {
    const limiter = windowLimiter({ remoteAddressLimit: 1 });
    limiter.recordRemoteAddressFailure(addressFailureKey('203.0.113.9'));
    getConnectorSpecMock.mockReturnValue(emptyEmitSpec());

    const { response: res, result } = await run({
      rateLimiter: limiter,
      remoteAddress: '203.0.113.9',
    });

    expect(result).toEqual({ status: 'not_found' });
    expect(getUnsecuredSavedObjectsClient).not.toHaveBeenCalled();
    expect(res.notFound).toHaveBeenCalled();
    expect(res.customError).not.toHaveBeenCalled();
    expectOutcome('debug', 'rate_limited');
    expect(JSON.stringify(logger.debug.mock.calls)).not.toContain('203.0.113.9');
    expect(JSON.stringify(logger.debug.mock.calls)).not.toContain('ingest-token-value');
  });

  it('does not apply a spent address budget to another connector on the same socket', async () => {
    const limiter = windowLimiter({ remoteAddressLimit: 1 });
    limiter.recordRemoteAddressFailure(addressFailureKey('203.0.113.9'));
    getConnectorSpecMock.mockReturnValue(emptyEmitSpec());

    const { result } = await run({
      rateLimiter: limiter,
      remoteAddress: '203.0.113.9',
      connectorId: 'connector-2',
    });

    expect(result.status).not.toBe('rate_limited');
    expect(getUnsecuredSavedObjectsClient).toHaveBeenCalled();
  });

  it('does not apply a spent address budget to another socket on the same connector', async () => {
    const limiter = windowLimiter({ remoteAddressLimit: 1 });
    limiter.recordRemoteAddressFailure(addressFailureKey('203.0.113.9'));
    getConnectorSpecMock.mockReturnValue(emptyEmitSpec());

    const { result } = await run({
      rateLimiter: limiter,
      remoteAddress: '203.0.113.10',
    });

    expect(result.status).toBe('accepted');
  });

  it('counts a rejected token against the address budget and then skips the saved-object read', async () => {
    const limiter = windowLimiter({ remoteAddressLimit: 2, connectorLimit: 10 });
    getConnectorSpecMock.mockReturnValue(emptyEmitSpec());
    const rejected = {
      rateLimiter: limiter,
      remoteAddress: '203.0.113.10',
      query: { token: 'wrong' },
    };

    const first = await run(rejected);
    const second = await run(rejected);
    expect(first.result.status).toBe('not_found');
    expect(second.result.status).toBe('not_found');
    expect(getUnsecuredSavedObjectsClient).toHaveBeenCalledTimes(2);

    getUnsecuredSavedObjectsClient.mockClear();
    const third = await run(rejected);
    expect(third.result).toEqual({ status: 'not_found' });
    expect(third.response.notFound).toHaveBeenCalled();
    expect(third.response.customError).not.toHaveBeenCalled();
    expect(getUnsecuredSavedObjectsClient).not.toHaveBeenCalled();
  });

  it('does not spend the address budget when the connector type or the connector is missing', async () => {
    const limiter = windowLimiter({ remoteAddressLimit: 1, connectorLimit: 10 });
    getConnectorSpecMock.mockReturnValue(undefined);

    const missingType = await run({ rateLimiter: limiter, remoteAddress: '203.0.113.14' });
    expect(missingType.result.status).toBe('not_found');

    getConnectorSpecMock.mockReturnValue(emptyEmitSpec());
    unsecuredSavedObjectsClient.get.mockRejectedValueOnce(
      SavedObjectsErrorHelpers.createGenericNotFoundError('action', connectorId)
    );
    const missingConnector = await run({ rateLimiter: limiter, remoteAddress: '203.0.113.14' });
    expect(missingConnector.result.status).toBe('not_found');

    const accepted = await run({ rateLimiter: limiter, remoteAddress: '203.0.113.14' });
    expect(accepted.result.status).toBe('accepted');
  });

  it('does not spend the address budget on successful ingests', async () => {
    const limiter = windowLimiter({ remoteAddressLimit: 1, connectorLimit: 10 });
    getConnectorSpecMock.mockReturnValue(emptyEmitSpec());

    const first = await run({ rateLimiter: limiter, remoteAddress: '203.0.113.11' });
    const second = await run({ rateLimiter: limiter, remoteAddress: '203.0.113.11' });

    expect(first.result.status).toBe('accepted');
    expect(second.result.status).toBe('accepted');
  });

  it('denies the connector after auth without decrypting, emitting, or spending the address budget', async () => {
    const limiter = windowLimiter({ remoteAddressLimit: 1, connectorLimit: 1 });
    limiter.consume('connector', `default\0.myConnector\0${connectorId}`);
    const handleEvents = jest.fn().mockResolvedValue({ type: 'emit', events: [] });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );

    const denied = await run({ rateLimiter: limiter, remoteAddress: '203.0.113.12' });
    expect(denied.result).toEqual({
      status: 'rate_limited',
      budget: 'connector',
      retryAfterSeconds: expect.any(Number),
    });
    expect(getUnsecuredSavedObjectsClient).toHaveBeenCalled();
    expect(handleEvents).not.toHaveBeenCalled();
    expect(getDecryptedConnectorAttributes).not.toHaveBeenCalled();
    expect(emitConnectorEvents).not.toHaveBeenCalled();
    expectOutcome('info', 'rate_limited');
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain('203.0.113.12');

    getConnectorSpecMock.mockReturnValue(undefined);
    const followUp = await run({ rateLimiter: limiter, remoteAddress: '203.0.113.12' });
    expect(followUp.result.status).toBe('not_found');
  });

  it('does not consume the connector budget when the token is rejected', async () => {
    const limiter = windowLimiter({ remoteAddressLimit: 10, connectorLimit: 1 });
    getConnectorSpecMock.mockReturnValue(emptyEmitSpec());

    const rejected = await run({ rateLimiter: limiter, query: { token: 'wrong' } });
    expect(rejected.result.status).toBe('not_found');

    const accepted = await run({ rateLimiter: limiter });
    expect(accepted.result.status).toBe('accepted');
  });

  it('consumes the connector budget on the ApiKey path and denies the next request before emit', async () => {
    const limiter = windowLimiter({ connectorLimit: 1 });
    (connectorTypeIsDual as jest.Mock).mockReturnValue(true);
    const apiKey = Buffer.from('es-id:es-secret').toString('base64');
    const handleEvents = jest.fn().mockResolvedValue({ type: 'emit', events: [] });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );
    const input = {
      rateLimiter: limiter,
      query: {},
      headers: { authorization: `ApiKey ${apiKey}` },
      inMemoryConnectors: [memoryConnector(true)],
    };

    const first = await run(input);
    expect(first.result.status).toBe('accepted');
    expect(handleEvents).toHaveBeenCalledTimes(1);

    const second = await run(input);
    expect(second.result).toEqual({
      status: 'rate_limited',
      budget: 'connector',
      retryAfterSeconds: expect.any(Number),
    });
    expect(handleEvents).toHaveBeenCalledTimes(1);
    expect(emitConnectorEvents).not.toHaveBeenCalled();
  });

  it('counts an authenticated handshake against the connector budget', async () => {
    const limiter = windowLimiter({ connectorLimit: 1 });
    const handleEvents = jest.fn().mockResolvedValue({
      type: 'http',
      httpResponse: { status: 200, body: { challenge: 'abc' } },
    });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );

    const first = await run({ rateLimiter: limiter });
    expect(first.result.status).toBe('spoke_http');
    expect(handleEvents).toHaveBeenCalledTimes(1);

    const second = await run({ rateLimiter: limiter });
    expect(second.result).toEqual({
      status: 'rate_limited',
      budget: 'connector',
      retryAfterSeconds: expect.any(Number),
    });
    expect(handleEvents).toHaveBeenCalledTimes(1);
  });

  it('passes bounded query parameters after ingest auth and omits the ingest token', async () => {
    const handleEvents = jest.fn().mockResolvedValue({ type: 'emit', events: [] });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );

    await run({ query: { token, echo: 'opaque+/=', note: 'other' } });

    const ctx = handleEvents.mock.calls[0][0];
    expect(ctx.query).toEqual({ echo: 'opaque+/=', note: 'other' });
    expect(ctx).not.toHaveProperty('echo');
    expect(ctx).not.toHaveProperty('secrets');
    expect(ctx).not.toHaveProperty('token');
    expect(JSON.stringify(ctx)).not.toContain(token);
  });

  it('omits an over-cap query value', async () => {
    const handleEvents = jest.fn().mockResolvedValue({ type: 'emit', events: [] });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );

    await run({
      query: { token, echo: 'x'.repeat(MAX_HANDSHAKE_CHALLENGE_LENGTH + 1) },
    });

    expect(handleEvents.mock.calls[0][0]).not.toHaveProperty('query');
  });

  it('does not call the spoke when auth fails, even if an extra query parameter is present', async () => {
    const handleEvents = jest.fn().mockResolvedValue({ type: 'emit', events: [] });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(handleEvents) as ReturnType<typeof getConnectorSpec>
    );

    const { result } = await run({ query: { token: 'wrong', echo: 'opaque' } });

    expect(result.status).toBe('not_found');
    expect(handleEvents).not.toHaveBeenCalled();
  });

  it('returns a text/plain string ack and a JSON challenge object', async () => {
    const plainHandle = jest.fn().mockResolvedValue({
      type: 'http',
      httpResponse: {
        status: 200,
        body: 'ack',
        headers: { 'content-type': 'text/plain' },
      },
    });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(plainHandle) as ReturnType<typeof getConnectorSpec>
    );

    const plain = await run();
    expect(plain.response.custom).toHaveBeenCalledWith({
      statusCode: 200,
      body: 'ack',
      headers: { 'content-type': 'text/plain' },
    });
    expect(plain.response.accepted).not.toHaveBeenCalled();

    const challengeHandle = jest.fn().mockResolvedValue({
      type: 'http',
      httpResponse: { status: 200, body: { challenge: 'abc' } },
    });
    getConnectorSpecMock.mockReturnValue(
      createFakeSpec(challengeHandle) as ReturnType<typeof getConnectorSpec>
    );
    const challenge = await run();
    expect(challenge.response.custom).toHaveBeenCalledWith({
      statusCode: 200,
      body: { challenge: 'abc' },
    });
  });

  it('ignores a tight limit when rate limiting is disabled', async () => {
    const limiter = windowLimiter({
      enabled: false,
      remoteAddressLimit: 1,
      connectorLimit: 1,
    });
    getConnectorSpecMock.mockReturnValue(emptyEmitSpec());

    const first = await run({ rateLimiter: limiter });
    const second = await run({ rateLimiter: limiter });
    expect(first.result.status).toBe('accepted');
    expect(second.result.status).toBe('accepted');
  });

  it('shares one unknown address key when the socket address is missing', async () => {
    const limiter = windowLimiter({ remoteAddressLimit: 1, connectorLimit: 10 });
    limiter.recordRemoteAddressFailure(addressFailureKey('unknown'));
    getConnectorSpecMock.mockReturnValue(emptyEmitSpec());

    const { response: res, result } = await run({ rateLimiter: limiter, omitRemoteAddress: true });
    expect(result).toEqual({ status: 'not_found' });
    expect(res.notFound).toHaveBeenCalled();
    expect(res.customError).not.toHaveBeenCalled();
    expect(getUnsecuredSavedObjectsClient).not.toHaveBeenCalled();
  });

  it('does not spend the address budget on a 500', async () => {
    const limiter = windowLimiter({ remoteAddressLimit: 1, connectorLimit: 10 });
    (connectorTypeIsDual as jest.Mock).mockReturnValue(true);
    const apiKey = Buffer.from('es-id:es-secret').toString('base64');
    const unavailable = new errors.ResponseError({
      body: {},
      statusCode: 503,
      headers: {},
      warnings: [],
      meta: {} as DiagnosticResult['meta'],
    } as TransportResult);
    elasticsearchClient
      .asScoped()
      .asCurrentUser.security.authenticate.mockRejectedValueOnce(unavailable);
    getConnectorSpecMock.mockReturnValue(emptyEmitSpec());

    const failed = await run({
      rateLimiter: limiter,
      remoteAddress: '203.0.113.13',
      query: {},
      headers: { authorization: `ApiKey ${apiKey}` },
      inMemoryConnectors: [memoryConnector(true)],
    });
    expect(failed.result.status).toBe('error');

    getConnectorSpecMock.mockReturnValue(undefined);
    const followUp = await run({ rateLimiter: limiter, remoteAddress: '203.0.113.13' });
    expect(followUp.result.status).toBe('not_found');
  });
});

describe('truncateInboundIngressDetail', () => {
  it('truncates oversize detail', () => {
    const input = 'a'.repeat(INBOUND_INGRESS_OUTCOME_DETAIL_MAX_LENGTH + 10);
    const out = truncateInboundIngressDetail(input);
    expect(out.endsWith('…')).toBe(true);
    expect(out.length).toBe(INBOUND_INGRESS_OUTCOME_DETAIL_MAX_LENGTH + 1);
  });
});
