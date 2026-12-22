/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Entry, EntriesArray } from '@kbn/securitysolution-io-ts-list-types';
import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';

import { buildUnsupportedFunctionWarning } from './build_unsupported_function_warning';
import type { EndStageFunction, ExceptionFunctionUsage } from './types';

const HEADER =
  'The rule skipped the cluster "remote819". It does not support functions that Kibana needs for these exceptions on computed columns:';
const FOOTER = 'Upgrade the cluster, or remove or change these exceptions.';

const item = (itemId: string, entries: Entry[], listId = 'trusted-hosts') =>
  getExceptionListItemSchemaMock({
    item_id: itemId,
    name: `name of ${itemId}`,
    list_id: listId,
    entries: entries as EntriesArray,
  });

const usageOf = (
  fn: EndStageFunction,
  source: ReturnType<typeof item>,
  entryIndex = 0
): ExceptionFunctionUsage => ({ function: fn, entry: source.entries[entryIndex], item: source });

const match = (field: string, operator: 'included' | 'excluded' = 'included'): Entry => ({
  field,
  operator,
  type: 'match',
  value: 'low',
});

describe('buildUnsupportedFunctionWarning', () => {
  it('shows the item with its ids, its conditions by value, and the function that a condition needs', () => {
    const scanner = item('known-scanner', [match('host_risk'), match('user_risk')]);

    expect(
      buildUnsupportedFunctionWarning({
        cluster: 'remote819',
        functions: ['MV_CONTAINS'],
        usages: [usageOf('MV_CONTAINS', scanner)],
      })
    ).toBe(
      [
        HEADER,
        '',
        '- "name of known-scanner" (Item ID: known-scanner, List ID: trusted-hosts):',
        '  host_risk is "low": needs MV_CONTAINS.',
        '  user_risk is "low"',
        '',
        FOOTER,
      ].join('\n')
    );
  });

  it('joins the functions that one condition needs', () => {
    const lab = item('lab-hosts', [
      { field: 'src', operator: 'included', type: 'match_any', value: ['10.0.0.1', '10.0.0.0/8'] },
    ]);

    const warning = buildUnsupportedFunctionWarning({
      cluster: 'remote819',
      functions: ['MV_INTERSECTS', 'MV_IN_RANGE'],
      usages: [usageOf('MV_INTERSECTS', lab), usageOf('MV_IN_RANGE', lab)],
    });

    expect(warning).toContain(
      '  src is one of ["10.0.0.1", "10.0.0.0/8"]: needs MV_INTERSECTS and MV_IN_RANGE.'
    );
  });

  it('shows the items of several functions in one list, each with the function of its conditions', () => {
    const scanner = item('known-scanner', [match('host_risk')]);
    const service = item(
      'service-accounts',
      [{ field: 'user_name', operator: 'included', type: 'wildcard', value: 'svc-*' }],
      'svc'
    );

    const warning = buildUnsupportedFunctionWarning({
      cluster: 'remote819',
      functions: ['MV_CONTAINS', 'MV_LIKE'],
      usages: [usageOf('MV_CONTAINS', scanner), usageOf('MV_LIKE', service)],
    });

    expect(warning).toContain('  host_risk is "low": needs MV_CONTAINS.');
    expect(warning).toContain(
      '- "name of service-accounts" (Item ID: service-accounts, List ID: svc):'
    );
    expect(warning).toContain('  user_name matches "svc-*": needs MV_LIKE.');
  });

  it.each([
    ['included', 'is'],
    ['excluded', 'is not'],
  ] as const)('writes the operator of a "%s" condition as "%s"', (operator, text) => {
    const source = item('a', [match('host_risk', operator)]);

    const warning = buildUnsupportedFunctionWarning({
      cluster: 'remote',
      functions: ['MV_CONTAINS'],
      usages: [usageOf('MV_CONTAINS', source)],
    });

    expect(warning).toContain(`  host_risk ${text} "low": needs MV_CONTAINS.`);
  });

  it('shows an item once when it has the same condition twice', () => {
    const source = item('a', [match('host_risk')]);

    const warning = buildUnsupportedFunctionWarning({
      cluster: 'remote',
      functions: ['MV_CONTAINS'],
      usages: [usageOf('MV_CONTAINS', source), usageOf('MV_CONTAINS', source)],
    });

    expect(warning.match(/- "name of a"/g)).toHaveLength(1);
    expect(warning.match(/needs MV_CONTAINS\./g)).toHaveLength(1);
  });

  it('shows two items with the same item id in different lists separately', () => {
    const warning = buildUnsupportedFunctionWarning({
      cluster: 'remote',
      functions: ['MV_CONTAINS'],
      usages: [
        usageOf('MV_CONTAINS', item('same', [match('host_risk')], 'list-a')),
        usageOf('MV_CONTAINS', item('same', [match('host_risk')], 'list-b')),
      ],
    });

    expect(warning).toContain('List ID: list-a');
    expect(warning).toContain('List ID: list-b');
  });

  it('shows the first 5 items and counts the others', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

    const warning = buildUnsupportedFunctionWarning({
      cluster: 'remote',
      functions: ['MV_CONTAINS'],
      usages: ids.map((id) => usageOf('MV_CONTAINS', item(id, [match('host_risk')]))),
    });

    expect(warning).toContain('Item ID: e,');
    expect(warning).not.toContain('Item ID: f,');
    expect(warning).toContain(`And 2 more exception items.\n\n${FOOTER}`);
  });
});
