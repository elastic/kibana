/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { monaco } from '@kbn/code-editor';
import {
  appendIndexToJoinCommandByName,
  appendIndexToJoinCommandByPosition,
} from './append_index_to_join_command';

describe('appendIndexToJoinCommandByName', () => {
  it.each(['INNER JOIN', 'LEFT OUTER JOIN'])('skips a matching %s target', (join) => {
    const query = `ROW id = 1 | ${join} users ON id`;
    expect(appendIndexToJoinCommandByName(query, 'users', 'created')).toBe(query);
    expect(
      appendIndexToJoinCommandByName(query + ' | LOOKUP JOIN users ON id', 'users', 'created')
    ).toBe(query + ' | LOOKUP JOIN created ON id');
  });

  it('updates a nested lookup without rewriting the surrounding JOIN', () => {
    const query = 'ROW id = 1 | INNER JOIN (ROW id = 1 | LOOKUP JOIN users ON id) ON id';
    expect(appendIndexToJoinCommandByName(query, 'users', 'created')).toBe(
      query.replace('users', 'created')
    );
  });

  it('leaves ambiguous lookup targets unchanged', () => {
    const query = 'ROW id = 1 | LOOKUP JOIN users ON id | LOOKUP JOIN users ON id';
    expect(appendIndexToJoinCommandByName(query, 'users', 'created')).toBe(query);
  });

  it('uses the selected badge to disambiguate repeated lookup targets', () => {
    const query = 'ROW id = 1 | LOOKUP JOIN users ON id | LOOKUP JOIN users ON id';
    expect(
      appendIndexToJoinCommandByName(query, 'users', 'created', query.lastIndexOf('users'))
    ).toBe('ROW id = 1 | LOOKUP JOIN users ON id | LOOKUP JOIN created ON id');
  });

  it('preserves the coordinator prefix, alias and comments around the lookup target', () => {
    const query = 'ROW id = 1 | LOOKUP JOIN _coordinator:users AS u ON id /* keep */';
    expect(appendIndexToJoinCommandByName(query, 'users', 'created')).toBe(
      query.replace('users', 'created')
    );
  });

  it('replaces existing index argument', () => {
    const result = appendIndexToJoinCommandByName(
      `FROM kibana_sample_data_ecommerce
  | EVAL customer_id = TO_LONG(customer_id)
  | LOOKUP JOIN customer_data ON customer_id | LOOKUP JOIN test1123`,
      'test1123',
      'new_index'
    );
    expect(result).toBe(`FROM kibana_sample_data_ecommerce
  | EVAL customer_id = TO_LONG(customer_id)
  | LOOKUP JOIN customer_data ON customer_id | LOOKUP JOIN new_index`);
  });
});

describe('appendIndexToJoinCommandByPosition', () => {
  it.each([
    'ROW id = 1 | INNER JOIN users^ ON id | LOOKUP JOIN teams ON id',
    'ROW id = 1 | LOOKUP JOIN teams ON id | LEFT OUTER JOIN ^',
    'ROW id = 1 | INNER JOIN users ON id^',
  ])('does not redirect creation to another join in %s', (input) => {
    const query = input.replace('^', '');
    const position = { lineNumber: 1, column: input.indexOf('^') + 1 } as monaco.Position;
    expect(appendIndexToJoinCommandByPosition(query, position, 'created')).toBe(query);
  });

  it.each([
    'ROW id = 1 | LEFT OUTER JOIN (ROW id = 1 | LOOKUP JOIN ^) ON id',
    'ROW id = 1 | INNER JOIN (ROW id = 1 | LOOKUP JOIN ^ ON id) ON id',
    'ROW id = 1 | INNER JOIN users ON id | LOOKUP JOIN ^',
  ])('inserts only at the empty lookup target in %s', (input) => {
    const position = { lineNumber: 1, column: input.indexOf('^') + 1 } as monaco.Position;
    expect(appendIndexToJoinCommandByPosition(input.replace('^', ''), position, 'created')).toBe(
      input.replace('^', 'created')
    );
  });

  it('replaces a nested target at the editor cursor', () => {
    const query =
      'ROW id = 1, tag = "😀" | INNER JOIN (ROW id = 1 | LOOKUP JOIN users ON id) ON id';
    const position = { lineNumber: 1, column: query.indexOf('users') + 2 } as monaco.Position;
    expect(appendIndexToJoinCommandByPosition(query, position, 'created')).toBe(
      query.replace('users', 'created')
    );
  });

  it('should append an index name to the join command', () => {
    const result = appendIndexToJoinCommandByPosition(
      'FROM kibana_sample_data_logs | LOOKUP JOIN  | LIMIT 10',
      { lineNumber: 1, column: 44 } as monaco.Position,
      'new_index'
    );
    expect(result).toBe('FROM kibana_sample_data_logs | LOOKUP JOIN new_index | LIMIT 10');
  });

  it('should append an index name to the join command in a multi-line query', () => {
    const result = appendIndexToJoinCommandByPosition(
      `FROM kibana_sample_data_logs
  | LOOKUP JOIN\u0020
  | LIMIT 10`,
      { lineNumber: 2, column: 17 } as monaco.Position,
      'new_index'
    );
    expect(result).toBe(`FROM kibana_sample_data_logs
  | LOOKUP JOIN new_index
  | LIMIT 10`);
  });

  it('should append an index name to the correct join command', () => {
    const result = appendIndexToJoinCommandByPosition(
      'FROM kibana_sample_data_logs | LOOKUP JOIN new_index ON some_field | LOOKUP JOIN  | LIMIT 10',
      { lineNumber: 1, column: 82 } as monaco.Position,
      'another_index'
    );
    expect(result).toBe(
      'FROM kibana_sample_data_logs | LOOKUP JOIN new_index ON some_field | LOOKUP JOIN another_index | LIMIT 10'
    );
  });

  it('should not append an index name if an index argument with the same name is already present', () => {
    const result = appendIndexToJoinCommandByPosition(
      'FROM kibana_sample_data_logs | LOOKUP JOIN new_index | LIMIT 10',
      { lineNumber: 1, column: 53 } as monaco.Position,
      'new_index'
    );
    expect(result).toBe('FROM kibana_sample_data_logs | LOOKUP JOIN new_index | LIMIT 10');
  });

  it('should replace the existing index argument', () => {
    const result = appendIndexToJoinCommandByPosition(
      'FROM kibana_sample_data_logs | LOOKUP JOIN new_index | LIMIT 10',
      { lineNumber: 1, column: 53 } as monaco.Position,
      'new_index_2'
    );
    expect(result).toBe('FROM kibana_sample_data_logs | LOOKUP JOIN new_index_2 | LIMIT 10');
  });
});
