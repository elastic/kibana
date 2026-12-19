/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BadRequestError } from '@kbn/securitysolution-es-utils';
import type { ValidateRuleResultFieldsItemOptions } from '@kbn/securitysolution-exceptions-common/rule_result_fields';

import { validateRuleResultFieldsItem } from './validate_item';

const esqlItem = (
  overrides: Partial<ValidateRuleResultFieldsItemOptions> = {}
): ValidateRuleResultFieldsItemOptions => ({
  appliesTo: 'rule_result_fields',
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

describe('validateRuleResultFieldsItem', () => {
  it('returns when the item is valid', () => {
    expect(() => validateRuleResultFieldsItem(esqlItem())).not.toThrow();
  });

  it('throws a bad request error that names each problem once', () => {
    const run = (): void =>
      validateRuleResultFieldsItem(
        esqlItem({
          entries: [{ field: 'c', type: 'list' }],
          listType: 'endpoint',
          osTypes: ['linux'],
        })
      );
    expect(run).toThrow(BadRequestError);
    expect(run).toThrow(/^Invalid exception item: /);
    expect(run).toThrow(/cannot have os_types/);
    expect(run).toThrow(/the type "endpoint"/);
    expect(run).toThrow(/the entry on the field "c" has the type "list"/);
  });

  it('reports at most 10 problems and counts the others', () => {
    const entries = Array.from({ length: 13 }, (_, i) => ({ field: `c${i}`, type: 'list' }));
    let message = '';
    try {
      validateRuleResultFieldsItem(esqlItem({ entries }));
    } catch (error) {
      ({ message } = error);
    }
    expect(message.match(/has the type "list"/g)).toHaveLength(10);
    expect(message).toMatch(/; and 3 more$/);
  });
});
