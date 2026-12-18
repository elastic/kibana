/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toSourceDrafts } from './use_enable_detection';

describe('toSourceDrafts', () => {
  it('creates every recommended source enabled, dropping a blank description', () => {
    expect(
      toSourceDrafts([
        { id: 'logs', title: 'All logs', description: 'Logs', tags: ['logs'], esql: 'FROM logs*' },
        { id: 'traces', title: 'Traces', description: ' ', tags: [], esql: 'FROM traces*' },
      ])
    ).toEqual([
      {
        draftId: 'logs',
        title: 'All logs',
        description: 'Logs',
        tags: ['logs'],
        esql: 'FROM logs*',
        enabled: true,
      },
      {
        draftId: 'traces',
        title: 'Traces',
        description: undefined,
        tags: [],
        esql: 'FROM traces*',
        enabled: true,
      },
    ]);
  });
});
