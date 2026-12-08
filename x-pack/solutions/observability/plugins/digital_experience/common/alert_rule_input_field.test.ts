/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getBreachEsqlQuery, validateEsqlQuery } from '@kbn/alerting-v2-schemas';
import {
  ALERT_RULE_INPUT_FIELD,
  buildAlertRuleInputEval,
  readAlertRuleInput,
} from './alert_rule_input_field';
import { buildAlertRuleData } from './alert_templates';
import type { CreateAlertRuleInput } from './types/alerts';

describe('alert rule input field', () => {
  it('round-trips the template input through the re-printed breach query', () => {
    const input: CreateAlertRuleInput = {
      templateId: 'error_group_spike',
      serviceName: 'shop "web"\n\t\\ prod',
      errorType: 'TypeError',
      errorGroupId: 'b'.repeat(64),
      threshold: 20,
      minSamples: 3,
      groupBy: ['page'],
      filters: { browser: [{ value: 'Chrome', exclude: false }] },
    };
    const breachQuery = getBreachEsqlQuery(buildAlertRuleData(input).query);

    expect(validateEsqlQuery(breachQuery)).toBeUndefined();
    expect(breachQuery).toContain(`DROP ${ALERT_RULE_INPUT_FIELD}`);
    expect(readAlertRuleInput(breachQuery)).toEqual(input);
  });

  it('leaves out the settings the rule form owns', () => {
    const query = buildAlertRuleInputEval({
      templateId: 'web_vital',
      serviceName: 'otel-shop',
      name: 'Custom',
      every: '5m',
      lookback: '1h',
      routingTags: ['oncall'],
      enabled: false,
    });

    expect(readAlertRuleInput(query)).toEqual({
      templateId: 'web_vital',
      serviceName: 'otel-shop',
    });
  });

  const literal = (json: string) => `FROM logs-* | EVAL ${ALERT_RULE_INPUT_FIELD} = "${json}"`;

  it.each([
    ['no settings column', 'FROM logs-* | LIMIT 1'],
    ['malformed JSON', literal('{not json')],
    ['unknown template', literal('{\\"templateId\\":\\"nope\\",\\"serviceName\\":\\"a\\"}')],
    ['missing service', literal('{\\"templateId\\":\\"web_vital\\"}')],
    [
      'invalid group-by field',
      literal(
        '{\\"templateId\\":\\"web_vital\\",\\"serviceName\\":\\"a\\",\\"groupBy\\":[\\"user\\"]}'
      ),
    ],
    [
      'non-numeric threshold',
      literal(
        '{\\"templateId\\":\\"web_vital\\",\\"serviceName\\":\\"a\\",\\"threshold\\":\\"5\\"}'
      ),
    ],
  ])('returns null for %s', (_, query) => {
    expect(readAlertRuleInput(query)).toBeNull();
  });
});
