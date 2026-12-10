/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { euid, getBuiltInEntityDefinition } from '@kbn/entity-store/common/euid_helpers';
import type { EsHitRecord } from '@kbn/discover-utils/types';
import { buildDocumentsRequest, buildItemFromHit } from './use_fetch_document_details';

const euidApi = { euid, getBuiltInEntityDefinition };

const SOURCE = {
  '@timestamp': '2024-09-01T12:34:56.789Z',
  event: { id: 'kabcd1234efgh5678', action: 'google.iam.admin.v1.CreateRole', module: 'gcp' },
  data_stream: { dataset: 'gcp.audit' },
  user: { id: 'admin@example.com' },
  entity: { target: { id: 'projects/your-project-id/roles/customRole' } },
  source: { ip: '10.0.0.1', geo: { country_iso_code: 'US' } },
};

const buildHit = (source: Record<string, unknown>, index = 'logs-gcp.audit-default'): EsHitRecord =>
  ({ _id: 'doc-1', _index: index, _source: source }) as EsHitRecord;

const buildFieldsHit = ({
  fields,
  source,
  index = 'logs-gcp.audit-default',
}: {
  fields?: Record<string, unknown[]>;
  source?: Record<string, unknown>;
  index?: string;
}): EsHitRecord => ({ _id: 'doc-1', _index: index, _source: source, fields }) as EsHitRecord;

describe('buildItemFromHit', () => {
  it('maps the document fields and the resolved actor and targets', () => {
    expect(buildItemFromHit(buildHit(SOURCE), euidApi)).toMatchObject({
      itemType: 'event',
      id: 'kabcd1234efgh5678',
      docId: 'doc-1',
      index: 'logs-gcp.audit-default',
      timestamp: '2024-09-01T12:34:56.789Z',
      action: 'google.iam.admin.v1.CreateRole',
      ips: ['10.0.0.1'],
      countryCodes: ['US'],
      actor: { id: 'user:admin@example.com@gcp' },
      target: { ids: ['projects/your-project-id/roles/customRole'] },
    });
  });

  it('marks documents from the alerts index as alerts', () => {
    const item = buildItemFromHit(
      buildHit(SOURCE, '.internal.alerts-security.alerts-default-000001'),
      euidApi
    );

    expect(item.itemType).toBe('alert');
  });

  it('leaves actor and target unset until the euid api is available', () => {
    const item = buildItemFromHit(buildHit(SOURCE), undefined);

    expect(item.actor).toBeUndefined();
    expect(item.target).toBeUndefined();
  });

  it('leaves actor and target unset when the document has no identity fields', () => {
    const item = buildItemFromHit(buildHit({ event: { id: 'e1', action: 'a' } }), euidApi);

    expect(item.actor).toBeUndefined();
    expect(item.target).toBeUndefined();
  });

  it('ignores the legacy actor.entity.id and target.entity.id fields', () => {
    const item = buildItemFromHit(
      buildHit({ actor: { entity: { id: 'legacy' } }, target: { entity: { id: 'legacy-t' } } }),
      euidApi
    );

    expect(item.actor).toBeUndefined();
    expect(item.target).toBeUndefined();
  });
});

