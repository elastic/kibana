/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PAGE_SIZE } from './constants';
import type { AlertDeletionCleanup } from './task_state';
import { stateSchemaByVersion } from './task_state';

const { schema, up } = stateSchemaByVersion[1];

const cleanup = (overrides: Partial<AlertDeletionCleanup> = {}): AlertDeletionCleanup => ({
  startedAt: '2026-10-15T12:00:00.000Z',
  cutoffs: { active: '2026-07-17T12:00:00.000Z', inactive: null },
  cursor: null,
  page: null,
  alertsDeleted: 0,
  ...overrides,
});

describe('alert deletion task state', () => {
  it('migrates a task without state to an empty state', () => {
    expect(up({})).toEqual({ cleanup: null });
  });

  it.each([
    ['no cleanup', { cleanup: null }],
    ['a cleanup between pages', { cleanup: cleanup({ cursor: 'alert-1', alertsDeleted: 3 }) }],
    [
      'a page waiting to start',
      {
        cleanup: cleanup({
          page: { alertIds: ['alert-1'], phase: 'alert_actions', esTaskId: null },
        }),
      },
    ],
    [
      'a running delete by query',
      {
        cleanup: cleanup({
          page: { alertIds: ['alert-1'], phase: 'rule_events', esTaskId: 'node:1' },
        }),
      },
    ],
  ])('accepts %s', (_, state) => {
    expect(schema.validate(state)).toEqual(state);
  });

  it('accepts a full page of alerts and rejects more', () => {
    const page = (size: number) => ({
      cleanup: cleanup({
        page: {
          alertIds: Array.from({ length: size }, (__, i) => `alert-${i}`),
          phase: 'alert_actions',
          esTaskId: null,
        },
      }),
    });

    expect(() => schema.validate(page(PAGE_SIZE))).not.toThrow();
    expect(() => schema.validate(page(PAGE_SIZE + 1))).toThrow();
  });
});
