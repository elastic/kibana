/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ResumeTaskSchedulingError } from './resume_task_scheduling_error';
import { toExecutionError } from '../step/errors';

describe('ResumeTaskSchedulingError', () => {
  it('persists the UIAM code of the cause as structured details', () => {
    const error = new ResumeTaskSchedulingError(
      new Error(
        'Failed to create UIAM API key for task type: workflow:resume: [0x28D520/AUTHENTICATION.API_KEY] Authentication failed (resource: abc)'
      )
    );

    expect(toExecutionError(error).toSerializableObject()).toEqual({
      type: 'ResumeTaskSchedulingError',
      message: expect.stringContaining('Failed to schedule workflow resume task'),
      details: { causeCode: '0x28D520/AUTHENTICATION.API_KEY' },
    });
  });

  it('has no details when the cause carries no UIAM code', () => {
    const error = new ResumeTaskSchedulingError(new Error('task manager is down'));

    expect(toExecutionError(error).toSerializableObject()).not.toHaveProperty('details');
  });
});
