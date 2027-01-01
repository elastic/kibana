/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API_URL, inputError, mockCtx, runAction, sentRequest } from './test_helpers';

describe('createIncident', () => {
  it('maps the inputs to the investigation body, observables as intelligence2 elements', async () => {
    const created = { id: 260, name: 'Phishing wave' };
    const ctx = mockCtx(created, 201);
    await expect(
      runAction('createIncident', ctx, {
        name: 'Phishing wave',
        description: '<p>From alert 42</p>',
        severity: 'very high',
        status: 'in-progress',
        tlp: 'green',
        tags: ['phishing'],
        assigneeId: '7',
        assigneeType: 'user',
        associations: [
          { type: 'intelligence', id: 1001 },
          { type: 'actor', id: 1017, addRelatedIndicators: true },
          { type: 'campaign', id: 5, addRelatedIndicators: false },
        ],
      })
    ).resolves.toEqual(created);
    expect(sentRequest(ctx)).toMatchObject({
      method: 'POST',
      url: `${API_URL}/api/v1/investigation/`,
      data: {
        name: 'Phishing wave',
        description: '<p>From alert 42</p>',
        priority: 'very high',
        status: 'in-progress',
        tlp: 'green',
        tags: ['phishing'],
        assignee_id: 7,
        assignee_type: 'user',
        elements: [
          { r_type: 'intelligence2', r_id: 1001 },
          { r_type: 'actor', r_id: 1017, add_related_indicators: 1 },
          { r_type: 'campaign', r_id: 5, add_related_indicators: 0 },
        ],
      },
    });
  });

  it('needs a name, and assigneeId with assigneeType', () => {
    expect(inputError('createIncident', {})).toBeDefined();
    expect(inputError('createIncident', { name: 'x', assigneeId: 7 })).toBe(
      'Give assigneeId and assigneeType together.'
    );
  });
});

describe('updateIncident', () => {
  it('sends only the given fields to the investigation', async () => {
    const ctx = mockCtx({ id: 258, status: 'completed' });
    await runAction('updateIncident', ctx, {
      id: 258,
      status: 'completed',
      associations: [{ type: 'tipreport', id: 3173 }],
    });
    const request = sentRequest(ctx);
    expect(request).toMatchObject({ method: 'PATCH', url: `${API_URL}/api/v1/investigation/258/` });
    expect(request.data).toEqual({
      status: 'completed',
      elements: [{ r_type: 'tipreport', r_id: 3173 }],
    });
  });

  it('needs at least one field to change', () => {
    expect(inputError('updateIncident', { id: 258 })).toBe(
      'Give at least one of status, severity, assigneeId or associations.'
    );
  });
});

describe('getIncident', () => {
  it('reads the investigation by id', async () => {
    const ctx = mockCtx({ id: 258, elements: 2 });
    await expect(runAction('getIncident', ctx, { id: 258 })).resolves.toEqual({
      id: 258,
      elements: 2,
    });
    expect(sentRequest(ctx)).toMatchObject({
      method: 'GET',
      url: `${API_URL}/api/v1/investigation/258/`,
    });
  });
});

describe('listIncidents', () => {
  it('sends status, order and page only when given', async () => {
    const page = { meta: { total_count: 0, next: null }, objects: [] };
    const ctx = mockCtx(page);
    await expect(
      runAction('listIncidents', ctx, { status: 'in-progress', orderBy: '-created_ts', limit: 5 })
    ).resolves.toEqual(page);
    expect(sentRequest(ctx)).toMatchObject({
      method: 'GET',
      url: `${API_URL}/api/v1/investigation/`,
      params: { status: 'in-progress', order_by: '-created_ts', limit: 5 },
    });
    const bare = mockCtx(page);
    await runAction('listIncidents', bare);
    expect(sentRequest(bare).params).toEqual({});
  });
});
