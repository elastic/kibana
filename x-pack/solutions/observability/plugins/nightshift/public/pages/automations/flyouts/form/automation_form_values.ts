/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  parsePresetSchedule,
  type AlertSourceMode,
  type PresetSchedule,
} from '@kbn/nightshift-investigations-plugin/common';
import type { AlertSeverity } from '@kbn/rule-data-utils';
import type { Severity } from '@kbn/significant-events-schema';
import type { Automation } from '../../../../data/automations/use_automations';
import { UNLIMITED_DAILY_LIMIT } from '../../utils/daily_usage';

export type ScheduleUnit = 'hour' | 'day' | 'week';
export type SlackTarget = 'channel' | 'self' | 'thread';
const SLACK_TARGETS: SlackTarget[] = ['channel', 'self', 'thread'];

export const SLACK_TRIGGER_EVENTS = {
  slack_message: 'message',
} as const;
export type SlackTriggerKind = keyof typeof SLACK_TRIGGER_EVENTS;

const SLACK_EVENT_TO_FORM_KIND = {
  message: 'slack_message',
} as const;

export const isSlackTriggerKind = (kind: string): kind is SlackTriggerKind =>
  kind in SLACK_TRIGGER_EVENTS;

export type TriggerFormValues =
  | {
      kind: 'alert';
      ruleNamePattern: string;
      ruleNames: string[];
      ruleTags: string[];
      severities: AlertSeverity[];
      alertSources: string[];
      alertSourceMode: AlertSourceMode;
      ruleTypeIds: string[];
      actionGroups: string[];
      messageFilter: string;
      messageFilterRegex: boolean;
    }
  | {
      kind: 'significant_event';
      severities: Severity[];
    }
  | {
      kind: 'every';
      unit: ScheduleUnit;
      time: string;
      daysOfWeek: number[];
      betweenHours: boolean;
      startTime: string;
      endTime: string;
      timezone: string;
    }
  | {
      kind: SlackTriggerKind;
      channels: string[];
      users: string[];
      bots: string[];
      messageFilter: string;
      messageFilterRegex: boolean;
    };

export type SlackTriggerFormValues = Extract<TriggerFormValues, { kind: SlackTriggerKind }>;

export const isSlackTrigger = (trigger: TriggerFormValues): trigger is SlackTriggerFormValues =>
  isSlackTriggerKind(trigger.kind);

export interface SlackActionFormValues {
  target: SlackTarget;
  destination: string;
}

export const SLACK_THREAD_ACTION: SlackActionFormValues = { target: 'thread', destination: '' };

export interface AutomationFormValues {
  name: string;
  tags: string[];
  description: string;
  trigger?: TriggerFormValues;
  dailyDispatchLimit: string;
  instructions: string;
  slackAction?: SlackActionFormValues;
  isEnabled: boolean;
}

export const DEFAULT_TIMEZONE = 'UTC';
const WEEKDAYS = [1, 2, 3, 4, 5];

export const createTriggerFormValues = (kind: TriggerFormValues['kind']): TriggerFormValues => {
  if (isSlackTriggerKind(kind)) {
    return {
      kind,
      channels: [],
      users: [],
      bots: [],
      messageFilter: '',
      messageFilterRegex: false,
    };
  }
  if (kind === 'alert') {
    return {
      kind,
      ruleNamePattern: '',
      ruleNames: [],
      ruleTags: [],
      severities: [],
      alertSources: [],
      alertSourceMode: 'include',
      ruleTypeIds: [],
      actionGroups: [],
      messageFilter: '',
      messageFilterRegex: false,
    };
  }
  if (kind === 'significant_event') {
    return { kind, severities: [] };
  }
  return {
    kind,
    unit: 'hour',
    time: '09:00',
    daysOfWeek: WEEKDAYS,
    betweenHours: false,
    startTime: '09:00',
    endTime: '17:00',
    timezone: DEFAULT_TIMEZONE,
  };
};

export const createAutomationFormValues = (): AutomationFormValues => ({
  name: '',
  tags: [],
  description: '',
  trigger: undefined,
  dailyDispatchLimit: '20',
  instructions: '',
  slackAction: undefined,
  isEnabled: false,
});

