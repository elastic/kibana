/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ElasticsearchClient } from '@kbn/core/server';

import {
  getDeadLetterIndexTemplate,
  installDeadLetterTemplate,
} from './install_dead_letter_template';

const settings = { dataStream: 'content-orders-dlq', retention: '7d' };

// What `index_template('content-orders-dlq')` of the connectors service sends to Elasticsearch.
const SERVICE_TEMPLATE = {
  index_patterns: ['content-orders-dlq'],
  priority: 1000,
  version: 2,
  data_stream: {},
  allow_auto_create: false,
  _meta: {
    description: 'Documents that Elasticsearch rejected during the syncs of a connector',
    managed_by: 'elastic-connectors',
  },
  template: {
    settings: { number_of_shards: 1, auto_expand_replicas: '0-1' },
    lifecycle: { data_retention: '7d' },
    mappings: {
      dynamic: false,
      properties: {
        '@timestamp': { type: 'date' },
        connector_id: { type: 'keyword' },
        sync_job_id: { type: 'keyword' },
        index_name: { type: 'keyword' },
        stream: { type: 'keyword' },
        document_id: { type: 'keyword' },
        operation: { type: 'keyword' },
        status: { type: 'short' },
        reason_type: { type: 'keyword' },
        reason: { type: 'text' },
        write_epoch: { type: 'long' },
        dedupe_key: { type: 'keyword' },
        document_size: { type: 'long' },
        document_truncated: { type: 'boolean' },
        document_withheld: { type: 'keyword' },
        _allow_access_control: { type: 'keyword', fields: { keyword: { type: 'keyword' } } },
        document: { type: 'object', enabled: false },
      },
    },
  },
};

describe('getDeadLetterIndexTemplate', () => {
  it('matches the template of the connectors service', () => {
    const { name, ...body } = getDeadLetterIndexTemplate(settings, { includeSettings: true });

    expect(name).toEqual('connectors-dlq-content-orders-dlq');
    expect(body).toEqual(SERVICE_TEMPLATE);
  });

  it('leaves out the index settings Serverless refuses', () => {
    const { name, ...body } = getDeadLetterIndexTemplate(settings, { includeSettings: false });
    const { settings: _settings, ...serviceTemplate } = SERVICE_TEMPLATE.template;

    expect(name).toEqual('connectors-dlq-content-orders-dlq');
    expect(body).toEqual({ ...SERVICE_TEMPLATE, template: serviceTemplate });
    expect(body.template).not.toHaveProperty('settings');
  });

  it('puts the configured retention in the lifecycle', () => {
    const template = getDeadLetterIndexTemplate(
      { dataStream: 'content-rejected', retention: '12h' },
      { includeSettings: true }
    );

    expect(template.name).toEqual('connectors-dlq-content-rejected');
    expect(template.index_patterns).toEqual(['content-rejected']);
    expect(template.template?.lifecycle).toEqual({ data_retention: '12h' });
  });
});

describe('installDeadLetterTemplate', () => {
  const mockClient = {
    indices: {
      getIndexTemplate: jest.fn(),
      putIndexTemplate: jest.fn(),
    },
  };
  const client = mockClient as unknown as ElasticsearchClient;
  const installedTemplate = (overrides: Record<string, unknown> = {}) => ({
    index_templates: [
      {
        index_template: {
          index_patterns: ['content-orders-dlq'],
          priority: 1000,
          template: { lifecycle: { data_retention: '7d' } },
          version: 2,
          ...overrides,
        },
        name: 'connectors-dlq-content-orders-dlq',
      },
    ],
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockClient.indices.putIndexTemplate.mockResolvedValue({ acknowledged: true });
  });

  it('installs the template when it is missing', async () => {
    mockClient.indices.getIndexTemplate.mockResolvedValue({});

    await expect(
      installDeadLetterTemplate(client, settings, { includeSettings: true })
    ).resolves.toEqual({
      dataStream: 'content-orders-dlq',
      installed: true,
      templateName: 'connectors-dlq-content-orders-dlq',
    });
    expect(mockClient.indices.getIndexTemplate).toHaveBeenCalledWith(
      { name: 'connectors-dlq-content-orders-dlq' },
      { ignore: [404] }
    );
    expect(mockClient.indices.putIndexTemplate).toHaveBeenCalledWith({
      name: 'connectors-dlq-content-orders-dlq',
      ...SERVICE_TEMPLATE,
    });
  });

  it('does not write a template that is already in place', async () => {
    mockClient.indices.getIndexTemplate.mockResolvedValue(installedTemplate());

    await expect(
      installDeadLetterTemplate(client, settings, { includeSettings: true })
    ).resolves.toEqual(expect.objectContaining({ installed: false }));
    expect(mockClient.indices.putIndexTemplate).not.toHaveBeenCalled();
  });

  it.each([
    ['retention', { template: { lifecycle: { data_retention: '30d' } } }],
    ['version', { version: 1 }],
    ['priority', { priority: 500 }],
    ['pattern', { index_patterns: ['content-*'] }],
  ])('installs the template again when the %s differs', async (_, overrides) => {
    mockClient.indices.getIndexTemplate.mockResolvedValue(installedTemplate(overrides));

    await expect(
      installDeadLetterTemplate(client, settings, { includeSettings: false })
    ).resolves.toEqual(expect.objectContaining({ installed: true }));
    expect(mockClient.indices.putIndexTemplate).toHaveBeenCalledTimes(1);
  });

  it('throws when the user may not manage index templates', async () => {
    const error = { meta: { statusCode: 403 } };
    mockClient.indices.getIndexTemplate.mockRejectedValue(error);

    await expect(
      installDeadLetterTemplate(client, settings, { includeSettings: true })
    ).rejects.toEqual(error);
    expect(mockClient.indices.putIndexTemplate).not.toHaveBeenCalled();
  });
});
