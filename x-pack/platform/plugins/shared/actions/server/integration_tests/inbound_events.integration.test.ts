/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { INBOUND_WEBHOOK_CONNECTOR_TYPE_ID } from '@kbn/connector-specs';
import { getConnectorEventTopicName, type ConnectorEventTopicName } from '@kbn/connector-topics';
import { defineTopic, type PubSubEvent, type Topic } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core-http-server-internal/mocks';
import type { TestElasticsearchUtils, TestKibanaUtils } from '@kbn/core-test-helpers-kbn-server';
import { getSupertest } from '@kbn/core-test-helpers-kbn-server';
import { SECURITY_EXTENSION_ID } from '@kbn/core-saved-objects-server';

import { buildInboundEventsPath } from '../../common/inbound_events';
import { INTERNAL_BASE_ACTION_API_PATH } from '../../common';
import { ACTION_SAVED_OBJECT_TYPE } from '../constants/saved_objects';
import { INBOUND_EVENTS_API_VERSION } from '../inbound/constants';
import { dispatchConnectorEvents } from '../inbound/dispatch_connector_events';
import { setupTestServers } from './lib';

jest.mock('../inbound/dispatch_connector_events', () => ({
  dispatchConnectorEvents: jest.fn().mockResolvedValue({ ok: true }),
}));

interface ConnectorHttpBody {
  id: string;
  connector_type_id: string;
  is_inbound_events_enabled?: boolean;
  is_outbound_actions_enabled?: boolean;
  config?: Record<string, unknown>;
  secrets?: { ingest_token?: string };
}

interface ScopedActionAttributes {
  apiKey?: string;
  uiamApiKey?: string;
  hasInboundEventIdentity?: boolean;
}

interface InboundWebhookBusData {
  body: unknown;
  connectorId: string;
  connectorTypeId: string;
  spaceId: string;
  correlationKey: string;
}

type InboundWebhookReceivedTopic = Topic<
  InboundWebhookBusData,
  ConnectorEventTopicName<'inboundWebhook.received'>
>;

const inboundWebhookReceivedTopic = defineTopic<InboundWebhookReceivedTopic>(
  getConnectorEventTopicName('inboundWebhook.received')
);

const waitForPublished = async (
  events: Array<PubSubEvent<InboundWebhookBusData>>,
  marker: string
): Promise<PubSubEvent<InboundWebhookBusData>> => {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const match = events.find((event) => {
      const { body } = event.data;
      return (
        typeof body === 'object' && body !== null && 'marker' in body && body.marker === marker
      );
    });
    if (match) {
      return match;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`No inboundWebhook.received event with marker ${marker}`);
};

