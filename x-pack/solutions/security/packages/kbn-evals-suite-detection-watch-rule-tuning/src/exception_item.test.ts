/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { exceptionMismatch, toExpectedException } from './exception_item';

const proposed = {
  exception_name: '  Build agent java  ',
  exception_entries: [
    { field: 'host.name', operator: 'is', value: 'build-agent-01' },
    { field: 'process.name', operator: 'is_one_of', values: ['java', 'javac'] },
  ],
};
const stored = [
  { field: 'host.name', type: 'match', operator: 'included', value: 'build-agent-01' },
  { field: 'process.name', type: 'match_any', operator: 'included', value: ['java', 'javac'] },
];
const item = { name: 'Build agent java', entries: stored };
const expected = toExpectedException(proposed)!;

describe('toExpectedException', () => {
  it.each([
    ['is', { value: 'a' }, { type: 'match', operator: 'included', value: 'a' }],
    ['is_not', { value: 'a' }, { type: 'match', operator: 'excluded', value: 'a' }],
    ['matches', { value: 'a*' }, { type: 'wildcard', operator: 'included', value: 'a*' }],
    ['does_not_match', { value: 'a*' }, { type: 'wildcard', operator: 'excluded', value: 'a*' }],
    ['is_one_of', { values: ['a'] }, { type: 'match_any', operator: 'included', value: ['a'] }],
    ['is_not_one_of', { values: ['a'] }, { type: 'match_any', operator: 'excluded', value: ['a'] }],
    ['exists', {}, { type: 'exists', operator: 'included' }],
    ['does_not_exist', {}, { type: 'exists', operator: 'excluded' }],
  ])('maps the "%s" operator to the stored entry', (operator, operand, entry) => {
    expect(
      toExpectedException({
        exception_name: 'n',
        exception_entries: [{ field: 'f', operator, ...operand }],
      })?.entries
    ).toEqual([{ field: 'f', ...entry }]);
  });

  it('strips the name and cuts it to 256 characters', () => {
    expect(expected.name).toBe('Build agent java');
    expect(toExpectedException({ ...proposed, exception_name: ` ${'x'.repeat(300)}` })?.name).toBe(
      'x'.repeat(256)
    );
  });

  it.each([
    ['no name', { ...proposed, exception_name: undefined }],
    ['a blank name', { ...proposed, exception_name: '   ' }],
    ['no entries', { ...proposed, exception_entries: [] }],
    [
      'an operator the workflow does not allow',
      { ...proposed, exception_entries: [{ field: 'f', operator: 'is_in_list' }] },
    ],
    [
      'an entry without its value',
      { ...proposed, exception_entries: [{ field: 'f', operator: 'is' }] },
    ],
    [
      'an entry without its values',
      { ...proposed, exception_entries: [{ field: 'f', operator: 'is_one_of', value: 'a' }] },
    ],
  ])('expects nothing from a proposal with %s', (_, proposal) => {
    expect(toExpectedException(proposal)).toBeUndefined();
  });
});

describe('exceptionMismatch', () => {
  it('accepts one item with the proposed name and entries, in any order', () => {
    expect(exceptionMismatch([item], expected)).toBeUndefined();
    expect(
      exceptionMismatch([{ ...item, entries: [...stored].reverse() }], expected)
    ).toBeUndefined();
  });

  it.each([
    ['zero items', [], '0 exception item(s)'],
    ['two items', [item, item], '2 exception item(s)'],
    ['a wrong name', [{ ...item, name: 'other' }], 'name'],
    [
      'a wrong value',
      [{ ...item, entries: [{ ...stored[0], value: 'web-01' }, stored[1]] }],
      'entries',
    ],
    [
      'a negated entry',
      [{ ...item, entries: [{ ...stored[0], operator: 'excluded' }, stored[1]] }],
      'entries',
    ],
    [
      'a different entry type',
      [{ ...item, entries: [{ ...stored[0], type: 'wildcard' }, stored[1]] }],
      'entries',
    ],
    ['an extra entry', [{ ...item, entries: [...stored, stored[0]] }], 'entries'],
    ['a missing entry', [{ ...item, entries: [stored[0]] }], 'entries'],
  ])('reports %s', (_, items, reason) => {
    expect(exceptionMismatch(items, expected)).toContain(reason);
  });
});

describe('exceptionMismatch value order', () => {
  const holding = (value: string[]) => [
    { name: item.name, entries: [stored[0], { ...stored[1], value }] },
  ];
  const ordered = { name: item.name, entries: [stored[0], stored[1]] };

  it('ignores the order of match_any values', () => {
    expect(exceptionMismatch(holding(['javac', 'java']), ordered)).toBeUndefined();
  });

  it.each([[['java']], [['java', 'java']], [['java', 'javac', 'javac']], [['java', 'jar']]])(
    'still reports %j',
    (value) => {
      expect(exceptionMismatch(holding(value), ordered)).toEqual(expect.any(String));
    }
  );
});