export const toPresetSchedule = (
  trigger: Extract<TriggerFormValues, { kind: 'every' }>
): PresetSchedule => {
  const { timezone, time } = trigger;
  if (trigger.unit === 'hour') {
    return {
      schedulePreset: 'hourly',
      timezone,
      ...(trigger.betweenHours
        ? {
            hourWindow: {
              start: Number(trigger.startTime.slice(0, 2)),
              end: Number(trigger.endTime.slice(0, 2)),
            },
          }
        : {}),
    };
  }
  return trigger.unit === 'week'
    ? { schedulePreset: 'weekly', time, daysOfWeek: trigger.daysOfWeek, timezone }
    : { schedulePreset: 'daily', time, timezone };
};

export const getScheduledRunsPerDay = (trigger: TriggerFormValues): number | undefined => {
  if (trigger.kind !== 'every') return undefined;
  if (trigger.unit !== 'hour') return 1;
  if (!trigger.betweenHours) return 24;
  return Number(trigger.endTime.slice(0, 2)) - Number(trigger.startTime.slice(0, 2)) + 1;
};

const toTriggerFormValues = (
  row?: Automation['trigger']['rows'][number]
): TriggerFormValues | undefined => {
  if (!row) return undefined;
  if (row.kind === 'alert') {
    return {
      kind: 'alert',
      ruleNamePattern: row.ruleNamePattern ?? '',
      ruleNames: row.ruleNames ?? [],
      ruleTags: row.tags ?? [],
      severities: row.severities ?? [],
      alertSources: row.alertSources ?? [],
      alertSourceMode: row.alertSourceMode ?? 'include',
      ruleTypeIds: row.ruleTypeIds ?? [],
      actionGroups: row.actionGroups ?? [],
      messageFilter: row.messageFilter ?? '',
      messageFilterRegex: row.messageFilterMatchMode === 'regex',
    };
  }
  if (row.kind === 'significant_event') {
    return { kind: row.kind, severities: row.severities ?? [] };
  }
  if (row.kind === 'slack') {
    return {
      kind: SLACK_EVENT_TO_FORM_KIND[row.event],
      channels: row.channels ?? [],
      users: row.users ?? [],
      bots: row.bots ?? [],
      messageFilter: row.messageFilter ?? '',
      messageFilterRegex: row.messageFilterMatchMode === 'regex',
    };
  }
  const parsed = parsePresetSchedule(row);
  if (!parsed.success) return undefined;
  const { schedule: preset } = parsed;
  const hourWindow = preset.schedulePreset === 'hourly' ? preset.hourWindow : undefined;
  return {
    kind: 'every',
    unit:
      preset.schedulePreset === 'hourly'
        ? 'hour'
        : preset.schedulePreset === 'weekly'
          ? 'week'
          : 'day',
    time: preset.schedulePreset === 'hourly' ? '09:00' : preset.time,
    daysOfWeek: preset.schedulePreset === 'weekly' ? preset.daysOfWeek : WEEKDAYS,
    betweenHours: hourWindow !== undefined,
    startTime: hourWindow ? `${String(hourWindow.start).padStart(2, '0')}:00` : '09:00',
    endTime: hourWindow ? `${String(hourWindow.end).padStart(2, '0')}:00` : '17:00',
    timezone: preset.timezone ?? DEFAULT_TIMEZONE,
  };
};

export const toAutomationFormValues = (automation: Automation): AutomationFormValues => {
  const [row] = automation.trigger.rows;
  const [completion] = automation.completions;

  return {
    name: automation.name,
    tags: automation.tags ?? [],
    description: automation.description ?? '',
    trigger: toTriggerFormValues(row),
    dailyDispatchLimit:
      automation.runtime.dailyDispatchLimit === undefined
        ? UNLIMITED_DAILY_LIMIT
        : String(automation.runtime.dailyDispatchLimit),
    instructions: automation.execution.promptTemplate ?? '',
    slackAction:
      completion?.action === 'post_to_slack'
        ? {
            target: SLACK_TARGETS.find((target) => target === completion.targetMode) ?? 'channel',
            destination: completion.destination ?? '',
          }
        : undefined,
    isEnabled: automation.isEnabled,
  };
};
