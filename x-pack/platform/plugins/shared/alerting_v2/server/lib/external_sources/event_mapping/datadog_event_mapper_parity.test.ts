/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { createWorkflowLiquidEngine } from '@kbn/workflows';
import {
  DATADOG_ALERT_TRANSLATION_WORKFLOW_ID,
  getManagedWorkflowDefinition,
} from '@kbn/workflows/managed';
import { datadogEventMapper } from './datadog_event_mapper';

/**
 * The managed workflow `system-datadog-alert-translation` stays installed next to the bus
 * subscriber, so both should write the same alert event for the same Datadog webhook body,
 * except for the fingerprint: the bus path prefixes it with the external source id, so its
 * series stay apart from the workflow's and from other external sources'.
 * This renders the step input of the workflow through Liquid and compares it with the mapper.
 *
 * Remove this test together with the managed workflow: it only guards the period in which both
 * paths exist.
 */
const EXTERNAL_SOURCE_ID = 'source-1';

const engine = createWorkflowLiquidEngine({ strictFilters: true, strictVariables: false });

const renderTemplates = (value: unknown, context: Record<string, unknown>): unknown => {
  if (typeof value === 'string') {
    return engine.parseAndRenderSync(value, context);
  }
  if (Array.isArray(value)) {
    return value.map((item) => renderTemplates(item, context));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, renderTemplates(item, context)])
    );
  }
  return value;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const getWorkflowStepInput = (body: Record<string, unknown>): Record<string, unknown> => {
  const definition = getManagedWorkflowDefinition(DATADOG_ALERT_TRANSLATION_WORKFLOW_ID);
  const yaml = definition?.yaml;
  if (yaml === undefined) {
    throw new Error('The Datadog alert translation managed workflow has no static YAML.');
  }
  const { steps } = parse(yaml);
  const input = renderTemplates(steps[0].with, { event: { body } });
  if (!isRecord(input)) {
    throw new Error('The Datadog alert translation step input is not an object.');
  }
  return input;
};

const baseBody = {
  id: '1234567890',
  title: '[Triggered on {host:web-1}] CPU is high',
  message: 'CPU above 90%',
  url: 'https://app.datadoghq.com/monitors/42',
  severity: 'P2',
  tags: 'env:prod,team:sre',
  alert_type: 'error',
  alert_query: 'avg(last_5m):avg:system.cpu.user{*} > 90',
  event_type: 'query_alert_monitor',
  alert_transition: 'Triggered',
  monitor_id: '42',
  scopes: 'host:web-1',
};

describe('datadogEventMapper parity with the datadog_alert_translation managed workflow', () => {
  it.each([
    ['a triggered monitor', baseBody],
    ['a recovered monitor', { ...baseBody, alert_transition: 'Recovered' }],
    ['a monitor recovered from warn', { ...baseBody, alert_transition: 'Recovered from Warn' }],
    ['a warn transition', { ...baseBody, alert_transition: 'Warn' }],
    ['a lowercase recovered transition', { ...baseBody, alert_transition: 'recovered' }],
    ['a body with only the identity', { monitor_id: '42', scopes: 'host:web-1' }],
    ['a body with an empty transition', { ...baseBody, alert_transition: '' }],
    ['numeric ids', { ...baseBody, monitor_id: 42, id: 7 }],
    ['boolean and null fields', { ...baseBody, message: true, severity: null }],
    ['an empty monitor id', { ...baseBody, monitor_id: '' }],
  ])('writes the same alert event for %s', (_name, body) => {
    const mapped = datadogEventMapper.toAlert({ body }, { externalSourceId: EXTERNAL_SOURCE_ID });
    const workflowInput = getWorkflowStepInput(body);

    expect(mapped.ok).toBe(true);
    expect(mapped.ok && mapped.event).toEqual({
      ...workflowInput,
      fingerprint: `${EXTERNAL_SOURCE_ID}:${String(workflowInput.fingerprint)}`,
    });
  });

  // Known difference, accepted: the workflow's Liquid output joins an array without a separator,
  // the mapper joins it with a comma. Datadog sends these fields as strings, so only a
  // malformed body is affected. The expectations below pin both sides of the difference.
  it('joins array values with a comma where the workflow joins them with no separator', () => {
    const body = { ...baseBody, scopes: ['host:a', 'host:b'], tags: ['a', 'b'] };

    const mapped = datadogEventMapper.toAlert({ body }, { externalSourceId: EXTERNAL_SOURCE_ID });
    const workflowInput = getWorkflowStepInput(body);

    expect(workflowInput).toMatchObject({
      fingerprint: '42:host:ahost:b',
      data: { scopes: 'host:ahost:b', tags: 'ab' },
    });
    expect(mapped.ok && mapped.event).toMatchObject({
      fingerprint: `${EXTERNAL_SOURCE_ID}:42:host:a,host:b`,
      data: { scopes: 'host:a,host:b', tags: 'a,b' },
    });
  });
});
