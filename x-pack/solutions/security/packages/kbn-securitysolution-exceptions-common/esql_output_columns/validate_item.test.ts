/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEsqlOutputColumnsItemErrors } from './validate_item';
import type { ValidateEsqlOutputColumnsItemOptions } from './validate_item';
import { MAX_WILDCARD_LENGTH } from './validate_value';

const esqlItem = (
  overrides: Partial<ValidateEsqlOutputColumnsItemOptions> = {}
): ValidateEsqlOutputColumnsItemOptions => ({
  appliesTo: 'esql_output_columns',
  entries: [
    { field: 'target_host', type: 'match', value: 'dc-01' },
    { field: 'src_ip', type: 'match_any', value: ['10.0.0.1', '10.0.0.2'] },
    { field: 'user', type: 'wildcard', value: 'svc-*' },
    { field: 'score', type: 'exists' },
  ],
  listType: 'rule_default',
  osTypes: [],
  ...overrides,
});

describe('items that apply to the source documents', () => {
  it.each([undefined, null, 'source_documents' as const])(
    'accepts an item with applies_to %p, whatever its entries and list are',
    (appliesTo) => {
      expect(
        getEsqlOutputColumnsItemErrors({
          appliesTo,
          entries: [
            { field: 'host.name', type: 'match', value: 'dc-01' },
            {
              entries: [{ field: 'name', type: 'match', value: 'x' }],
              field: 'process',
              type: 'nested',
            },
            { field: 'ip', type: 'list' },
          ],
          listType: 'endpoint',
          osTypes: ['linux'],
        })
      ).toEqual([]);
    }
  );
});

describe('items that apply to the ES|QL output columns', () => {
  it('accepts a valid item in a detection or a rule_default list', () => {
    expect(getEsqlOutputColumnsItemErrors(esqlItem())).toEqual([]);
    expect(getEsqlOutputColumnsItemErrors(esqlItem({ listType: 'detection' }))).toEqual([]);
  });

  it('accepts an item when the list type is not known', () => {
    expect(getEsqlOutputColumnsItemErrors(esqlItem({ listType: undefined }))).toEqual([]);
  });

  it.each([
    'endpoint',
    'endpoint_trusted_apps',
    'endpoint_trusted_devices',
    'endpoint_events',
    'endpoint_host_isolation_exceptions',
    'endpoint_blocklists',
    'endpoint_custom_yara_signatures',
  ])('is not allowed in a %s list', (listType) => {
    const errors = getEsqlOutputColumnsItemErrors(esqlItem({ listType }));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(`the type "${listType}"`);
  });

  it('is not allowed with os_types', () => {
    expect(getEsqlOutputColumnsItemErrors(esqlItem({ osTypes: ['linux'] }))).toEqual([
      'an item that applies to "esql_output_columns" cannot have os_types',
    ]);
  });

  it('does not support value lists or nested entries', () => {
    const errors = getEsqlOutputColumnsItemErrors(
      esqlItem({
        entries: [
          { field: 'ip', type: 'list' },
          { entries: [], field: 'process', type: 'nested' },
        ],
      })
    );
    expect(errors).toEqual([
      'the entry on the field "ip" has the type "list", and only match, match_any, wildcard and exists are supported',
      'the entry on the field "process" has the type "nested", and only match, match_any, wildcard and exists are supported',
    ]);
  });

  it('does not check the values against a type, because the type of the column is only known when the rule runs', () => {
    expect(
      getEsqlOutputColumnsItemErrors(
        esqlItem({
          entries: [
            { field: 'count', type: 'match', value: 'many' },
            { field: 'addr', type: 'match_any', value: ['bogus', '10.0.0.1'] },
            { field: 'score', type: 'match', value: '1.5' },
            { field: 'name', type: 'wildcard', value: 'a\\' },
          ],
        })
      )
    ).toEqual([]);
  });

  it('accepts a wildcard of the longest length and rejects a longer one', () => {
    expect(
      getEsqlOutputColumnsItemErrors(
        esqlItem({
          entries: [{ field: 'name', type: 'wildcard', value: 'a'.repeat(MAX_WILDCARD_LENGTH) }],
        })
      )
    ).toEqual([]);
    expect(
      getEsqlOutputColumnsItemErrors(
        esqlItem({
          entries: [
            { field: 'name', type: 'wildcard', value: 'a'.repeat(MAX_WILDCARD_LENGTH + 1) },
          ],
        })
      )
    ).toEqual([
      `the entry on the field "name": a wildcard value cannot be longer than ${MAX_WILDCARD_LENGTH} characters`,
    ]);
  });
});