describe('Inbound events HTTP API', () => {
  let esServer: TestElasticsearchUtils;
  let kibanaServer: TestKibanaUtils;
  const publishedWebhooks: Array<PubSubEvent<InboundWebhookBusData>> = [];

  beforeAll(async () => {
    const setupResult = await setupTestServers(
      {
        xpack: {
          actions: {
            inboundEvents: {
              enabled: true,
            },
          },
        },
      },
      {
        beforeStart: (coreSetup) => {
          coreSetup.pubsub.subscribe('actions-integration-test', inboundWebhookReceivedTopic, {
            consumer: 'inbound-webhook',
            handler: (event) => {
              publishedWebhooks.push(event);
            },
          });
        },
      }
    );
    esServer = setupResult.esServer;
    kibanaServer = setupResult.kibanaServer;
  });

  afterAll(async () => {
    if (kibanaServer) {
      await kibanaServer.stop();
    }
    if (esServer) {
      await esServer.stop();
    }
  });

  const postHub = (
    connectorId: string,
    token: string,
    body: Record<string, unknown> = { eventType: 'order.created', orderId: '1' },
    contentType: 'json' | 'form' = 'json'
  ) =>
    getSupertest(
      kibanaServer.root,
      'post',
      buildInboundEventsPath({
        connectorTypeId: INBOUND_WEBHOOK_CONNECTOR_TYPE_ID,
        connectorId,
      })
    )
      .set('elastic-api-version', INBOUND_EVENTS_API_VERSION)
      .set('kbn-xsrf', 'kibana')
      .set('Authorization', `Bearer ${token}`)
      .type(contentType)
      .send(body);

  const readScopedAction = async (id: string): Promise<ScopedActionAttributes> => {
    const client = kibanaServer.coreStart.savedObjects.getScopedClient(
      httpServerMock.createKibanaRequest(),
      {
        includedHiddenTypes: [ACTION_SAVED_OBJECT_TYPE],
        excludedExtensions: [SECURITY_EXTENSION_ID],
      }
    );
    const saved = await client.get<ScopedActionAttributes>(ACTION_SAVED_OBJECT_TYPE, id);
    return saved.attributes;
  };

  it('serves the versioned public route and returns 404 fail-closed for unknown connector', async () => {
    await getSupertest(
      kibanaServer.root,
      'post',
      '/api/actions/events/webhook/nonexistent-connector'
    )
      .set('elastic-api-version', INBOUND_EVENTS_API_VERSION)
      .set('kbn-xsrf', 'kibana')
      .send({ hello: 'world' })
      .expect(404);
  });

  it('creates an inbound webhook, accepts a hub POST, and rejects the old token after rotate', async () => {
    const createRes = await getSupertest(kibanaServer.root, 'post', '/api/actions/connector')
      .set('kbn-xsrf', 'kibana')
      .send({
        name: 'sales-ingress',
        connector_type_id: INBOUND_WEBHOOK_CONNECTOR_TYPE_ID,
        config: {},
        secrets: { authType: 'none' },
      })
      .expect((res: { status: number; body: unknown }) => {
        if (res.status !== 200) {
          throw new Error(`create connector failed ${res.status}: ${JSON.stringify(res.body)}`);
        }
      });

    const created: ConnectorHttpBody = createRes.body;
    expect(created.id).toEqual(expect.any(String));
    expect(created.connector_type_id).toBe(INBOUND_WEBHOOK_CONNECTOR_TYPE_ID);
    expect(created.secrets).toBeUndefined();

    const mintRes = await getSupertest(
      kibanaServer.root,
      'post',
      `${INTERNAL_BASE_ACTION_API_PATH}/connector/${created.id}/_rotate_event_token`
    )
      .set('kbn-xsrf', 'kibana')
      .set('x-elastic-internal-origin', 'kibana')
      .expect((res: { status: number; body: unknown }) => {
        if (res.status !== 200) {
          throw new Error(`mint ingress failed ${res.status}: ${JSON.stringify(res.body)}`);
        }
      });

    const ingestToken = (mintRes.body as { ingest_token?: string }).ingest_token;
    expect(ingestToken).toEqual(expect.any(String));

    await postHub(created.id, ingestToken!, {
      type: 'url_verification',
      challenge: 'abc',
    }).expect(200, { challenge: 'abc' });

    await postHub(created.id, ingestToken!).expect(202, { ok: true });
    await postHub(
      created.id,
      ingestToken!,
      { payload: JSON.stringify({ eventType: 'order.created' }) },
      'form'
    ).expect(202, { ok: true });

    await getSupertest(kibanaServer.root, 'put', `/api/actions/connector/${created.id}`)
      .set('kbn-xsrf', 'kibana')
      .send({
        name: 'sales-ingress-renamed',
        config: {},
        secrets: { authType: 'none' },
      })
      .expect(200);

    await postHub(created.id, ingestToken!).expect(202, { ok: true });

    const getRes = await getSupertest(
      kibanaServer.root,
      'get',
      `/api/actions/connector/${created.id}`
    )
      .set('kbn-xsrf', 'kibana')
      .expect(200);
    expect((getRes.body as ConnectorHttpBody).secrets?.ingest_token).toBeUndefined();

    const rotateRes = await getSupertest(
      kibanaServer.root,
      'post',
      `${INTERNAL_BASE_ACTION_API_PATH}/connector/${created.id}/_rotate_event_token`
    )
      .set('kbn-xsrf', 'kibana')
      .set('x-elastic-internal-origin', 'kibana')
      .expect((res: { status: number; body: unknown }) => {
        if (res.status !== 200) {
          throw new Error(`rotate ingress failed ${res.status}: ${JSON.stringify(res.body)}`);
        }
      });

    const rotated = rotateRes.body as { ingest_token?: string };
    const newToken = rotated.ingest_token;
    expect(newToken).toEqual(expect.any(String));
    expect(newToken).not.toBe(ingestToken);

    await postHub(created.id, ingestToken!).expect(404);
    await postHub(created.id, newToken!).expect(202, { ok: true });
  });

  it('publishes an accepted inbound webhook on inboundWebhook.received', async () => {
    const createRes = await getSupertest(kibanaServer.root, 'post', '/api/actions/connector')
      .set('kbn-xsrf', 'kibana')
      .send({
        name: 'event-bus-ingress',
        connector_type_id: INBOUND_WEBHOOK_CONNECTOR_TYPE_ID,
        config: {},
        secrets: { authType: 'none' },
      })
      .expect(200);
    const created: ConnectorHttpBody = createRes.body;

    const mintRes = await getSupertest(
      kibanaServer.root,
      'post',
      `${INTERNAL_BASE_ACTION_API_PATH}/connector/${created.id}/_rotate_event_token`
    )
      .set('kbn-xsrf', 'kibana')
      .set('x-elastic-internal-origin', 'kibana')
      .expect(200);
    const ingestToken = (mintRes.body as { ingest_token: string }).ingest_token;
    const marker = 'event-bus';

    await postHub(created.id, ingestToken, { marker }).expect(202, { ok: true });

    const published = await waitForPublished(publishedWebhooks, marker);
    expect(published.topic).toBe(getConnectorEventTopicName('inboundWebhook.received'));
    expect(published.data).toEqual({
      body: { marker },
      connectorId: created.id,
      connectorTypeId: INBOUND_WEBHOOK_CONNECTOR_TYPE_ID,
      spaceId: 'default',
      correlationKey: expect.any(String),
    });
    expect(published.id).toBe(
      JSON.stringify([published.data.spaceId, created.id, published.data.correlationKey])
    );
  });

  it('decodes a Slack slash command form post and returns an empty HTTP 200 ack', async () => {
    const dispatchConnectorEventsMock = jest.mocked(dispatchConnectorEvents);
    dispatchConnectorEventsMock.mockClear();

    const createRes = await getSupertest(kibanaServer.root, 'post', '/api/actions/connector')
      .set('kbn-xsrf', 'kibana')
      .send({
        name: 'slack-slash-command-ingress',
        connector_type_id: '.slack2',
        config: {},
        secrets: { authType: 'bearer', token: 'xoxb-test-token' },
        is_inbound_events_enabled: true,
      })
      .expect(200);
    const created: ConnectorHttpBody = createRes.body;

    const mintRes = await getSupertest(
      kibanaServer.root,
      'post',
      `${INTERNAL_BASE_ACTION_API_PATH}/connector/${created.id}/_rotate_event_token`
    )
      .set('kbn-xsrf', 'kibana')
      .set('x-elastic-internal-origin', 'kibana')
      .expect(200);
    const ingestToken = (mintRes.body as { ingest_token: string }).ingest_token;

    const response = await getSupertest(
      kibanaServer.root,
      'post',
      buildInboundEventsPath({ connectorTypeId: '.slack2', connectorId: created.id })
    )
      .set('elastic-api-version', INBOUND_EVENTS_API_VERSION)
      .set('kbn-xsrf', 'kibana')
      .set('Authorization', `Bearer ${ingestToken}`)
      .type('form')
      .send({
        team_id: 'T123',
        channel_id: 'C123',
        channel_name: 'general',
        user_id: 'U123',
        user_name: 'ada',
        command: '/investigate',
        text: 'host & cluster=one + café',
        api_app_id: 'A123',
        response_url: 'https://hooks.slack.com/commands/T123/1/secret',
        trigger_id: '13345224609.738474920.8088930838d88f008e0',
      })
      .expect(200);

    expect(response.text).toBe('');
    expect(dispatchConnectorEventsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          eventId: 'slack2.slash_command',
          connectorId: created.id,
          connectorTypeId: '.slack2',
          correlationKey: '13345224609.738474920.8088930838d88f008e0',
          payload: {
            workspace: 'T123',
            channel: 'C123',
            channelName: 'general',
            user: 'U123',
            userName: 'ada',
            command: '/investigate',
            text: 'host & cluster=one + café',
            responseUrl: 'https://hooks.slack.com/commands/T123/1/secret',
            apiAppId: 'A123',
          },
        }),
      })
    );
  });

  it('stores an unencrypted presence flag and strips encrypted identity on a scoped get', async () => {
    const createRes = await getSupertest(kibanaServer.root, 'post', '/api/actions/connector')
      .set('kbn-xsrf', 'kibana')
      .send({
        name: 'scoped-ingress',
        connector_type_id: INBOUND_WEBHOOK_CONNECTOR_TYPE_ID,
        config: {},
        secrets: { authType: 'none' },
      })
      .expect(200);

    const created: ConnectorHttpBody = createRes.body;
    const stored = await readScopedAction(created.id);
    expect(stored.apiKey).toBeUndefined();
    expect(stored.uiamApiKey).toBeUndefined();
    expect(stored.hasInboundEventIdentity).toBe(true);

    const getRes = await getSupertest(
      kibanaServer.root,
      'get',
      `/api/actions/connector/${created.id}`
    )
      .set('kbn-xsrf', 'kibana')
      .expect(200);
    const body = getRes.body as ConnectorHttpBody & Record<string, unknown>;
    expect(body.is_inbound_events_enabled).toBe(true);
    expect(body.apiKey).toBeUndefined();
    expect(body.uiamApiKey).toBeUndefined();
  });

  it('omits is_inbound_events_enabled for outbound connectors', async () => {
    const createRes = await getSupertest(kibanaServer.root, 'post', '/api/actions/connector')
      .set('kbn-xsrf', 'kibana')
      .send({
        name: 'server-log',
        connector_type_id: '.server-log',
        config: {},
        secrets: {},
      })
      .expect(200);

    const created: ConnectorHttpBody = createRes.body;
    expect(created.is_inbound_events_enabled).toBeUndefined();

    const getRes = await getSupertest(
      kibanaServer.root,
      'get',
      `/api/actions/connector/${created.id}`
    )
      .set('kbn-xsrf', 'kibana')
      .expect(200);
    expect((getRes.body as ConnectorHttpBody).is_inbound_events_enabled).toBeUndefined();
  });

  it('turns outbound actions off for a dual connector and keeps it off on update', async () => {
    const createRes = await getSupertest(kibanaServer.root, 'post', '/api/actions/connector')
      .set('kbn-xsrf', 'kibana')
      .send({
        name: 'slack-receive-only',
        connector_type_id: '.slack2',
        config: {},
        secrets: {},
        is_inbound_events_enabled: true,
        is_outbound_actions_enabled: false,
      })
      .expect(200);
    const created: ConnectorHttpBody = createRes.body;
    expect(created.is_inbound_events_enabled).toBe(true);
    expect(created.is_outbound_actions_enabled).toBe(false);
    expect(created.config).not.toHaveProperty('outboundEnabled');
    expect(created.config).toHaveProperty('selectedActions', []);

    const getRes = await getSupertest(
      kibanaServer.root,
      'get',
      `/api/actions/connector/${created.id}`
    )
      .set('kbn-xsrf', 'kibana')
      .expect(200);
    const fetched: ConnectorHttpBody = getRes.body;
    expect(fetched.is_outbound_actions_enabled).toBe(false);
    expect(fetched.config).not.toHaveProperty('outboundEnabled');
    expect(fetched.config).toHaveProperty('selectedActions', []);

    const updateRes = await getSupertest(
      kibanaServer.root,
      'put',
      `/api/actions/connector/${created.id}`
    )
      .set('kbn-xsrf', 'kibana')
      .send({ name: 'slack-receive-only-renamed', config: {}, secrets: {} })
      .expect(200);
    const updated: ConnectorHttpBody = updateRes.body;
    expect(updated.is_outbound_actions_enabled).toBe(false);
    expect(updated.is_inbound_events_enabled).toBe(true);

    await getSupertest(kibanaServer.root, 'put', `/api/actions/connector/${created.id}`)
      .set('kbn-xsrf', 'kibana')
      .send({
        name: 'slack-receive-only-renamed',
        config: {},
        secrets: {},
        is_inbound_events_enabled: false,
      })
      .expect(400);
  });

  it('rejects a dual connector with both directions off', async () => {
    await getSupertest(kibanaServer.root, 'post', '/api/actions/connector')
      .set('kbn-xsrf', 'kibana')
      .send({
        name: 'slack-nothing',
        connector_type_id: '.slack2',
        config: {},
        secrets: {},
        is_outbound_actions_enabled: false,
      })
      .expect(400);
  });

  it('saves a ServiceNow Search connector with outbound off and no instance URL', async () => {
    const createRes = await getSupertest(kibanaServer.root, 'post', '/api/actions/connector')
      .set('kbn-xsrf', 'kibana')
      .send({
        name: 'servicenow-receive-only',
        connector_type_id: '.servicenow_search',
        config: {},
        secrets: {},
        is_inbound_events_enabled: true,
        is_outbound_actions_enabled: false,
      })
      .expect(200);

    const created: ConnectorHttpBody = createRes.body;
    expect(created.is_outbound_actions_enabled).toBe(false);
  });

  it('rejects the outbound field on a connector that is not dual', async () => {
    await getSupertest(kibanaServer.root, 'post', '/api/actions/connector')
      .set('kbn-xsrf', 'kibana')
      .send({
        name: 'server-log-off',
        connector_type_id: '.server-log',
        config: {},
        secrets: {},
        is_outbound_actions_enabled: false,
      })
      .expect(400);
  });
});
