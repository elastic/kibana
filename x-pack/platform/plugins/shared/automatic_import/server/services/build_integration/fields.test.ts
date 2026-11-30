/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IFieldsMetadataClient } from '@kbn/fields-metadata-plugin/server';
import { fieldsMetadataPluginServerMock } from '@kbn/fields-metadata-plugin/server/mocks';
import { generateFieldMappings } from './fields';

const KNOWN_ECS_FIELDS: Record<string, { name: string; type: string; source: string }> = {
  '@timestamp': { name: '@timestamp', type: 'date', source: 'ecs' },
  message: { name: 'message', type: 'match_only_text', source: 'ecs' },
  'source.ip': { name: 'source.ip', type: 'ip', source: 'ecs' },
  'source.port': { name: 'source.port', type: 'long', source: 'ecs' },
  'event.category': { name: 'event.category', type: 'keyword', source: 'ecs' },
  'event.type': { name: 'event.type', type: 'keyword', source: 'ecs' },
  'event.action': { name: 'event.action', type: 'keyword', source: 'ecs' },
  'event.dataset': { name: 'event.dataset', type: 'keyword', source: 'ecs' },
  'http.request.method': { name: 'http.request.method', type: 'keyword', source: 'ecs' },
  'http.response.status_code': { name: 'http.response.status_code', type: 'long', source: 'ecs' },
  'http.response.body.bytes': { name: 'http.response.body.bytes', type: 'long', source: 'ecs' },
  'url.path': { name: 'url.path', type: 'wildcard', source: 'ecs' },
};

const createMockFieldsMetadataClient = (): jest.Mocked<IFieldsMetadataClient> => {
  const mock: jest.Mocked<IFieldsMetadataClient> = {
    ...fieldsMetadataPluginServerMock.createFieldsMetadataClientMock(),
    find: jest.fn().mockImplementation(({ fieldNames, source }) => {
      const matchedFields: Record<string, { name: string; type: string; source: string }> = {};
      if (source?.includes('ecs') && fieldNames) {
        for (const name of fieldNames) {
          if (name in KNOWN_ECS_FIELDS) {
            matchedFields[name] = KNOWN_ECS_FIELDS[name];
          }
        }
      }
      return Promise.resolve({ toPlain: () => matchedFields });
    }),
  };
  return mock;
};

