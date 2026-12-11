/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toFlowChart } from './journey_flow';

describe('toFlowChart', () => {
  it('maps steps to columns, sessions to values and page kinds to default nodes', () => {
    expect(
      toFlowChart({
        nodes: [
          { id: '0:/', step: 0, kind: 'page', page: '/', sessions: 5 },
          { id: '1:other', step: 1, kind: 'other', page: '', sessions: 2 },
          { id: '1:exit', step: 1, kind: 'exit', page: '', sessions: 3 },
        ],
        links: [{ source: '0:/', target: '1:exit', sessions: 3 }],
      })
    ).toEqual({
      nodes: [
        { id: '0:/', label: '/', column: 0, value: 5, kind: 'default' },
        { id: '1:other', label: 'Other pages', column: 1, value: 2, kind: 'other' },
        { id: '1:exit', label: 'Exit', column: 1, value: 3, kind: 'exit' },
      ],
      links: [{ source: '0:/', target: '1:exit', value: 3 }],
    });
  });
});
