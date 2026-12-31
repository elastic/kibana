/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createAutomationFormValues,
  createTriggerFormValues,
  type TriggerFormValues,
} from './automation_form_values';
import {
  canSaveAutomation,
  getInstructionsError,
  getSaveBlocker,
  isTriggerValid,
  isValidDailyLimit,
} from './validation';
import type { CatalogRule } from '../../../../data/rules/use_rule_catalog';

const everyTrigger = (overrides: Partial<Extract<TriggerFormValues, { kind: 'every' }>> = {}) => ({
  ...(createTriggerFormValues('every') as Extract<TriggerFormValues, { kind: 'every' }>),
  ...overrides,
});

describe('automation validation', () => {
  const catalog: CatalogRule[] = [
    { name: 'CPU', tags: ['prod'], family: 'classic' },
    { name: 'Checkout', tags: ['prod'], family: 'universal' },
    { name: 'Shared name', tags: [], family: 'classic' },
    { name: 'Shared name', tags: [], family: 'universal' },
  ];
  type AlertTrigger = Extract<TriggerFormValues, { kind: 'alert' }>;

  it.each<{ name: string; selection: Partial<AlertTrigger>; compatible: boolean }>([
    { name: 'any rule and source', selection: {}, compatible: true },
    { name: 'universal rule', selection: { ruleNames: ['Checkout'] }, compatible: false },
    { name: 'classic rule', selection: { ruleNames: ['CPU'] }, compatible: true },
    { name: 'mixed rules', selection: { ruleNames: ['CPU', 'Checkout'] }, compatible: true },
    { name: 'ambiguous rule name', selection: { ruleNames: ['Shared name'] }, compatible: true },
    { name: 'unknown rule', selection: { ruleNames: ['Deleted'] }, compatible: true },
    { name: 'dynamic tag', selection: { ruleTags: ['prod'] }, compatible: true },
    { name: 'legacy pattern', selection: { ruleNamePattern: 'Checkout' }, compatible: true },
    { name: 'universal source', selection: { alertSources: ['internal'] }, compatible: false },
    { name: 'external source', selection: { alertSources: ['pagerduty'] }, compatible: false },
    {
      name: 'mixed sources',
      selection: { alertSources: ['classic', 'internal'] },
      compatible: true,
    },
    {
      name: 'excluded classic source',
      selection: { alertSources: ['classic'], alertSourceMode: 'exclude' },
      compatible: false,
    },
    {
      name: 'excluded universal source',
      selection: { alertSources: ['internal'], alertSourceMode: 'exclude' },
      compatible: true,
    },
  ])('validates classic-only severities for $name', ({ selection, compatible }) => {
    const trigger: AlertTrigger = {
      kind: 'alert',
      ruleNames: [],
      ruleTags: [],
      ruleNamePattern: '',
      alertSources: [],
      alertSourceMode: 'include',
      ruleTypeIds: [],
      actionGroups: [],
      messageFilter: '',
      messageFilterRegex: false,
      severities: ['major', 'warning'],
      ...selection,
    };
    const values = { ...createAutomationFormValues(), trigger };
    expect(canSaveAutomation(values, catalog)).toBe(compatible);
    if (!compatible) expect(getSaveBlocker(values, catalog)).toContain('Major and Warning');
    expect(
      canSaveAutomation({ ...values, trigger: { ...trigger, severities: ['high'] } }, catalog)
    ).toBe(true);
    expect(canSaveAutomation({ ...values, trigger: { ...trigger, severities: [] } }, catalog)).toBe(
      true
    );
  });

  it('retains severity choices when rule metadata is unavailable', () => {
    const trigger = {
      ...createTriggerFormValues('alert'),
      ruleNames: ['Checkout'],
      severities: ['major'],
    } as AlertTrigger;
    expect(canSaveAutomation({ ...createAutomationFormValues(), trigger })).toBe(true);
  });

  it.each([
    ['1', true],
    ['50', true],
    ['', false],
    ['unlimited', true],
    ['0', false],
    ['51', false],
    ['1.5', false],
  ])('validates daily limit %s', (value, expected) => {
    expect(isValidDailyLimit(value)).toBe(expected);
  });

  it('validates triggers', () => {
    expect(isTriggerValid(undefined)).toBe(false);
    expect(isTriggerValid(createTriggerFormValues('alert'))).toBe(true);
    expect(isTriggerValid(everyTrigger({ unit: 'week', daysOfWeek: [] }))).toBe(false);
  });

  it('requires the hourly window to start before it ends', () => {
    const window = (startTime: string, endTime: string) =>
      everyTrigger({ unit: 'hour', betweenHours: true, startTime, endTime });
    expect(isTriggerValid(window('09:00', '17:00'))).toBe(true);
    expect(isTriggerValid(window('17:00', '09:00'))).toBe(false);
    expect(isTriggerValid(window('09:00', '09:00'))).toBe(false);
  });

  describe('getSaveBlocker', () => {
    const values = createAutomationFormValues();

    it('keeps scheduled saves enabled while reporting missing instructions for submit validation', () => {
      const trigger = createTriggerFormValues('every');
      const scheduled = { ...values, trigger };
      expect(canSaveAutomation(scheduled)).toBe(true);
      expect(getSaveBlocker(scheduled)).toBeUndefined();
      expect(getInstructionsError('', trigger)).toBe(
        'Add instructions describing what this scheduled automation should investigate.'
      );
      expect(canSaveAutomation({ ...scheduled, instructions: 'Review checkout health.' })).toBe(
        true
      );
      expect(canSaveAutomation({ ...scheduled, instructions: 'x'.repeat(10001) })).toBe(false);
    });

    it('blocks rule type, action group and reason filters when Kibana rule alerts are excluded', () => {
      const trigger = {
        ...(createTriggerFormValues('alert') as Extract<TriggerFormValues, { kind: 'alert' }>),
        ruleTypeIds: ['slo.rules.burnRate'],
        messageFilter: '^CRITICAL:',
      };
      expect(canSaveAutomation({ ...values, trigger })).toBe(true);
      const universalOnly = { ...trigger, alertSources: ['internal'] };
      expect(canSaveAutomation({ ...values, trigger: universalOnly })).toBe(false);
      expect(getSaveBlocker({ ...values, trigger: universalOnly })).toContain(
        'only apply to Kibana rule alerts'
      );
    });

    it.each([
      ['no rule type', []],
      ['a rule type the automations account cannot read', ['apm.error_rate']],
      [
        'an unsupported rule type next to a supported one',
        ['slo.rules.burnRate', 'apm.error_rate'],
      ],
    ])('blocks a reason filter for %s', (_name, ruleTypeIds) => {
      const trigger = {
        ...(createTriggerFormValues('alert') as Extract<TriggerFormValues, { kind: 'alert' }>),
        ruleTypeIds,
        messageFilter: '^CRITICAL:',
      };
      expect(getSaveBlocker({ ...values, trigger })).toBe(
        'The reason filter does not support the selected rule types. Select only supported rule types, or remove the reason filter.'
      );
      expect(getSaveBlocker({ ...values, trigger: { ...trigger, messageFilter: ' ' } })).toBe(
        undefined
      );
    });

    it.each(['alert', 'slack_message'] as const)(
      'blocks an invalid regex message filter on the %s trigger',
      (kind) => {
        const base = createTriggerFormValues(kind) as Extract<
          TriggerFormValues,
          { kind: 'alert' | 'slack_message' }
        >;
        const trigger = {
          ...base,
          ...(kind === 'slack_message'
            ? { channels: ['C1'] }
            : { ruleTypeIds: ['slo.rules.burnRate'] }),
          messageFilter: 'Document count is (\\d+',
          messageFilterRegex: true,
        } as TriggerFormValues;
        expect(getSaveBlocker({ ...values, trigger })).toBe(
          'Not a valid regular expression. Lookarounds and backreferences are not supported.'
        );
        expect(
          getSaveBlocker({
            ...values,
            trigger: { ...trigger, messageFilterRegex: false } as TriggerFormValues,
          })
        ).toBeUndefined();
      }
    );

    it.each(['alert', 'slack_message', 'every'] as const)(
      'enforces the exact instructions limit for %s',
      (kind) => {
        const trigger =
          kind === 'slack_message'
            ? { ...createTriggerFormValues(kind), channels: ['C1'] }
            : createTriggerFormValues(kind);
        expect(canSaveAutomation({ ...values, trigger, instructions: 'x'.repeat(5000) })).toBe(
          true
        );
        expect(canSaveAutomation({ ...values, trigger, instructions: 'x'.repeat(5001) })).toBe(
          false
        );
        if (kind !== 'every')
          expect(canSaveAutomation({ ...values, trigger, instructions: '' })).toBe(true);
      }
    );

    it('blocks a Slack action without a destination', () => {
      const withTrigger = { ...values, trigger: createTriggerFormValues('alert') };
      expect(
        getSaveBlocker({ ...withTrigger, slackAction: { target: 'channel', destination: ' ' } })
      ).toBe('Choose a Slack channel to post to before saving');
      expect(
        getSaveBlocker({ ...withTrigger, slackAction: { target: 'self', destination: '' } })
      ).toBe('Choose who to message in Slack before saving');
    });

    it('blocks a Slack trigger without a channel', () => {
      const slackTrigger = createTriggerFormValues('slack_message');
      expect(getSaveBlocker({ ...values, trigger: slackTrigger })).toBe(
        'Select at least one channel.'
      );
      expect(
        getSaveBlocker({
          ...values,
          trigger: { ...slackTrigger, channels: ['#oncall'] } as typeof slackTrigger,
        })
      ).toBeUndefined();
    });

    it('asks for a trigger before saving', () => {
      expect(getSaveBlocker(values)).toBe('Select a trigger to save');
    });
  });

  describe('canSaveAutomation', () => {
    const values = createAutomationFormValues();

    it('requires a valid trigger and daily limit', () => {
      expect(canSaveAutomation(values)).toBe(false);
      expect(canSaveAutomation({ ...values, trigger: createTriggerFormValues('alert') })).toBe(
        true
      );
      expect(
        canSaveAutomation({
          ...values,
          trigger: createTriggerFormValues('alert'),
          dailyDispatchLimit: '0',
        })
      ).toBe(false);
    });
  });
});
