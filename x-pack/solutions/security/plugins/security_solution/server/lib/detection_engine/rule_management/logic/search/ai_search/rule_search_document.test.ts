/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getRuleMock } from '../../../../routes/__mocks__/request_responses';
import { getMlRuleParams, getQueryRuleParams } from '../../../../rule_schema/mocks';
import { buildRuleSearchDocument, RULE_SEARCH_FORMAT_VERSION } from './rule_search_document';

describe('buildRuleSearchDocument', () => {
  it('builds the document of a rule with its search text', () => {
    const rule = getRuleMock(
      getQueryRuleParams({
        relatedIntegrations: [{ package: 'endpoint', version: '^8.0.0' }],
        index: ['logs-endpoint.events.*'],
      }),
      { updatedAt: new Date('2026-12-01') }
    );

    expect(buildRuleSearchDocument('space-a', rule)).toEqual({
      type: 'rule',
      space_id: 'space-a',
      rule_uuid: rule.id,
      rule_id: rule.params.ruleId,
      source_updated_at: '2026-12-01T00:00:00.000Z',
      format_version: RULE_SEARCH_FORMAT_VERSION,
      text: [
        rule.name,
        rule.params.description,
        'MITRE ATT&CK: test tactic, test technique, test subtechnique',
        'Integrations: endpoint',
        'Index patterns: logs-endpoint.events.*',
      ].join('\n'),
      text_hash: expect.any(String),
    });
  });

  it('uses only the name and description for an ML rule without threats or integrations', () => {
    const rule = getRuleMock(getMlRuleParams({ threat: [], relatedIntegrations: undefined }));

    expect(buildRuleSearchDocument('space-a', rule).text).toBe(
      `${rule.name}\n${rule.params.description}`
    );
  });

  it('changes the text hash only when the text changes', () => {
    const rule = getRuleMock(getQueryRuleParams());
    const changed = getRuleMock(getQueryRuleParams({ description: 'Other access' }));
    const { text_hash: hash } = buildRuleSearchDocument('space-a', rule);

    expect(buildRuleSearchDocument('space-a', { ...rule, updatedAt: new Date(0) }).text_hash).toBe(
      hash
    );
    expect(buildRuleSearchDocument('space-a', changed).text_hash).not.toBe(hash);
  });
});