describe('buildItemFromHit with logsdb_columnar documents', () => {
  // logsdb_columnar regenerates a flat _source: keys are dotted, one-element arrays collapse to
  // scalars and constant_keyword values (event.module, data_stream.dataset) are not stored in it.
  // The fields API still returns every mapped value, always as an array.
  const COLUMNAR_EVENT_FIELDS = {
    '@timestamp': ['2024-09-01T12:34:56.789Z'],
    'event.id': ['kabcd1234efgh5678'],
    'event.action': ['google.iam.admin.v1.CreateRole'],
    'event.module': ['gcp'],
    'data_stream.dataset': ['gcp.audit'],
    'user.id': ['admin@example.com'],
    'entity.target.id': ['projects/your-project-id/roles/customRole'],
    'source.ip': ['10.0.0.1', '10.0.0.2'],
    'source.geo.country_iso_code': ['US', 'DE'],
  };

  const EXPECTED_ITEM = {
    itemType: 'event',
    id: 'kabcd1234efgh5678',
    docId: 'doc-1',
    timestamp: '2024-09-01T12:34:56.789Z',
    action: 'google.iam.admin.v1.CreateRole',
    ips: ['10.0.0.1', '10.0.0.2'],
    countryCodes: ['US', 'DE'],
    actor: { id: 'user:admin@example.com@gcp' },
    target: { ids: ['projects/your-project-id/roles/customRole'] },
  };

  it('reads the event from the fields response when _source is flat', () => {
    const hit = buildFieldsHit({
      fields: COLUMNAR_EVENT_FIELDS,
      source: {
        '@timestamp': '2024-09-01T12:34:56.789Z',
        'event.id': 'kabcd1234efgh5678',
        'event.action': 'google.iam.admin.v1.CreateRole',
        'user.id': 'admin@example.com',
        'entity.target.id': 'projects/your-project-id/roles/customRole',
        'source.ip': ['10.0.0.1', '10.0.0.2'],
        'source.geo.country_iso_code': ['US', 'DE'],
      },
    });

    expect(buildItemFromHit(hit, euidApi)).toMatchObject(EXPECTED_ITEM);
  });

  it('reads the event from the fields response when _source is not returned', () => {
    expect(
      buildItemFromHit(buildFieldsHit({ fields: COLUMNAR_EVENT_FIELDS }), euidApi)
    ).toMatchObject(EXPECTED_ITEM);
  });

  it('takes the entity namespace from a constant_keyword value that is only in fields', () => {
    const hit = buildFieldsHit({
      index: 'logs-okta.system-default',
      fields: {
        'event.id': ['okta-1'],
        'event.action': ['user.lifecycle.activate'],
        'event.module': ['okta'],
        'user.email': ['alice@example.com'],
        'user.id': ['00u1alice0000000000'],
      },
      source: {
        'event.id': 'okta-1',
        'event.action': 'user.lifecycle.activate',
        'user.email': 'alice@example.com',
        'user.id': '00u1alice0000000000',
      },
    });

    expect(buildItemFromHit(hit, euidApi).actor).toEqual({ id: 'user:alice@example.com@okta' });
  });

  it('returns a single value as an array for ips and country codes', () => {
    const hit = buildFieldsHit({
      fields: {
        'event.id': ['e1'],
        'source.ip': ['10.0.0.1'],
        'source.geo.country_iso_code': ['US'],
      },
    });

    expect(buildItemFromHit(hit, euidApi)).toMatchObject({
      ips: ['10.0.0.1'],
      countryCodes: ['US'],
    });
  });

  it('reads an alert whose _source carries flat dotted keys', () => {
    const hit = buildFieldsHit({
      index: '.internal.alerts-security.alerts-default-000001',
      source: {
        '@timestamp': '2024-09-01T12:34:56.789Z',
        'event.id': 'kabcd1234efgh5678',
        'event.action': 'google.iam.admin.v1.CreateRole',
        'event.module': 'gcp',
        'user.id': 'admin@example.com',
        'entity.target.id': 'projects/your-project-id/roles/customRole',
        'source.ip': '10.0.0.1',
        'source.geo.country_iso_code': 'US',
      },
    });

    expect(buildItemFromHit(hit, euidApi)).toMatchObject({
      itemType: 'alert',
      id: 'kabcd1234efgh5678',
      action: 'google.iam.admin.v1.CreateRole',
      ips: ['10.0.0.1'],
      countryCodes: ['US'],
      actor: { id: 'user:admin@example.com@gcp' },
      target: { ids: ['projects/your-project-id/roles/customRole'] },
    });
  });

  it('uses an empty id for a document without event.id', () => {
    const hit = buildFieldsHit({ fields: { 'event.action': ['a'] } });

    expect(buildItemFromHit(hit, euidApi)).toMatchObject({ id: '', docId: 'doc-1' });
  });

  it('reads a field that is missing from fields because it is unmapped from _source', () => {
    const hit = buildFieldsHit({
      index: '.internal.alerts-security.alerts-default-000001',
      fields: { 'event.id': ['e1'] },
      source: { 'event.id': 'e1', event: { action: 'unmapped.action' } },
    });

    expect(buildItemFromHit(hit, euidApi).action).toBe('unmapped.action');
  });
});

describe('buildDocumentsRequest', () => {
  it('asks only for the fields the item reads and the namespace fields', () => {
    expect(buildDocumentsRequest('logs-*', ['doc-1'], 0, 10).fields).toEqual([
      '@timestamp',
      'event.id',
      'event.action',
      'source.ip',
      'source.geo.country_iso_code',
      'event.dataset',
      'event.module',
      'data_stream.dataset',
      'event.kind',
      'cloud.provider',
    ]);
  });

  it('looks documents up by _id so events without event.id are found', () => {
    const request = buildDocumentsRequest('logs-*', ['doc-1', 'doc-2'], 0, 10);

    expect(request.query).toEqual({
      bool: { filter: [{ ids: { values: ['doc-1', 'doc-2'] } }] },
    });
  });

  it('paginates with the given page index and size', () => {
    const request = buildDocumentsRequest('logs-*', ['doc-1'], 2, 25);

    expect(request).toMatchObject({ index: 'logs-*', from: 50, size: 25 });
  });
});
