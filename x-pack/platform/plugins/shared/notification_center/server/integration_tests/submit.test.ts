/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { of } from 'rxjs';
import type { EsTestCluster } from '@kbn/test';
import { createEsClientForTesting, createTestEsCluster } from '@kbn/test';
import { ToolingLog } from '@kbn/tooling-log';
import { coreMock } from '@kbn/core/server/mocks';
import { NOTIFICATION_TYPES } from '../../common';
import { NOTIFICATION_DATA_STREAM_NAME } from '../storage/notification_data_stream';
import type { EmailChannelService } from '../lib/email_channel';
import { NotificationSubmitService } from '../lib/submit';
import { NotificationValidationError } from '../lib/notification_validation_error';

const modelStatus = NOTIFICATION_TYPES.inference.modelStatus;

const content = (overrides: Record<string, unknown> = {}) => ({
  entity: 'my-endpoint',
  state: 'deprecated',
  title: 'Model deprecated',
  ...overrides,
});

describe('NotificationSubmitService.submit [integration]', () => {
  let esServer: EsTestCluster;
  let service: NotificationSubmitService;
  let esClient: ReturnType<typeof createEsClientForTesting>;

  const countById = async (notificationId: string) => {
    await esClient.indices.refresh({ index: NOTIFICATION_DATA_STREAM_NAME });
    const { hits } = await esClient.search({
      index: NOTIFICATION_DATA_STREAM_NAME,
      query: { term: { notification_id: notificationId } },
      size: 10,
    });
    return hits.hits;
  };

  beforeAll(async () => {
    jest.setTimeout(120_000);
    esServer = createTestEsCluster({
      log: new ToolingLog({ writeTo: process.stdout, level: 'error' }),
    });
    await esServer.start();
    esClient = createEsClientForTesting({
      esUrl: esServer.getHostUrls()[0],
      // Elasticsearch serves a system data stream only to a caller sending a product origin.
      // Core's client always sends it, which is why the plugin itself never has to.
      headers: { 'x-elastic-product-origin': 'kibana' },
    });

    const { featureFlags } = coreMock.createStart();
    featureFlags.getBooleanValue$.mockReturnValue(of(true));
    service = new NotificationSubmitService(esClient, featureFlags, {
      send: jest.fn(),
    } as unknown as EmailChannelService);
  });

  afterAll(async () => {
    await esServer?.stop();
  });

  it('lands one document, building the id from the type + id parts and defaulting severity', async () => {
    await service.submit(modelStatus, content({ entity: 'endpoint-a' }));

    const notificationId = 'inference:modelStatus:endpoint-a:deprecated';
    const hits = await countById(notificationId);
    expect(hits).toHaveLength(1);
    const source = hits[0]._source as Record<string, unknown>;
    expect(source.notification_id).toBe(notificationId);
    expect(source.namespace).toBe('inference');
    expect(source.type).toBe('modelStatus');
    expect(source.severity).toBe('info');
    expect(typeof source['@timestamp']).toBe('string');
  });

  it('appends a second document when the same state is re-pushed (no upsert)', async () => {
    await service.submit(modelStatus, content({ entity: 'endpoint-b' }));
    await service.submit(modelStatus, content({ entity: 'endpoint-b' }));

    expect(await countById('inference:modelStatus:endpoint-b:deprecated')).toHaveLength(2);
  });

  it('rejects invalid content and writes nothing', async () => {
    await expect(
      service.submit(modelStatus, content({ entity: 'endpoint-c', title: '' }))
    ).rejects.toBeInstanceOf(NotificationValidationError);

    expect(await countById('inference:modelStatus:endpoint-c:deprecated')).toHaveLength(0);
  });
});
