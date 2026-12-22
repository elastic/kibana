/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { labelOf, memoryLabelOf, memoryLabelsOf } from './labels';

describe('labelOf', () => {
  it('keeps the first line, trimmed', () => {
    expect(labelOf('  Bob joined Ops  \nIn March.')).toBe('Bob joined Ops');
    expect(labelOf('\n\nBob\r\nOps')).toBe('Bob');
  });

  it('caps a long line', () => {
    expect(labelOf('a'.repeat(121))).toBe(`${'a'.repeat(120)} […]`);
    expect(labelOf('a'.repeat(120))).toBe('a'.repeat(120));
  });

  it('is undefined for empty text', () => {
    expect(labelOf(undefined)).toBeUndefined();
    expect(labelOf('  \n ')).toBeUndefined();
  });
});

describe('memoryLabelOf', () => {
  it('labels a memory with its title', () => {
    expect(
      memoryLabelOf({
        id: 'session-memory:m-1',
        title: 'Prefers email',
        updated_at: '2026-11-02T18:40:12.000Z',
      })
    ).toBe('Prefers email');
  });

  it('caps a long title, and ignores one that is not text', () => {
    expect(memoryLabelOf({ id: 'session-memory:m-1', title: 'a'.repeat(600) })).toBe(
      `${'a'.repeat(120)} […]`
    );
    expect(memoryLabelOf({ id: 'session-memory:m-1', title: 42 })).toBeUndefined();
  });

  it('labels a session turn with when it ended, never its text', () => {
    expect(
      memoryLabelOf({
        id: 'session:s-1/turn-1',
        title: 'What the user said',
        updated_at: '2026-11-02T18:40:12.000Z',
      })
    ).toBe('2026-11-02T18:40:12.000Z');
    expect(
      memoryLabelOf({ id: 'session:s-1/turn-1', title: 'What the user said' })
    ).toBeUndefined();
    expect(memoryLabelOf({ id: 'session:s-1/turn-1', updated_at: 'not a date' })).toBeUndefined();
    expect(memoryLabelOf({ id: 'session:s-1/turn-1', updated_at: 'Turn 3' })).toBeUndefined();
  });
});

describe('memoryLabelsOf', () => {
  it('maps each memory that has a label to it', () => {
    expect(
      memoryLabelsOf([
        { id: 'mem-1', title: 'A' },
        { id: 'mem-2', title: ' ' },
        { id: 'session:s-1/turn-1', updated_at: '2026-11-02T18:40:12.000Z' },
      ])
    ).toEqual(
      new Map([
        ['mem-1', 'A'],
        ['session:s-1/turn-1', '2026-11-02T18:40:12.000Z'],
      ])
    );
  });
});
