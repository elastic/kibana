/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API_URL, httpError, inputError, mockCtx, runAction, sentRequest } from './test_helpers';

describe('addAssociation', () => {
  it('links ids to a threat-model entity with one bulk_add request', async () => {
    const ctx = mockCtx({ success: true });
    await expect(
      runAction('addAssociation', ctx, {
        entityType: 'tipreport',
        entityId: 744,
        associatedEntityType: 'intelligence',
        ids: [54, '67'],
      })
    ).resolves.toEqual({ success: true });
    expect(sentRequest(ctx)).toMatchObject({
      method: 'POST',
      url: `${API_URL}/api/v1/tipreport/744/intelligence/bulk_add/`,
      data: { ids: [54, 67] },
    });
  });

  it('links to an investigation through investigation elements, observables as intelligence2', async () => {
    const ctx = mockCtx({ objects: [] });
    await runAction('addAssociation', ctx, {
      entityType: 'investigation',
      entityId: 258,
      associatedEntityType: 'intelligence',
      ids: [1001, 1002],
    });
    expect(sentRequest(ctx)).toMatchObject({
      method: 'POST',
      url: `${API_URL}/api/v1/investigationelement/`,
      data: {
        objects: [
          { investigation_id: 258, r_type: 'intelligence2', r_id: 1001 },
          { investigation_id: 258, r_type: 'intelligence2', r_id: 1002 },
        ],
      },
    });
  });

  it('returns the investigation elements answer unchanged when it lists fewer items than sent', async () => {
    const answer = { objects: [{ investigation_id: 258, r_type: 'intelligence2', r_id: 1001 }] };
    const ctx = mockCtx(answer);
    await expect(
      runAction('addAssociation', ctx, {
        entityType: 'investigation',
        entityId: 258,
        associatedEntityType: 'intelligence',
        ids: [1001, 1002],
      })
    ).resolves.toEqual(answer);
  });

  it('throws the 404 for an unknown entity with the ThreatStream message', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockRejectedValue(httpError(404, { message: 'Not found' }));
    await expect(
      runAction('addAssociation', ctx, {
        entityType: 'actor',
        entityId: 999999,
        associatedEntityType: 'intelligence',
        ids: [54],
      })
    ).rejects.toThrow('addAssociation: Request failed with status code 404: Not found');
    expect(ctx.client.request).toHaveBeenCalledTimes(1);
  });

  it('refuses entity types an investigation cannot link', () => {
    expect(
      inputError('addAssociation', {
        entityType: 'investigation',
        entityId: 258,
        associatedEntityType: 'malware',
        ids: [1],
      })
    ).toBe(
      'An investigation links only actor, campaign, incident, intelligence, signature, tipreport, ttp or vulnerability.'
    );
    expect(
      inputError('addAssociation', {
        entityType: 'actor',
        entityId: 1,
        associatedEntityType: 'malware',
        ids: [],
      })
    ).toBeDefined();
  });
});

describe('listAssociations', () => {
  it('lists the linked entities of a threat-model entity', async () => {
    const ctx = mockCtx({ meta: {}, objects: [] });
    await runAction('listAssociations', ctx, {
      entityType: 'actor',
      entityId: 1017,
      associatedEntityType: 'intelligence',
      limit: 10,
    });
    expect(sentRequest(ctx)).toMatchObject({
      method: 'GET',
      url: `${API_URL}/api/v1/actor/1017/intelligence/`,
      params: { limit: 10 },
    });
  });

  it('lists the elements of an investigation by r_type', async () => {
    const ctx = mockCtx({ meta: {}, objects: [] });
    await runAction('listAssociations', ctx, {
      entityType: 'investigation',
      entityId: 258,
      associatedEntityType: 'intelligence',
    });
    expect(sentRequest(ctx)).toMatchObject({
      method: 'GET',
      url: `${API_URL}/api/v1/investigationelement/`,
      params: { investigation_id: 258, r_type: 'intelligence2' },
    });
  });
});

describe('listThreatModels', () => {
  it('filters by type and name contains', async () => {
    const page = {
      meta: { total_count: 1 },
      objects: [{ id: 1, name: 'APT28', model_type: 'actor' }],
    };
    const ctx = mockCtx(page);
    await expect(
      runAction('listThreatModels', ctx, { modelType: 'actor', name: 'APT28', offset: 20 })
    ).resolves.toEqual(page);
    expect(sentRequest(ctx)).toMatchObject({
      method: 'GET',
      url: `${API_URL}/api/v1/threat_model_search/`,
      params: { model_type: 'actor', ['name__contains']: 'APT28', offset: 20 },
    });
  });
});
