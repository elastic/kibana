/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EventTriggerQuotaSchema, TriggerQuotaSchema } from './trigger_quota_schema';
import { IF_CONDITION_MAX_LENGTH } from '../../../common/constants';
import { isIssueOnTemplateValue } from '../../../common/utils/template_value/template_value';
import {
  generateLightweightYamlSchema,
  generateYamlSchemaFromConnectors,
} from '../../lib/generate_yaml_schema_from_connectors';
import { WorkflowSchema } from '../../schema';

const quota = { max: 20, window: '1d' };
const workflow = {
  name: 'quota',
  triggers: [{ type: 'manual', quota }],
  steps: [{ name: 'pause', type: 'wait', with: { duration: '1s' } }],
};

describe('TriggerQuotaSchema', () => {
  it.each(['1d', '1w', '1h30m', '6h', '15m', '90s', '1m', '60s', '60000ms'])(
    'accepts %s',
    (window) => {
      expect(TriggerQuotaSchema.safeParse({ ...quota, window }).success).toBe(true);
    }
  );

  it.each(['500ms', '1s', '30s', '59999ms'])('rejects windows below one minute: %s', (window) => {
    expect(TriggerQuotaSchema.safeParse({ ...quota, window }).success).toBe(false);
  });

  it.each(['', '0m', '-1h', '7h', '13m', '24h', '1440m', '1d0h', '36h', '3d', '7d', '2w', '1M'])(
    'rejects %s',
    (window) => {
      expect(TriggerQuotaSchema.safeParse({ ...quota, window }).success).toBe(false);
    }
  );

  it.each([0, -1, 1.5, 10_001])('rejects max %s', (max) => {
    expect(TriggerQuotaSchema.safeParse({ ...quota, max }).success).toBe(false);
  });

  it('rejects a time zone override', () => {
    expect(TriggerQuotaSchema.safeParse({ ...quota, timezone: 'Europe/Rome' }).success).toBe(false);
  });

  it.each(['', ' ', 'x'.repeat(513), '{{ event.id }}', 'abc-${{ inputs.x }}', '{% if true %}'])(
    'rejects an empty, long or dynamic key',
    (key) => {
      expect(TriggerQuotaSchema.safeParse({ ...quota, key }).success).toBe(false);
    }
  );

  it('accepts KQL comparisons, wildcard values and Boolean operators', () => {
    const condition =
      'event.status: (act* or pending) and not (event.score < 10 or event.error: *)';
    expect(EventTriggerQuotaSchema.safeParse({ ...quota, condition }).success).toBe(true);
  });

  it.each([
    'active',
    'event.*: active',
    'event.score > *',
    'event.id: 1 or not event: { status: active }',
    'alert.status: active',
    'not inputs.x: 1',
    'event: active',
  ])('rejects KQL that the quota evaluator cannot evaluate: %s', (condition) => {
    expect(EventTriggerQuotaSchema.safeParse({ ...quota, condition }).success).toBe(false);
  });

  it.each(['invalid (', `event.id: ${'x'.repeat(IF_CONDITION_MAX_LENGTH)}`])(
    'rejects invalid or long KQL',
    (condition) => {
      expect(EventTriggerQuotaSchema.safeParse({ ...quota, condition }).success).toBe(false);
    }
  );
});

const customTriggers = ['cases.updated', { id: 'slack.message', requiresConnectorId: true }];
const options = { includeFormTrigger: true };
const connectorSchema = generateYamlSchemaFromConnectors([], customTriggers, false, options);
const lightweightSchema = generateLightweightYamlSchema(customTriggers, options);

