/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { detectionActions } from './detection_actions';
import { API, makeCtx, run } from './test_helpers';

const PAGE = { count: 0, next: null, previous: null, results: [] };

describe('HarfangLab EDR alert and threat actions', () => {
  it('declares who can run what', () => {
    expect(
      Object.entries(detectionActions).map(([name, { isTool, scope }]) => [name, isTool, scope])
    ).toEqual([
      ['listAlerts', true, 'read'],
      ['listThreats', true, 'read'],
      ['updateThreatStatus', true, 'destroy'],
      ['addThreatComment', true, 'write'],
    ]);
  });

  it('filters alerts, newest first', async () => {
    const { ctx, calls } = makeCtx(() => PAGE);
    const input = {
      statuses: ['new', 'investigating'],
      severities: ['high', 'critical'],
      types: ['sigma', 'hlai'],
      from: '2026-01-31T09:00:00Z',
      to: '2026-01-31T10:00:00Z',
      threatId: 12,
      limit: 50,
      offset: 100,
    };
    await expect(run(detectionActions, 'listAlerts', ctx, input)).resolves.toEqual(PAGE);
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'GET',
        url: `${API}/alert/alert/Alert/`,
        params: Object.fromEntries([
          ['status', 'new,investigating'],
          ['level', 'high,critical'],
          ['alert_type', 'sigma,hlai'],
          ['alert_time__gte', '2026-01-31T09:00:00Z'],
          ['alert_time__lte', '2026-01-31T10:00:00Z'],
          ['threat_key', 12],
          ['ordering', '-alert_time'],
          ['limit', 50],
          ['offset', 100],
        ]),
      }),
    ]);
  });

  it('filters threats, newest first', async () => {
    const { ctx, calls } = makeCtx(() => PAGE);
    const input = {
      statuses: ['new'],
      severities: ['critical'],
      createdAfter: '2026-01-31T09:00:00Z',
      updatedAfter: '2026-01-31T10:00:00Z',
    };
    await expect(run(detectionActions, 'listThreats', ctx, input)).resolves.toEqual(PAGE);
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'GET',
        url: `${API}/alert/alert/Threat/`,
        params: Object.fromEntries([
          ['status', 'new'],
          ['level', 'critical'],
          ['creation_date__gte', '2026-01-31T09:00:00Z'],
          ['last_update__gte', '2026-01-31T10:00:00Z'],
          ['ordering', '-creation_date'],
          ['limit', 20],
          ['offset', 0],
        ]),
      }),
    ]);
  });

  it.each(['listAlerts', 'listThreats'])(
    '%s sends no filter the caller did not give',
    async (name) => {
      const { ctx, calls } = makeCtx(() => PAGE);
      await run(detectionActions, name, ctx, {});
      const sent = Object.entries(calls[0].params ?? {}).filter(([, value]) => value !== undefined);
      expect(sent.map(([key]) => key).sort()).toEqual(['limit', 'offset', 'ordering']);
    }
  );

  it.each([
    [undefined, false],
    [true, true],
  ])('updates threats with updateAlerts %s', async (updateAlerts, tagged) => {
    const { ctx, calls } = makeCtx(() => ({ status: '2 threats updated' }));
    const input = { threatIds: [12, 13], status: 'closed', updateAlerts };
    await expect(run(detectionActions, 'updateThreatStatus', ctx, input)).resolves.toEqual({
      status: '2 threats updated',
    });
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'PATCH',
        url: `${API}/alert/alert/Threat/status/`,
        data: {
          threat_ids: [12, 13],
          new_status: 'closed',
          tag_security_events: tagged,
          update_by_query: false,
        },
      }),
    ]);
  });

  it('comments a threat', async () => {
    const { ctx, calls } = makeCtx(() => ({ status: 'comment added' }));
    await expect(
      run(detectionActions, 'addThreatComment', ctx, { threatId: 12, comment: 'Checked' })
    ).resolves.toEqual({ status: 'comment added' });
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'POST',
        url: `${API}/alert/alert/Threat/12/comment/`,
        data: { comment: 'Checked' },
      }),
    ]);
  });
});
