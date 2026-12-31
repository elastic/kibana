/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ACCESS_CONTROL_MAX_ENTRIES } from '@kbn/entity-access-control';
import {
  BulkCreateWorkflowsCommandSchema,
  CreateWorkflowCommandSchema,
  UpdateWorkflowCommandSchema,
} from './v1';

describe('workflow saves', () => {
  const update = UpdateWorkflowCommandSchema.partial();
  const draft = {
    yaml: 'settings: { run_as: owner }',
    access_control: { access_mode: 'public' },
    owner_id: 'forged',
    run_as_owner: { username: 'forged', realm: 'native' },
    run_as_activation_id: 'forged',
  };

  it('accepts explicit public access without accepting server-managed identity fields', () => {
    const expected = { yaml: draft.yaml, access_control: { access_mode: 'public', entries: [] } };
    expect(CreateWorkflowCommandSchema.parse(draft)).toEqual(expected);
    expect(update.parse(draft)).toEqual(expected);
    expect(BulkCreateWorkflowsCommandSchema.parse({ workflows: [draft] }).workflows).toEqual([
      expected,
    ]);
  });

  it('accepts a guarded access-only update', () => {
    const change = {
      access_control: { access_mode: 'private', entries: [] },
      version: 3,
      if_last_updated_at: '2026-01-01T00:00:00.000Z',
    };
    expect(update.parse(change)).toEqual(change);
    expect(update.safeParse({ ...change, version: 0 }).success).toBe(false);
    expect(update.safeParse({ ...change, if_last_updated_at: 'x'.repeat(65) }).success).toBe(false);
  });

  it('bounds entries on all save commands', () => {
    const entries = Array.from({ length: ACCESS_CONTROL_MAX_ENTRIES + 1 }, (_, index) => ({
      type: 'user',
      id: String(index),
      role: 'editor',
    }));
    const change = { ...draft, access_control: { access_mode: 'private', entries } };
    expect(CreateWorkflowCommandSchema.safeParse(change).success).toBe(false);
    expect(update.safeParse(change).success).toBe(false);
    expect(BulkCreateWorkflowsCommandSchema.safeParse({ workflows: [change] }).success).toBe(false);
  });
});
