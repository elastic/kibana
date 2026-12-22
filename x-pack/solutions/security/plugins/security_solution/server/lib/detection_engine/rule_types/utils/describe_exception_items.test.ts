/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntriesArray, Entry } from '@kbn/securitysolution-io-ts-list-types';
import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';

import { describeCondition, writeExceptionItems } from './describe_exception_items';

const match = (field: string, value: string, operator: 'included' | 'excluded' = 'included') =>
  ({ field, operator, type: 'match', value }) as Entry;

const itemOf = (entries: Entry[], id = 'a') =>
  getExceptionListItemSchemaMock({
    item_id: id,
    name: `Name of ${id}`,
    list_id: 'list-1',
    entries: entries as EntriesArray,
  });

describe('describeCondition', () => {
  it.each([
    [match('risk', 'low'), 'risk is "low"'],
    [match('risk', 'low', 'excluded'), 'risk is not "low"'],
    [
      { field: 'risk', operator: 'included', type: 'match_any', value: ['a', 'b'] } as Entry,
      'risk is one of ["a", "b"]',
    ],
    [
      { field: 'risk', operator: 'excluded', type: 'match_any', value: ['a'] } as Entry,
      'risk is not one of ["a"]',
    ],
    [
      { field: 'name', operator: 'included', type: 'wildcard', value: 'a*' } as Entry,
      'name matches "a*"',
    ],
    [
      { field: 'name', operator: 'excluded', type: 'wildcard', value: 'a*' } as Entry,
      'name does not match "a*"',
    ],
    [{ field: 'risk', operator: 'included', type: 'exists' } as Entry, 'risk exists'],
    [{ field: 'risk', operator: 'excluded', type: 'exists' } as Entry, 'risk does not exist'],
    [
      {
        field: 'host',
        operator: 'included',
        type: 'list',
        list: { id: 'my-list', type: 'keyword' },
      } as Entry,
      'host is in the value list "my-list"',
    ],
    [
      { field: 'user', type: 'nested', entries: [match('id', 'a')] } as unknown as Entry,
      'user has nested conditions',
    ],
  ])('writes %j as %s', (entry, text) => {
    expect(describeCondition(entry)).toBe(text);
  });

  it('shows the first 10 values of an "is one of" condition and counts the others', () => {
    const value = Array.from({ length: 12 }, (_, i) => `v${i}`);

    expect(
      describeCondition({ field: 'f', operator: 'included', type: 'match_any', value } as Entry)
    ).toBe(
      `f is one of [${value
        .slice(0, 10)
        .map((v) => `"${v}"`)
        .join(', ')}, and 2 more]`
    );
  });

  it('cuts a value of more than 100 characters', () => {
    const text = describeCondition(match('f', 'a'.repeat(500)));

    expect(text.length).toBeLessThan(120);
    expect(text).toContain('...');
  });
});

describe('writeExceptionItems', () => {
  it('returns no message for no items', () => {
    expect(writeExceptionItems({ header: 'Header', items: [] })).toBeUndefined();
  });

  it('writes the header, the items in paragraphs and the footer', () => {
    expect(
      writeExceptionItems({
        header: 'Header:',
        items: [{ item: itemOf([match('a', '1')], 'one') }, { item: itemOf([], 'two') }],
        footer: 'Footer.',
      })
    ).toBe(
      [
        'Header:',
        '',
        '- "Name of one" (Item ID: one, List ID: list-1):',
        '  a is "1"',
        '',
        '- "Name of two" (Item ID: two, List ID: list-1)',
        '',
        'Footer.',
      ].join('\n')
    );
  });

  it('puts a note after its condition, and the notes of an item after its conditions', () => {
    const entries = [match('a', '1'), match('b', '2')];
    const item = itemOf(entries);

    expect(
      writeExceptionItems({
        header: 'H',
        items: [
          {
            item,
            entryNotes: new Map([[item.entries[1], ['It is wrong.', 'Fix it.']]]),
            itemNotes: ['The item has a problem.'],
          },
        ],
      })?.split('\n')
    ).toEqual([
      'H',
      '',
      '- "Name of a" (Item ID: a, List ID: list-1):',
      '  a is "1"',
      '  b is "2": It is wrong. Fix it.',
      '  The item has a problem.',
    ]);
  });

  it('shows only the conditions in `entries` when they are given', () => {
    const item = itemOf([match('a', '1'), match('b', '2')]);

    const message = writeExceptionItems({
      header: 'H',
      items: [{ item, entries: [item.entries[1]] }],
    });

    expect(message).toContain('b is "2"');
    expect(message).not.toContain('a is "1"');
  });

  it('shows the first 10 conditions of an item, with the ones that have a note first, and counts the others', () => {
    const entries = Array.from({ length: 13 }, (_, i) => match(`f${i}`, 'x'));
    const item = itemOf(entries);

    const lines = writeExceptionItems({
      header: 'H',
      items: [{ item, entryNotes: new Map([[item.entries[12], ['Problem.']]]) }],
    })?.split('\n');

    expect(lines).toContain('  f12 is "x": Problem.');
    expect(lines).toContain('  f8 is "x"');
    expect(lines).not.toContain('  f9 is "x"');
    expect(lines?.slice(-1)).toEqual(['  And 3 more conditions.']);
    expect(lines?.indexOf('  f8 is "x"')).toBeLessThan(
      lines?.indexOf('  f12 is "x": Problem.') ?? 0
    );
  });

  it('counts a single other condition as 1 more condition', () => {
    const item = itemOf(Array.from({ length: 11 }, (_, i) => match(`f${i}`, 'x')));

    const lines = writeExceptionItems({ header: 'H', items: [{ item }] })?.split('\n');

    expect(lines?.slice(-1)).toEqual(['  And 1 more condition.']);
  });

  it('writes a long note on the line of its condition, without a break', () => {
    const item = itemOf([match('field', 'x')]);

    const lines = writeExceptionItems({
      header: 'H',
      items: [
        {
          item,
          entryNotes: new Map([
            [item.entries[0], ['one two three four five six seven eight nine ten eleven twelve']],
          ]),
        },
      ],
    })?.split('\n');

    expect(lines?.slice(3)).toEqual([
      '  field is "x": one two three four five six seven eight nine ten eleven twelve',
    ]);
  });

  it('cuts a message of more than 10240 characters', () => {
    const item = itemOf([match('f', 'x')]);

    const message = writeExceptionItems({
      header: 'H',
      items: [{ item, itemNotes: ['word '.repeat(5000)] }],
    });

    expect(message?.length).toBeLessThanOrEqual(10240);
  });
});
