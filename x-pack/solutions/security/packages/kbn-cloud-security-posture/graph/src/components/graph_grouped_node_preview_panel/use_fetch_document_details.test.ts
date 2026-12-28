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

const REQUESTED_FIELDS = buildDocumentsRequest('logs-*', ['doc-1'], 0, 10).fields ?? [];

/**
 * Builds a hit the way Elasticsearch answers `buildDocumentsRequest` for a logsdb_columnar index:
 * `_source` is the flat document minus the constant_keyword values, and `fields` holds only the
 * requested fields, each wrapped in an array.
 */
const buildColumnarHit = ({
  source,
  constantKeywords = {},
  index = 'logs-gcp.audit-default',
}: {
  source: Record<string, unknown>;
  constantKeywords?: Record<string, string>;
  index?: string;
}): EsHitRecord => {
  const mapped = { ...source, ...constantKeywords };
  const fields = Object.fromEntries(
    REQUESTED_FIELDS.filter((field) => field in mapped).map((field) => [
      field,
      [mapped[field]].flat(),
    ])
  );

  return { _id: 'doc-1', _index: index, _source: source, fields } as EsHitRecord;
};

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
  // Fields the request does not ask for (user.id, entity.target.id, ...) are only in _source.
  const COLUMNAR_SOURCE = {
    '@timestamp': '2024-09-01T12:34:56.789Z',
    'event.id': 'kabcd1234efgh5678',
    'event.action': 'google.iam.admin.v1.CreateRole',
    'user.id': 'admin@example.com',
    'entity.target.id': 'projects/your-project-id/roles/customRole',
    'source.ip': ['10.0.0.1', '10.0.0.2'],
    'source.geo.country_iso_code': ['US', 'DE'],
  };
  const GCP_CONSTANT_KEYWORDS = { 'event.module': 'gcp', 'data_stream.dataset': 'gcp.audit' };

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

  it('does not request the identity fields, so the fixture keeps them in _source only', () => {
    const hit = buildColumnarHit({
      source: COLUMNAR_SOURCE,
      constantKeywords: GCP_CONSTANT_KEYWORDS,
    });

    expect(hit.fields).not.toHaveProperty(['user.id']);
    expect(hit.fields).not.toHaveProperty(['entity.target.id']);
    expect(hit.fields).toHaveProperty(['event.module'], ['gcp']);
  });

  it('reads the event from a flat _source and the constant_keyword namespace from fields', () => {
    const hit = buildColumnarHit({
      source: COLUMNAR_SOURCE,
      constantKeywords: GCP_CONSTANT_KEYWORDS,
    });

    expect(buildItemFromHit(hit, euidApi)).toMatchObject(EXPECTED_ITEM);
  });

  it('leaves actor and target unset when _source is not returned', () => {
    const hit = { ...buildColumnarHit({ source: COLUMNAR_SOURCE }), _source: undefined };

    expect(buildItemFromHit(hit as EsHitRecord, euidApi)).toMatchObject({
      id: 'kabcd1234efgh5678',
      action: 'google.iam.admin.v1.CreateRole',
      actor: undefined,
      target: undefined,
    });
  });

  it('takes the entity namespace from a constant_keyword value that is only in fields', () => {
    const hit = buildColumnarHit({
      index: 'logs-okta.system-default',
      source: {
        'event.id': 'okta-1',
        'event.action': 'user.lifecycle.activate',
        'user.email': 'alice@example.com',
        'user.id': '00u1alice0000000000',
      },
      constantKeywords: { 'event.module': 'okta' },
    });

    expect(buildItemFromHit(hit, euidApi).actor).toEqual({ id: 'user:alice@example.com@okta' });
  });

  it('returns a single value as an array for ips and country codes', () => {
    const hit = buildColumnarHit({
      source: {
        'event.id': 'e1',
        'source.ip': '10.0.0.1',
        'source.geo.country_iso_code': 'US',
      },
    });

    expect(buildItemFromHit(hit, euidApi)).toMatchObject({
      ips: ['10.0.0.1'],
      countryCodes: ['US'],
    });
  });

  it('reads an alert whose _source carries flat dotted keys', () => {
    const hit = buildColumnarHit({
      index: '.internal.alerts-security.alerts-default-000001',
      source: {
        ...COLUMNAR_SOURCE,
        'event.module': 'gcp',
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
    const hit = buildColumnarHit({ source: { 'event.action': 'a' } });

    expect(buildItemFromHit(hit, euidApi)).toMatchObject({ id: '', docId: 'doc-1' });
  });

  it('reads a nested _source field that fields does not return because it is unmapped', () => {
    const hit = {
      ...buildColumnarHit({ source: { 'event.id': 'e1' } }),
      _source: { 'event.id': 'e1', event: { action: 'unmapped.action' } },
    };

    expect(buildItemFromHit(hit as EsHitRecord, euidApi).action).toBe('unmapped.action');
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