describe('fields', () => {
  let fieldsMetadataClient: jest.Mocked<IFieldsMetadataClient>;

  beforeEach(() => {
    fieldsMetadataClient = createMockFieldsMetadataClient();
  });

  describe('generateFieldMappings', () => {
    it('returns empty array for empty input', async () => {
      expect(await generateFieldMappings([], fieldsMetadataClient)).toEqual([]);
    });

    it('generates fields for simple scalar values', async () => {
      const docs = [
        {
          my_app: {
            request_id: 'abc123',
            status_code: 200,
            success: true,
          },
        },
      ];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      expect(fields).toEqual(
        expect.arrayContaining([
          { name: 'my_app.request_id', type: 'keyword', is_ecs: false },
          { name: 'my_app.status_code', type: 'long', is_ecs: false },
          { name: 'my_app.success', type: 'boolean', is_ecs: false },
        ])
      );
    });

    it('marks ECS fields as is_ecs: true using fields_metadata', async () => {
      const docs = [
        {
          source: { ip: '10.0.0.1', port: 8080 },
          event: { category: 'network', type: 'connection' },
          message: 'test log line',
        },
      ];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      const sourceIp = fields.find((f) => f.name === 'source.ip');
      const sourcePort = fields.find((f) => f.name === 'source.port');
      const eventCategory = fields.find((f) => f.name === 'event.category');
      const message = fields.find((f) => f.name === 'message');

      expect(sourceIp).toEqual({ name: 'source.ip', type: 'ip', is_ecs: true });
      expect(sourcePort).toEqual({ name: 'source.port', type: 'long', is_ecs: true });
      expect(eventCategory).toEqual({ name: 'event.category', type: 'keyword', is_ecs: true });
      expect(message).toEqual({ name: 'message', type: 'match_only_text', is_ecs: true });
    });

    it('calls fieldsMetadataClient.find with correct parameters', async () => {
      const docs = [{ source: { ip: '10.0.0.1' }, custom: 'value' }];
      await generateFieldMappings(docs, fieldsMetadataClient);

      expect(fieldsMetadataClient.find).toHaveBeenCalledWith({
        fieldNames: expect.arrayContaining(['source.ip', 'custom']),
        source: ['ecs'],
      });
    });

    it('marks custom top-level fields as is_ecs: false', async () => {
      const docs = [
        {
          apache: { access: { method: 'GET', response_code: 200 } },
          custom_field: 'value',
        },
      ];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      for (const field of fields) {
        expect(field.is_ecs).toBe(false);
      }
    });

    it('correctly mixes ECS and custom fields', async () => {
      const docs = [
        {
          source: { ip: '192.168.1.1' },
          event: { action: 'login' },
          my_integration: { user_id: 'u123', request_time: 42 },
        },
      ];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      const ecsFields = fields.filter((f) => f.is_ecs);
      const customFields = fields.filter((f) => !f.is_ecs);

      expect(ecsFields.length).toBeGreaterThan(0);
      expect(customFields.length).toBeGreaterThan(0);

      expect(ecsFields.map((f) => f.name)).toEqual(
        expect.arrayContaining(['source.ip', 'event.action'])
      );
      expect(customFields.map((f) => f.name)).toEqual(
        expect.arrayContaining(['my_integration.user_id', 'my_integration.request_time'])
      );
    });

    it('handles deeply nested objects', async () => {
      const docs = [
        {
          my_app: {
            http: {
              request: {
                headers: {
                  content_type: 'application/json',
                },
              },
            },
          },
        },
      ];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      expect(fields).toContainEqual({
        name: 'my_app.http.request.headers.content_type',
        type: 'keyword',
        is_ecs: false,
      });
    });

    it('handles arrays with object elements', async () => {
      const docs = [
        {
          items: [{ name: 'item1', count: 5 }],
        },
      ];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      expect(fields).toEqual(
        expect.arrayContaining([
          { name: 'items.name', type: 'keyword', is_ecs: false },
          { name: 'items.count', type: 'long', is_ecs: false },
        ])
      );
    });

    it('includes fields that only appear in later array elements', async () => {
      const docs = [
        {
          rules: [
            { name: 'block-ssh', id: 22 },
            { name: 'allow-web', id: 443, zone: 'dmz' },
          ],
        },
      ];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      expect(fields).toEqual([
        { name: 'rules.name', type: 'keyword', is_ecs: false },
        { name: 'rules.id', type: 'long', is_ecs: false },
        { name: 'rules.zone', type: 'keyword', is_ecs: false },
      ]);
    });

    it('includes array element fields from every doc', async () => {
      const docs = [{ rules: [{ name: 'block-ssh' }] }, { rules: [{ zone: 'dmz' }] }];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      expect(fields.map((f) => f.name)).toEqual(['rules.name', 'rules.zone']);
    });

    it('maps a field as keyword when array elements disagree on its type', async () => {
      const docs = [{ rules: [{ id: 22 }, { id: 'abc' }] }];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      expect(fields).toEqual([{ name: 'rules.id', type: 'keyword', is_ecs: false }]);
    });

    it('maps a field as double when whole and decimal numbers mix', async () => {
      const docs = [
        { my_app: { ratio: 3 }, rules: [{ score: 1 }, { score: 0.5 }] },
        { my_app: { ratio: 3.14 } },
      ];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      expect(fields).toEqual([
        { name: 'my_app.ratio', type: 'double', is_ecs: false },
        { name: 'rules.score', type: 'double', is_ecs: false },
      ]);
    });

    it('types a field from both a plain value and an array in other samples', async () => {
      const docs = [
        { my_tag: 'x', my_score: [1] },
        { my_tag: [1], my_score: 1.5 },
      ];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      expect(fields).toEqual([
        { name: 'my_tag', type: 'keyword', is_ecs: false },
        { name: 'my_score', type: 'double', is_ecs: false },
      ]);
    });

    it('types arrays of values from every element', async () => {
      const docs = [{ my_ids: [1, 2.5], my_ports: [443, 'tcp'], my_nested: [[1], [2.5]] }];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      expect(fields).toEqual([
        { name: 'my_ids', type: 'double', is_ecs: false },
        { name: 'my_ports', type: 'keyword', is_ecs: false },
        { name: 'my_nested', type: 'double', is_ecs: false },
      ]);
    });

    it('prefers objects over scalars when array elements disagree', async () => {
      const docs = [{ rules: [{ value: 'x' }, { value: { a: 1 } }] }];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      expect(fields).toEqual([{ name: 'rules.value.a', type: 'long', is_ecs: false }]);
    });

    it('keeps the fields of an object when other array elements have an array there', async () => {
      const docs = [
        { rules: [{ owner: { name: 'secops' } }, { owner: [] }, { owner: [{ team: 'red' }] }] },
      ];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      expect(fields).toEqual([
        { name: 'rules.owner.name', type: 'keyword', is_ecs: false },
        { name: 'rules.owner.team', type: 'keyword', is_ecs: false },
      ]);
    });

    it('maps non-integer numbers as double', async () => {
      const docs = [{ my_app: { ratio: 3.14, count: 3 } }];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      expect(fields).toEqual([
        { name: 'my_app.ratio', type: 'double', is_ecs: false },
        { name: 'my_app.count', type: 'long', is_ecs: false },
      ]);
    });

    it('handles arrays with scalar elements', async () => {
      const docs = [{ my_tags: ['web', 'prod'] }];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      expect(fields).toContainEqual({ name: 'my_tags', type: 'keyword', is_ecs: false });
    });

    it('types scalar arrays by their first populated element', async () => {
      const docs = [{ my_ports: [null, 443] }];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      expect(fields).toEqual([{ name: 'my_ports', type: 'long', is_ecs: false }]);
    });

    it('handles null values as keyword type', async () => {
      const docs = [{ my_field: null }];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      expect(fields).toContainEqual({ name: 'my_field', type: 'keyword', is_ecs: false });
    });

    it('merges multiple pipeline docs before generating fields', async () => {
      const docs = [{ my_app: { field_a: 'hello' } }, { my_app: { field_b: 42 } }];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);
      const fieldNames = fields.map((f) => f.name);

      expect(fieldNames).toContain('my_app.field_a');
      expect(fieldNames).toContain('my_app.field_b');
    });

    it('skips unsafe property names like __proto__', async () => {
      const docs = [{ safe: 'value', __proto__: { bad: true } }];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);
      const fieldNames = fields.map((f) => f.name);

      expect(fieldNames).toContain('safe');
      expect(fieldNames).not.toContain('__proto__');
      expect(fieldNames).not.toContain('__proto__.bad');
    });

    it('uses agent field mappings to override inferred types for non-ECS fields', async () => {
      const docs = [
        {
          my_app: {
            created_at: '2024-01-15T10:30:00.000Z',
            updated_at: '2024-01-16T12:00:00.000Z',
            name: 'test',
            count: 5,
          },
        },
      ];
      const agentFieldMappings = [
        { name: 'my_app.created_at', type: 'date' as const },
        { name: 'my_app.updated_at', type: 'date' as const },
        { name: 'my_app.name', type: 'keyword' as const },
      ];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient, agentFieldMappings);

      expect(fields).toContainEqual({
        name: 'my_app.created_at',
        type: 'date',
        is_ecs: false,
      });
      expect(fields).toContainEqual({
        name: 'my_app.updated_at',
        type: 'date',
        is_ecs: false,
      });
      expect(fields).toContainEqual({
        name: 'my_app.name',
        type: 'keyword',
        is_ecs: false,
      });
      expect(fields).toContainEqual({
        name: 'my_app.count',
        type: 'long',
        is_ecs: false,
      });
    });

    it('ignores an agent type that the sample values do not fit', async () => {
      const docs = [
        { my_app: { ratio: 3, client: '10.0.0.1', seen: 'yesterday' } },
        { my_app: { ratio: 3.14, client: 'not-an-ip', seen: 'today' } },
      ];
      const agentFieldMappings = [
        { name: 'my_app.ratio', type: 'long' as const },
        { name: 'my_app.client', type: 'ip' as const },
        { name: 'my_app.seen', type: 'date' as const },
      ];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient, agentFieldMappings);

      expect(fields).toContainEqual({ name: 'my_app.ratio', type: 'double', is_ecs: false });
      expect(fields).toContainEqual({ name: 'my_app.client', type: 'keyword', is_ecs: false });
      expect(fields).toContainEqual({ name: 'my_app.seen', type: 'keyword', is_ecs: false });
    });

    it('keeps an agent type for whole-number strings', async () => {
      const docs = [{ my_app: { port: '443' } }, { my_app: { port: '8080' } }];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient, [
        { name: 'my_app.port', type: 'long' as const },
      ]);

      expect(fields).toContainEqual({ name: 'my_app.port', type: 'long', is_ecs: false });
    });

    it('ECS types take precedence over agent field mappings', async () => {
      const docs = [
        {
          '@timestamp': '2024-01-01T00:00:00.000Z',
          source: { ip: '10.0.0.1' },
        },
      ];
      const agentFieldMappings = [
        { name: '@timestamp', type: 'keyword' as const },
        { name: 'source.ip', type: 'keyword' as const },
      ];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient, agentFieldMappings);

      expect(fields).toContainEqual({ name: '@timestamp', type: 'date', is_ecs: true });
      expect(fields).toContainEqual({ name: 'source.ip', type: 'ip', is_ecs: true });
    });

    it('falls back to inferred type when agent field mappings are not provided', async () => {
      const docs = [
        {
          my_app: {
            timestamp: '2024-01-01T00:00:00.000Z',
          },
        },
      ];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      expect(fields).toContainEqual({
        name: 'my_app.timestamp',
        type: 'keyword',
        is_ecs: false,
      });
    });

    it('handles empty agent field mappings array', async () => {
      const docs = [{ my_app: { value: 'test' } }];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient, []);

      expect(fields).toContainEqual({
        name: 'my_app.value',
        type: 'keyword',
        is_ecs: false,
      });
    });

    it('produces correct types for a realistic pipeline output', async () => {
      const docs = [
        {
          '@timestamp': '2024-01-01T00:00:00.000Z',
          message: 'GET /api/status 200',
          event: { category: 'web', type: 'access', dataset: 'my_app.access' },
          source: { ip: '10.0.0.1', port: 54321 },
          http: {
            request: { method: 'GET' },
            response: { status_code: 200, body: { bytes: 1024 } },
          },
          url: { path: '/api/status' },
          my_app: {
            access: {
              request_id: 'req-abc-123',
              duration_ms: 42,
              authenticated: true,
            },
          },
        },
      ];
      const fields = await generateFieldMappings(docs, fieldsMetadataClient);

      // ECS fields — types come from ECS metadata, not sample value inference
      expect(fields).toContainEqual({ name: '@timestamp', type: 'date', is_ecs: true });
      expect(fields).toContainEqual({ name: 'message', type: 'match_only_text', is_ecs: true });
      expect(fields).toContainEqual({
        name: 'http.response.status_code',
        type: 'long',
        is_ecs: true,
      });
      expect(fields).toContainEqual({
        name: 'http.response.body.bytes',
        type: 'long',
        is_ecs: true,
      });

      // Custom fields
      expect(fields).toContainEqual({
        name: 'my_app.access.request_id',
        type: 'keyword',
        is_ecs: false,
      });
      expect(fields).toContainEqual({
        name: 'my_app.access.duration_ms',
        type: 'long',
        is_ecs: false,
      });
      expect(fields).toContainEqual({
        name: 'my_app.access.authenticated',
        type: 'boolean',
        is_ecs: false,
      });
    });
  });
});