describe.each([
  ['standard', WorkflowSchema],
  ['connector', connectorSchema],
  ['lightweight', lightweightSchema],
] as const)('%s workflow quota validation', (_name, schema) => {
  it('keeps quotas on all built-in triggers and lets them share a bucket', () => {
    const triggers = [
      { type: 'manual', quota },
      { type: 'alert', quota: { ...quota, key: 'manual' } },
      { type: 'scheduled', with: { every: '5m' }, quota },
      { type: 'form', title: 'Submit', quota },
    ];
    expect(schema.parse({ ...workflow, triggers })).toMatchObject({ triggers });
  });

  it.each([
    { type: 'manual', quota: { ...quota, max: 3 } },
    { type: 'alert', quota: { ...quota, key: 'manual', window: '1w' } },
  ])('reports conflicting limits on the second quota', (trigger) => {
    const result = schema.safeParse({ ...workflow, triggers: [...workflow.triggers, trigger] });
    expect(result.error?.issues).toMatchObject([{ path: ['triggers', 1, 'quota'] }]);
  });

  it.each([
    [{ type: 'manual' }, { type: 'manual', quota }],
    [{ type: 'manual', quota }, { type: 'manual' }],
    [
      { type: 'alert', quota },
      { type: 'alert', quota: { ...quota, key: 'other' } },
    ],
    [
      { type: 'scheduled', with: { every: '5m' }, quota },
      { type: 'scheduled', with: { every: '1h' }, quota: { ...quota, key: 'hourly' } },
    ],
  ])('rejects ambiguous quotas for %j and %j', (first, second) => {
    const result = schema.safeParse({ ...workflow, triggers: [first, second] });
    expect(result.error?.issues).toMatchObject([{ path: ['triggers', 1, 'quota'] }]);
  });

  it.each([
    { type: 'manual' },
    { type: 'alert' },
    { type: 'scheduled', with: { every: '5m' } },
    { type: 'form', title: 'Submit' },
  ])('rejects a quota condition on the built-in $type trigger', (trigger) => {
    const triggers = [{ ...trigger, quota: { ...quota, condition: 'event.id: 1' } }];
    const result = schema.safeParse({ ...workflow, triggers });
    expect(result.error?.issues).toMatchObject([
      { code: 'unrecognized_keys', keys: ['condition'], path: ['triggers', 0, 'quota'] },
    ]);
  });

  it('allows repeated triggers with equivalent quotas or no quotas', () => {
    const triggers = [
      { type: 'manual' },
      { type: 'manual' },
      { type: 'scheduled', with: { every: '5m' }, quota },
      { type: 'scheduled', with: { every: '1h' }, quota: { ...quota, key: 'scheduled' } },
    ];
    expect(schema.parse({ ...workflow, triggers })).toMatchObject({ triggers });
  });

  it('reports malformed triggers without throwing', () => {
    expect(schema.safeParse({ ...workflow, triggers: [null] }).success).toBe(false);
  });

  it('does not validate the deprecated workflow time zone for quotas', () => {
    const settings = { timezone: 'Bad/Zone' };
    expect(schema.safeParse({ ...workflow, settings }).success).toBe(true);
  });
});

it.each([connectorSchema, lightweightSchema])(
  'keeps and checks shared custom trigger quotas',
  (schema) => {
    const shared = { ...quota, key: 'events' };
    const triggers = [
      { type: 'cases.updated', quota: { ...shared, condition: 'event.id: 1' } },
      { type: 'slack.message', 'connector-id': 'slack', quota: shared },
      { type: 'slack.message', 'connector-id': 'other', quota },
    ];
    expect(schema.parse({ ...workflow, triggers })).toMatchObject({ triggers });
    const other = { ...triggers[1], quota: { ...shared, max: 3 } };
    expect(schema.safeParse({ ...workflow, triggers: [triggers[0], other] }).success).toBe(false);
  }
);

it.each([connectorSchema, lightweightSchema])(
  'rejects different quotas on custom triggers the engine cannot tell apart',
  (schema) => {
    const ambiguous = [
      [
        { type: 'cases.updated', quota },
        { type: 'cases.updated', quota: { ...quota, key: 'other' } },
      ],
      [
        { type: 'cases.updated', quota },
        { type: 'cases.updated', quota: { ...quota, condition: 'event.id: 1' } },
      ],
      [
        { type: 'slack.message', 'connector-id': 'slack', quota },
        { type: 'slack.message', 'connector-id': 'slack' },
      ],
    ];
    for (const triggers of ambiguous) {
      const result = schema.safeParse({ ...workflow, triggers });
      expect(result.error?.issues).toMatchObject([{ path: ['triggers', 1, 'quota'] }]);
    }
  }
);

it('keeps static quota errors when YAML validation ignores template values', () => {
  const definition = {
    ...workflow,
    triggers: [
      {
        type: 'manual',
        quota: { max: '{{ inputs.max }}', window: '{{ inputs.window }}', key: '{{ inputs.key }}' },
      },
    ],
  };
  const result = connectorSchema.safeParse(definition);
  const issues = result.error?.issues.filter((issue) => !isIssueOnTemplateValue(issue, definition));
  expect(issues?.map(({ path }) => path)).toEqual([
    ['triggers', 0, 'quota', 'max'],
    ['triggers', 0, 'quota', 'window'],
    ['triggers', 0, 'quota', 'key'],
  ]);
});
