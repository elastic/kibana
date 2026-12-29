/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { scheduledTaskStateSchemaByVersion } from './scheduled_task_state';

describe('scheduledTaskStateSchemaByVersion', () => {
  const { schema, up } = scheduledTaskStateSchemaByVersion[1];

  it('accepts the empty state of a task that has not handed back', () => {
    expect(schema.validate(up({}))).toEqual({});
  });

  it('accepts the state of a run that handed back', () => {
    const state = {
      unavailableRuns: 1,
      queued: true,
      waitingSince: 1,
      reportId: 'report-id',
      reportIndex: '.reporting-index',
      occurrenceRunAt: 2,
      resumeAt: 3,
      firstRunAt: 4,
    };
    expect(schema.validate(up(state))).toEqual(state);
  });

  it('rejects a state with the wrong types', () => {
    expect(() => schema.validate({ reportId: 5 })).toThrow();
  });
});
