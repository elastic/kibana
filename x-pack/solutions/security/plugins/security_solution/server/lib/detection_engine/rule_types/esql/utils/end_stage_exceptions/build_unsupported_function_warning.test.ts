/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ListOperatorTypeEnum } from '@kbn/securitysolution-io-ts-list-types';

import { buildUnsupportedFunctionWarning } from './build_unsupported_function_warning';
import type { EndStageFunction, ExceptionFunctionUsage } from './types';

const usage = (
  fn: EndStageFunction,
  itemId: string,
  field: string,
  entryType = ListOperatorTypeEnum.MATCH,
  excluded = false,
  listId = 'trusted-hosts'
): ExceptionFunctionUsage => ({
  function: fn,
  field,
  entryType,
  excluded,
  itemName: `name of ${itemId}`,
  itemId,
  listId,
});

describe('buildUnsupportedFunctionWarning', () => {
  it('names the function, the item with its ids and the entry with its operator, but not its value', () => {
    expect(
      buildUnsupportedFunctionWarning({
        cluster: 'remote819',
        functions: ['MV_CONTAINS'],
        usages: [usage('MV_CONTAINS', 'known-scanner', 'host_risk')],
      })
    ).toBe(
      [
        'The cluster "remote819" does not support MV_CONTAINS, which Kibana uses to apply these exceptions on computed columns:',
        '- item "name of known-scanner" (item_id: known-scanner, list_id: trusted-hosts): host_risk is',
        'Upgrade the cluster, or remove or change these exceptions.',
      ].join('\n')
    );
  });

  it('groups the items by function, with the entries of an item on one line', () => {
    expect(
      buildUnsupportedFunctionWarning({
        cluster: 'remote819',
        functions: ['MV_INTERSECTS', 'MV_LIKE'],
        usages: [
          usage('MV_INTERSECTS', 'known-scanner', 'host_risk', ListOperatorTypeEnum.MATCH_ANY),
          usage('MV_INTERSECTS', 'lab-hosts', 'host_risk', ListOperatorTypeEnum.MATCH_ANY),
          usage('MV_INTERSECTS', 'lab-hosts', 'user_name', ListOperatorTypeEnum.MATCH_ANY),
          usage(
            'MV_LIKE',
            'service-accounts',
            'user_name',
            ListOperatorTypeEnum.WILDCARD,
            false,
            'svc'
          ),
        ],
      })
    ).toBe(
      [
        'The cluster "remote819" does not support these functions, which Kibana uses to apply exceptions on computed columns:',
        'MV_INTERSECTS',
        '- item "name of known-scanner" (item_id: known-scanner, list_id: trusted-hosts): host_risk is one of',
        '- item "name of lab-hosts" (item_id: lab-hosts, list_id: trusted-hosts): host_risk is one of, user_name is one of',
        'MV_LIKE',
        '- item "name of service-accounts" (item_id: service-accounts, list_id: svc): user_name matches',
        'Upgrade the cluster, or remove or change these exceptions.',
      ].join('\n')
    );
  });

  it.each([
    [ListOperatorTypeEnum.MATCH, false, 'is'],
    [ListOperatorTypeEnum.MATCH, true, 'is not'],
    [ListOperatorTypeEnum.MATCH_ANY, false, 'is one of'],
    [ListOperatorTypeEnum.MATCH_ANY, true, 'is not one of'],
    [ListOperatorTypeEnum.WILDCARD, false, 'matches'],
    [ListOperatorTypeEnum.WILDCARD, true, 'does not match'],
  ])(
    'writes the operator of an entry of type %s (excluded: %s) as "%s"',
    (type, excluded, text) => {
      const warning = buildUnsupportedFunctionWarning({
        cluster: 'remote',
        functions: ['MV_CONTAINS'],
        usages: [usage('MV_CONTAINS', 'a', 'host_risk', type, excluded)],
      });

      expect(warning).toContain(`: host_risk ${text}\n`);
    }
  );

  it('names an item once, with each entry once, when it has the same entry twice', () => {
    const warning = buildUnsupportedFunctionWarning({
      cluster: 'remote',
      functions: ['MV_CONTAINS'],
      usages: [usage('MV_CONTAINS', 'a', 'host_risk'), usage('MV_CONTAINS', 'a', 'host_risk')],
    });

    expect(warning.match(/item "/g)).toHaveLength(1);
    expect(warning).toContain(': host_risk is\n');
  });

  it('names two items with the same item_id in different lists separately', () => {
    const warning = buildUnsupportedFunctionWarning({
      cluster: 'remote',
      functions: ['MV_CONTAINS'],
      usages: [
        usage('MV_CONTAINS', 'same', 'host_risk', ListOperatorTypeEnum.MATCH, false, 'list-a'),
        usage('MV_CONTAINS', 'same', 'host_risk', ListOperatorTypeEnum.MATCH, false, 'list-b'),
      ],
    });

    expect(warning).toContain('list_id: list-a');
    expect(warning).toContain('list_id: list-b');
  });

  it('names the first 5 items of a function and counts the others', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

    const warning = buildUnsupportedFunctionWarning({
      cluster: 'remote',
      functions: ['MV_CONTAINS'],
      usages: ids.map((id) => usage('MV_CONTAINS', id, 'host_risk')),
    });

    expect(warning.match(/item "/g)).toHaveLength(5);
    expect(warning).toContain('item_id: e,');
    expect(warning).not.toContain('item_id: f,');
    expect(warning).toContain('and 2 more items\nUpgrade the cluster');
  });

  it('does not count the items of another function in the cap', () => {
    const warning = buildUnsupportedFunctionWarning({
      cluster: 'remote',
      functions: ['MV_CONTAINS', 'MV_LIKE'],
      usages: [
        ...['a', 'b', 'c', 'd', 'e'].map((id) => usage('MV_CONTAINS', id, 'host_risk')),
        usage('MV_LIKE', 'z', 'name', ListOperatorTypeEnum.WILDCARD),
      ],
    });

    expect(warning).not.toContain('more items');
    expect(warning).toContain('item_id: z,');
  });
});
