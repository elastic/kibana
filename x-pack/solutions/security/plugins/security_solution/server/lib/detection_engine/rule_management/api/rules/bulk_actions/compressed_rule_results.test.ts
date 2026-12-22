/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getQueryRuleParams } from '../../../../rule_schema/mocks';
import { getRuleMock } from '../../../../routes/__mocks__/request_responses';
import { internalRuleToAPIResponse } from '../../../logic/detection_rules_client/converters/internal_rule_to_api_response';
import { CompressedRuleResults } from './compressed_rule_results';

const createRule = (id: string) => getRuleMock(getQueryRuleParams(), { id, name: `Rule ${id}` });

const readJsonArray = async (results: CompressedRuleResults) => {
  let json = '';
  for await (const chunk of results.toJsonArray()) {
    json += chunk.toString();
  }
  return JSON.parse(json);
};

describe('CompressedRuleResults', () => {
  it('yields an empty array when no rules were added', async () => {
    const results = new CompressedRuleResults();

    expect(results.count).toEqual(0);
    expect(await readJsonArray(results)).toEqual([]);
  });

  it('yields the rules in their API response shape', async () => {
    const rules = [createRule('rule-a'), createRule('rule-b')];
    const results = new CompressedRuleResults();

    await results.add(rules);

    expect(results.count).toEqual(2);
    expect(await readJsonArray(results)).toEqual(
      JSON.parse(JSON.stringify(rules.map((rule) => internalRuleToAPIResponse(rule))))
    );
  });

  it('keeps the order of rules across several adds and slices', async () => {
    const results = new CompressedRuleResults();
    const firstBatch = Array.from({ length: 600 }, (_, index) => createRule(`first-${index}`));
    const secondBatch = Array.from({ length: 3 }, (_, index) => createRule(`second-${index}`));

    await results.add(firstBatch);
    await results.add([]);
    await results.add(secondBatch);

    const rules = await readJsonArray(results);
    expect(results.count).toEqual(603);
    expect(rules.map(({ id }: { id: string }) => id)).toEqual(
      [...firstBatch, ...secondBatch].map(({ id }) => id)
    );
  });

  it('can be read more than once', async () => {
    const results = new CompressedRuleResults();
    await results.add([createRule('rule-a')]);

    expect(await readJsonArray(results)).toEqual(await readJsonArray(results));
  });
});
