/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildProcessListResultFields } from './process_list_result_fields';

const ids = { actionId: 'action-1', endpointId: 'a' };
const entry = { pid: '42', user: 'user', command: 'cmd' };
const map = (entries: object[], cap = 10) =>
  buildProcessListResultFields(cap)(
    { entries },
    { ...ids, status: 'success', budget: { remainingBytes: 100000 } }
  );
describe('process list result fields', () => {
  it.each([5, 10, 15])('caps %s entries in host order', (count) => {
    const entries = Array.from({ length: count }, (_, pid) => ({ ...entry, pid: String(pid) }));
    expect(map(entries)).toEqual({ process_count: count, processes: entries.slice(0, 10) });
  });
  it.each(['failed', 'pending', 'dropped'] as const)('omits fields for %s', (status) => {
    expect(
      buildProcessListResultFields(10)(
        { entries: [entry] },
        { ...ids, status, budget: { remainingBytes: 1000 } }
      )
    ).toEqual({});
  });
  it.each([null, {}, { entries: 'bad' }])('ignores missing entries %j', (content) => {
    expect(
      buildProcessListResultFields(10)(content, {
        ...ids,
        status: 'success',
        budget: { remainingBytes: 1000 },
      })
    ).toEqual({});
  });
  it('normalises and skips malformed entries without consuming a slot', () => {
    expect(
      map(
        [
          {},
          { pid: '' },
          { pid: 1.5 },
          { pid: 'x'.repeat(33) },
          { pid: Number.MAX_SAFE_INTEGER + 1 },
          { pid: 42, user: 'u'.repeat(300), command: 'c'.repeat(2000), entity_id: 'e'.repeat(300) },
          { pid: '0', entity_id: 'ok' },
          { pid: 'last', entity_id: '' },
        ],
        3
      )
    ).toEqual({
      process_count: 8,
      processes: [
        { pid: '42', user: 'u'.repeat(256), command: 'c'.repeat(1024) },
        { pid: '0', user: '', command: '', entity_id: 'ok' },
        { pid: 'last', user: '', command: '' },
      ],
    });
  });
  it('charges UTF-8 bytes and exhausts one budget across three hosts', () => {
    const process = { ...entry, command: '😀' };
    const cost = Buffer.byteLength(JSON.stringify(process), 'utf8') + 1;
    const budget = { remainingBytes: cost * 3 };
    const mapper = buildProcessListResultFields(10);
    const context = { ...ids, status: 'success' as const, budget };
    expect(mapper({ entries: [process, process] }, context)).toEqual({
      process_count: 2,
      processes: [process, process],
    });
    expect(mapper({ entries: [process, process] }, context)).toEqual({
      process_count: 2,
      processes: [process],
      processes_truncated: true,
    });
    expect(budget.remainingBytes).toBe(0);
    expect(mapper({ entries: [process] }, context)).toEqual({
      process_count: 1,
      processes: [],
      processes_truncated: true,
    });
    expect(mapper({ entries: [{}] }, context)).toEqual({ process_count: 1, processes: [] });
  });
});
