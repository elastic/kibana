/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createAutomationFormValues,
  toAutomationFormValues,
  createTriggerFormValues,
  toPresetSchedule,
  type TriggerFormValues,
} from './automation_form_values';
import type { Automation } from '../../../../data/automations/use_automations';
import type { AlertSeverity } from '@kbn/rule-data-utils';
import { SIGNIFICANT_EVENTS_ALERT_SOURCE } from '@kbn/significant-events-schema';
import { toAutomationRequestBody, toAutomationUpdateBody } from './to_automation_request';

const buildAutomation = (overrides: Partial<Automation>): Automation => ({
  id: 'automation-1',
  name: 'Triage',
  automationType: 'custom',
  isEnabled: true,
  trigger: { rows: [{ kind: 'alert' }] },
  execution: {},
  completions: [],
  runtime: {},
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
  author: 'elastic',
  ...overrides,
});

const everyTrigger = (overrides: Partial<Extract<TriggerFormValues, { kind: 'every' }>> = {}) => ({
  ...(createTriggerFormValues('every') as Extract<TriggerFormValues, { kind: 'every' }>),
  ...overrides,
});

describe('automation request', () => {
  describe('toPresetSchedule', () => {
    it('stores an unrestricted hourly preset', () => {
      expect(toPresetSchedule(everyTrigger())).toEqual({
        schedulePreset: 'hourly',
        timezone: 'UTC',
      });
    });

    it('stores an inclusive hourly window', () => {
      expect(
        toPresetSchedule(everyTrigger({ betweenHours: true, startTime: '09:00', endTime: '17:00' }))
      ).toEqual({ schedulePreset: 'hourly', hourWindow: { start: 9, end: 17 }, timezone: 'UTC' });
    });

    it('stores a daily local time', () => {
      expect(toPresetSchedule(everyTrigger({ unit: 'day', time: '07:30' }))).toEqual({
        schedulePreset: 'daily',
        time: '07:30',
        timezone: 'UTC',
      });
    });

    it('stores selected weekdays', () => {
      expect(
        toPresetSchedule(everyTrigger({ unit: 'week', time: '09:00', daysOfWeek: [5, 1] }))
      ).toEqual({
        schedulePreset: 'weekly',
        time: '09:00',
        daysOfWeek: [5, 1],
        timezone: 'UTC',
      });
    });
  });

  describe('toAutomationRequestBody', () => {
    const values = createAutomationFormValues();

    it('sends a trimmed alert automation', () => {
      expect(
        toAutomationRequestBody({
          ...values,
          name: '  Triage  ',
          description: '  ',
          tags: ['oncall'],
          instructions: ' Find the cause ',
          isEnabled: true,
          trigger: {
            kind: 'alert',
            ruleNamePattern: ' cpu ',
            ruleNames: ['Disk full'],
            ruleTags: ['infra'],
            severities: ['critical', 'major'],
            alertSources: ['classic', 'elastic.significant_events'],
            alertSourceMode: 'exclude',
            ruleTypeIds: [],
            actionGroups: [],
            messageFilter: ' ',
            messageFilterRegex: true,
          },
        })
      ).toEqual({
        name: 'Triage',
        tags: ['oncall'],
        isEnabled: true,
        trigger: {
          rows: [
            {
              kind: 'alert',
              ruleNamePattern: 'cpu',
              severities: ['critical', 'major'],
              ruleNames: ['Disk full'],
              tags: ['infra'],
              alertSources: ['classic', 'elastic.significant_events'],
              alertSourceMode: 'exclude',
            },
          ],
        },
        execution: { promptTemplate: 'Find the cause' },
        completions: [],
        runtime: { dailyDispatchLimit: 20 },
      });
    });

    it('sends a weekly schedule with its time and weekdays', () => {
      expect(
        toAutomationRequestBody({
          ...values,
          name: 'Report',
          trigger: everyTrigger({ unit: 'week', time: '08:00', daysOfWeek: [1], timezone: 'PST' }),
        })
      ).toMatchObject({
        trigger: {
          rows: [
            {
              kind: 'schedule',
              schedulePreset: 'weekly',
              time: '08:00',
              daysOfWeek: [1],
              timezone: 'PST',
            },
          ],
        },
        execution: {},
      });
    });

    it('sends a daily schedule with a daily limit and a Slack action', () => {
      expect(
        toAutomationRequestBody({
          ...values,
          name: 'Report',
          trigger: everyTrigger({ unit: 'day', time: '09:00', timezone: 'UTC' }),
          slackAction: { target: 'channel', destination: ' #oncall ' },
        })
      ).toMatchObject({
        trigger: {
          rows: [
            {
              kind: 'schedule',
              schedulePreset: 'daily',
              time: '09:00',
              timezone: 'UTC',
            },
          ],
        },
        completions: [{ action: 'post_to_slack', targetMode: 'channel', destination: '#oncall' }],
        runtime: { dailyDispatchLimit: 20 },
      });
    });

    it.each([
      [false, {}],
      [true, { messageFilterMatchMode: 'regex' }],
    ])(
      'sends a Slack trigger with its event, channels, people, and message filter (regex %s)',
      (messageFilterRegex, matchMode) => {
        expect(
          toAutomationRequestBody({
            ...values,
            name: 'Slack',
            trigger: {
              kind: 'slack_message',
              channels: ['#oncall'],
              users: ['emily'],
              bots: ['PagerDuty'],
              messageFilter: ' outage ',
              messageFilterRegex,
            },
          }).trigger
        ).toEqual({
          rows: [
            {
              kind: 'slack',
              event: 'message',
              channels: ['#oncall'],
              users: ['emily'],
              bots: ['PagerDuty'],
              messageFilter: 'outage',
              ...matchMode,
            },
          ],
        });
      }
    );
  });

  describe('toAutomationUpdateBody', () => {
    const alertValues = {
      ...createAutomationFormValues(),
      name: 'Triage',
      trigger: { ...createTriggerFormValues('alert'), ruleNamePattern: 'cpu' },
    } as Parameters<typeof toAutomationUpdateBody>[0];

    it('reopens the dedicated event trigger and clears its severity without changing the trigger kind', () => {
      const automation = buildAutomation({
        trigger: { rows: [{ kind: 'significant_event', severities: ['high'] }] },
      });
      const values = toAutomationFormValues(automation);
      expect(values.trigger).toEqual({ kind: 'significant_event', severities: ['high'] });
      expect(
        toAutomationUpdateBody(
          { ...values, trigger: { kind: 'significant_event', severities: [] } },
          automation
        ).trigger
      ).toEqual({ rows: [{ kind: 'significant_event' }] });
    });

    it('preserves an unrestricted source filter when editing alert severity', () => {
      const automation = buildAutomation({});
      const values = toAutomationFormValues(automation);
      if (values.trigger?.kind !== 'alert') throw new Error('Expected an alert form trigger');
      const update = toAutomationUpdateBody(
        { ...values, trigger: { ...values.trigger, severities: ['high'] } },
        automation
      );
      expect(update.trigger).toEqual({ rows: [{ kind: 'alert', severities: ['high'] }] });
    });

    it.each([
      ['include', [SIGNIFICANT_EVENTS_ALERT_SOURCE]],
      ['include', [SIGNIFICANT_EVENTS_ALERT_SOURCE, 'internal']],
      ['exclude', [SIGNIFICANT_EVENTS_ALERT_SOURCE, 'external']],
    ] as const)(
      'preserves the saved %s source filter %j when editing alert severity',
      (alertSourceMode, alertSources) => {
        const row = { kind: 'alert' as const, alertSourceMode, alertSources: [...alertSources] };
        const automation = buildAutomation({ trigger: { rows: [row] } });
        const values = toAutomationFormValues(automation);
        if (values.trigger?.kind !== 'alert') throw new Error('Expected an alert form trigger');
        expect(
          toAutomationUpdateBody(
            { ...values, trigger: { ...values.trigger, severities: ['high'] } },
            automation
          ).trigger
        ).toEqual({ rows: [{ ...row, severities: ['high'] }] });
      }
    );

    it('edits and clears instructions while preserving a legacy reasoning mode', () => {
      const automation = buildAutomation({
        execution: { promptTemplate: 'Original focus', reasoningMode: 'observe' },
      });
      const values = {
        ...toAutomationFormValues(automation),
        trigger: createTriggerFormValues('alert'),
        instructions: ' Updated focus ',
      };
      const update = toAutomationUpdateBody(values, automation);
      expect(update.execution).toEqual({
        promptTemplate: 'Updated focus',
        reasoningMode: 'observe',
      });
      expect(
        toAutomationFormValues({
          ...automation,
          execution: { ...automation.execution, promptTemplate: 'Updated focus' },
        }).instructions
      ).toBe('Updated focus');
      expect(
        toAutomationUpdateBody({ ...values, instructions: ' ' }, automation).execution
      ).toEqual({ promptTemplate: null, reasoningMode: 'observe' });
    });

    it.each<AlertSeverity[] | undefined>([undefined, [], ['high', 'warning']])(
      'round trips severity selection through editing and clears it: %j',
      (severities) => {
        const automation = buildAutomation({
          trigger: {
            rows: [
              { kind: 'alert', severities, alertSources: ['internal'], alertSourceMode: 'exclude' },
            ],
          },
        });
        const values = toAutomationFormValues(automation);
        const { trigger } = values;
        if (trigger?.kind !== 'alert') throw new Error('Expected an alert trigger');

        expect(trigger.severities).toEqual(severities ?? []);
        expect(toAutomationRequestBody({ ...values, trigger }).trigger.rows[0]).toEqual({
          kind: 'alert',
          ...(severities?.length ? { severities } : {}),
          alertSources: ['internal'],
          alertSourceMode: 'exclude',
        });
        expect(
          toAutomationUpdateBody(
            { ...values, trigger: { ...trigger, ruleNamePattern: 'cpu', severities: [] } },
            automation
          ).trigger?.rows
        ).toEqual([
          {
            kind: 'alert',
            ruleNamePattern: 'cpu',
            alertSources: ['internal'],
            alertSourceMode: 'exclude',
          },
        ]);
      }
    );

    it('round trips rule type, action group and reason filters', () => {
      const row = {
        kind: 'alert' as const,
        ruleTypeIds: ['slo.rules.burnRate'],
        actionGroups: ['slo.burnRate.alert'],
        messageFilter: '^CRITICAL:',
        messageFilterMatchMode: 'regex' as const,
      };
      const values = toAutomationFormValues(buildAutomation({ trigger: { rows: [row] } }));
      const { trigger } = values;
      if (trigger?.kind !== 'alert') throw new Error('Expected an alert trigger');

      expect(trigger).toMatchObject({
        ruleTypeIds: ['slo.rules.burnRate'],
        actionGroups: ['slo.burnRate.alert'],
        messageFilter: '^CRITICAL:',
        messageFilterRegex: true,
      });
      expect(toAutomationRequestBody({ ...values, trigger }).trigger.rows).toEqual([row]);
      expect(
        toAutomationRequestBody({
          ...values,
          trigger: { ...trigger, ruleTypeIds: [], actionGroups: [], messageFilterRegex: false },
        }).trigger.rows
      ).toEqual([{ kind: 'alert', messageFilter: '^CRITICAL:' }]);
    });

    it('keeps trigger fields and rows the form does not model', () => {
      const automation = buildAutomation({
        trigger: {
          rows: [
            { kind: 'alert', ruleNamePattern: 'old', ruleNameMatchMode: 'regex' },
            { kind: 'schedule', schedulePreset: 'daily', time: '09:00' },
          ],
        },
      });

      const values = toAutomationFormValues(automation);
      if (values.trigger?.kind !== 'alert') throw new Error('Expected an alert form trigger');
      expect(
        toAutomationUpdateBody(
          { ...values, trigger: { ...values.trigger, ruleNamePattern: 'cpu' } },
          automation
        ).trigger
      ).toEqual({
        rows: [
          { kind: 'alert', ruleNamePattern: 'cpu', ruleNameMatchMode: 'regex' },
          { kind: 'schedule', schedulePreset: 'daily', time: '09:00' },
        ],
      });
    });

    it('updates a schedule and keeps the other trigger rows', () => {
      const automation = buildAutomation({
        trigger: {
          rows: [
            {
              kind: 'schedule',
              schedulePreset: 'daily',
              time: '09:00',
            },
            { kind: 'alert', ruleNames: ['CPU usage'] },
          ],
        },
      });
      const values = {
        ...alertValues,
        trigger: everyTrigger({ unit: 'day', time: '10:00', timezone: 'UTC' }),
      } as Parameters<typeof toAutomationUpdateBody>[0];

      expect(toAutomationUpdateBody(values, automation).trigger?.rows).toEqual([
        {
          kind: 'schedule',
          schedulePreset: 'daily',
          time: '10:00',
          timezone: 'UTC',
        },
        { kind: 'alert', ruleNames: ['CPU usage'] },
      ]);
    });

    it('replaces the rows when the trigger kind changes', () => {
      const automation = buildAutomation({
        trigger: {
          rows: [{ kind: 'schedule', schedulePreset: 'daily', time: '09:00' }],
        },
      });

      expect(toAutomationUpdateBody(alertValues, automation).trigger).toEqual({
        rows: [{ kind: 'alert', ruleNamePattern: 'cpu' }],
      });
    });

    it('keeps a thread reply target', () => {
      const automation = buildAutomation({
        completions: [{ action: 'post_to_slack', targetMode: 'thread', destination: '#oncall' }],
      });
      const values = {
        ...alertValues,
        slackAction: { target: 'channel', destination: '#oncall' },
      } as Parameters<typeof toAutomationUpdateBody>[0];

      expect(toAutomationUpdateBody(values, automation).completions).toMatchObject([
        { targetMode: 'thread' },
      ]);
    });

    it.each(['#oncall', '#new-channel'])(
      'preserves the saved Slack connector when saving channel %s',
      (destination) => {
        const automation = buildAutomation({
          completions: [
            {
              action: 'post_to_slack',
              targetMode: 'channel',
              destination: '#oncall',
              connectorId: 'saved-slack',
            },
          ],
        });
        const values = {
          ...alertValues,
          name: 'Renamed',
          slackAction: { target: 'channel' as const, destination },
        };

        expect(toAutomationUpdateBody(values, automation).completions).toEqual([
          {
            action: 'post_to_slack',
            targetMode: 'channel',
            destination,
            connectorId: 'saved-slack',
          },
        ]);
      }
    );

    it('keeps the trigger untouched when the form did not change it', () => {
      const row = {
        kind: 'schedule' as const,
        schedulePreset: 'weekly' as const,
        time: '09:30',
        daysOfWeek: [1, 2, 3, 4, 5],
        timezone: 'UTC',
      };
      const automation = buildAutomation({ trigger: { rows: [row] } });
      const values = {
        ...createAutomationFormValues(),
        name: 'Triage',
        trigger: toAutomationFormValues(automation).trigger,
      } as Parameters<typeof toAutomationUpdateBody>[0];

      expect(toAutomationUpdateBody(values, automation).trigger).toEqual({ rows: [row] });
    });

    it('keeps the saved daily limit for a scheduled automation', () => {
      const automation = buildAutomation({
        trigger: {
          rows: [{ kind: 'schedule', schedulePreset: 'daily', time: '09:00' }],
        },
        runtime: { dailyDispatchLimit: 15 },
      });
      const values = {
        ...toAutomationFormValues(automation),
        name: 'Renamed',
        trigger: toAutomationFormValues(automation).trigger,
      } as Parameters<typeof toAutomationUpdateBody>[0];

      expect(toAutomationUpdateBody(values, automation).runtime).toEqual({
        dailyDispatchLimit: 15,
      });
    });

    it('sends a null daily limit when the form is unlimited', () => {
      const automation = buildAutomation({ runtime: { dailyDispatchLimit: 15 } });
      const values = {
        ...toAutomationFormValues(automation),
        dailyDispatchLimit: 'unlimited',
        trigger: toAutomationFormValues(automation).trigger,
      } as Parameters<typeof toAutomationUpdateBody>[0];

      expect(toAutomationUpdateBody(values, automation).runtime).toEqual({
        dailyDispatchLimit: null,
      });
      expect(toAutomationRequestBody(values).runtime).toEqual({});
    });

    it('keeps the stored completion of a Slack-triggered automation on unrelated edits', () => {
      const automation = buildAutomation({
        trigger: { rows: [{ kind: 'slack', event: 'message', channels: ['#oncall'] }] },
        completions: [{ action: 'post_to_slack', targetMode: 'channel', destination: '#alerts' }],
      });
      const values = {
        ...toAutomationFormValues(automation),
        name: 'Renamed',
      } as Parameters<typeof toAutomationUpdateBody>[0];

      expect(toAutomationUpdateBody(values, automation).completions).toEqual(
        automation.completions
      );
    });

    it('saves a reply-in-thread action without a destination', () => {
      const automation = buildAutomation({});
      const values = {
        ...alertValues,
        slackAction: { target: 'thread', destination: '' },
      } as Parameters<typeof toAutomationUpdateBody>[0];

      expect(toAutomationUpdateBody(values, automation).completions).toEqual([
        { action: 'post_to_slack', targetMode: 'thread' },
      ]);
      expect(toAutomationRequestBody(values).completions).toEqual([
        { action: 'post_to_slack', targetMode: 'thread' },
      ]);
    });

    it('drops the stored destination when switching to a thread reply', () => {
      const automation = buildAutomation({
        completions: [{ action: 'post_to_slack', targetMode: 'channel', destination: '#oncall' }],
      });
      const values = {
        ...alertValues,
        slackAction: { target: 'thread', destination: '' },
      } as Parameters<typeof toAutomationUpdateBody>[0];

      expect(toAutomationUpdateBody(values, automation).completions).toEqual([
        { action: 'post_to_slack', targetMode: 'thread' },
      ]);
    });

    it('keeps a completion action that is not a Slack post', () => {
      const automation = buildAutomation({ completions: [{ action: 'create_investigation' }] });

      expect(toAutomationUpdateBody(alertValues, automation).completions).toEqual([
        { action: 'create_investigation' },
      ]);
    });

    it('clears a Slack action that was removed in the form', () => {
      const automation = buildAutomation({
        completions: [{ action: 'post_to_slack', targetMode: 'channel', destination: '#oncall' }],
      });

      expect(toAutomationUpdateBody(alertValues, automation).completions).toEqual([]);
    });

    it('replaces only the first completion and keeps the others', () => {
      const automation = buildAutomation({
        completions: [
          { action: 'post_to_slack', targetMode: 'channel', destination: '#oncall' },
          { action: 'create_investigation' },
        ],
      });

      expect(toAutomationUpdateBody(alertValues, automation).completions).toEqual([
        { action: 'create_investigation' },
      ]);
    });
  });
});
