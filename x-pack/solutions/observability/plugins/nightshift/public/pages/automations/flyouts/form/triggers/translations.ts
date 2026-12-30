/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { AlertSeverity } from '@kbn/rule-data-utils';
import type { SlackTriggerKind } from '../automation_form_values';

export const alertSeverityLabels = {
  any: i18n.translate('xpack.nightshift.automations.alertSeverity.anyLabel', {
    defaultMessage: 'Any severity',
  }),
  title: i18n.translate('xpack.nightshift.automations.alertSeverity.pickerAriaLabel', {
    defaultMessage: 'Alert severity',
  }),
  withSeverity: i18n.translate('xpack.nightshift.automations.alertSeverity.withSeverityLabel', {
    defaultMessage: 'with severity',
  }),
  help: i18n.translate('xpack.nightshift.automations.alertSeverity.activationDescription', {
    defaultMessage:
      'Severity is checked when the alert becomes active. Later severity changes do not trigger an investigation.',
  }),
};

export const significantEventTriggerLabels = {
  whenRaised: i18n.translate(
    'xpack.nightshift.automations.significantEventTrigger.whenRaisedLabel',
    {
      defaultMessage: 'When a significant event is raised',
    }
  ),
  severity: i18n.translate(
    'xpack.nightshift.automations.significantEventTrigger.severityAriaLabel',
    {
      defaultMessage: 'Significant event severity',
    }
  ),
  severityHelp: i18n.translate(
    'xpack.nightshift.automations.significantEventTrigger.severityDescription',
    {
      defaultMessage:
        'Severity is checked when the event is raised. Later severity changes do not trigger an investigation.',
    }
  ),
};

export const alertSeverityOptions: Record<AlertSeverity, string> = {
  critical: i18n.translate(
    'xpack.nightshift.automations.alertSeverity.criticalDropDownOptionLabel',
    {
      defaultMessage: 'Critical',
    }
  ),
  major: i18n.translate('xpack.nightshift.automations.alertSeverity.majorDropDownOptionLabel', {
    defaultMessage: 'Major',
  }),
  high: i18n.translate('xpack.nightshift.automations.alertSeverity.highDropDownOptionLabel', {
    defaultMessage: 'High',
  }),
  medium: i18n.translate('xpack.nightshift.automations.alertSeverity.mediumDropDownOptionLabel', {
    defaultMessage: 'Medium',
  }),
  minor: i18n.translate('xpack.nightshift.automations.alertSeverity.minorDropDownOptionLabel', {
    defaultMessage: 'Minor',
  }),
  low: i18n.translate('xpack.nightshift.automations.alertSeverity.lowDropDownOptionLabel', {
    defaultMessage: 'Low',
  }),
  warning: i18n.translate('xpack.nightshift.automations.alertSeverity.warningDropDownOptionLabel', {
    defaultMessage: 'Warning',
  }),
  info: i18n.translate('xpack.nightshift.automations.alertSeverity.infoDropDownOptionLabel', {
    defaultMessage: 'Info',
  }),
};

export const triggerLabels = {
  triggers: i18n.translate('xpack.nightshift.automations.flyout.triggers', {
    defaultMessage: 'Trigger',
  }),
  changeTrigger: i18n.translate('xpack.nightshift.automations.flyout.changeTriggerTooltip', {
    defaultMessage: 'Change trigger',
  }),
  removeTrigger: i18n.translate('xpack.nightshift.automations.flyout.removeTrigger', {
    defaultMessage: 'Remove trigger',
  }),
  slackIn: i18n.translate('xpack.nightshift.automations.flyout.slackIn', { defaultMessage: 'in' }),
  selectChannels: i18n.translate('xpack.nightshift.automations.flyout.selectChannels', {
    defaultMessage: 'Select channels',
  }),
  anyMessage: i18n.translate('xpack.nightshift.automations.flyout.anyMessage', {
    defaultMessage: 'Any message',
  }),
  messageContains: i18n.translate('xpack.nightshift.automations.flyout.messageContains', {
    defaultMessage: 'Message contains…',
  }),
  messageMatches: i18n.translate('xpack.nightshift.automations.flyout.messageMatches', {
    defaultMessage: 'Regular expression, for example ^FIRING',
  }),
  useRegex: i18n.translate('xpack.nightshift.automations.flyout.useRegex', {
    defaultMessage: 'Use regex',
  }),
  regexHelp: i18n.translate('xpack.nightshift.automations.flyout.regexHelp', {
    defaultMessage:
      'Matches anywhere in the message, case sensitive. Start with (?i) to ignore case.',
  }),
  anyone: i18n.translate('xpack.nightshift.automations.flyout.anyone', {
    defaultMessage: 'Anyone',
  }),
  via: i18n.translate('xpack.nightshift.automations.flyout.via', { defaultMessage: 'via' }),
  anyApp: i18n.translate('xpack.nightshift.automations.flyout.anyApp', {
    defaultMessage: 'Any app',
  }),
  searchApps: i18n.translate('xpack.nightshift.automations.flyout.searchApps', {
    defaultMessage: 'Exact app name, app ID or bot ID…',
  }),
  slackMentionHelp: i18n.translate('xpack.nightshift.automations.flyout.slackMentionHelp', {
    defaultMessage:
      "Messages that mention @Elastic are answered as questions and don't start this automation.",
  }),
  slackDailyLimitHelp: i18n.translate('xpack.nightshift.automations.flyout.slackDailyLimitHelp', {
    defaultMessage:
      "When reached, new messages aren't investigated until the limit resets at 12:00 AM UTC. Skipped messages appear in this automation's history.",
  }),
  empty: i18n.translate('xpack.nightshift.automations.flyout.triggersEmpty', {
    defaultMessage: 'Choose what starts this automation.',
  }),
  noTrigger: i18n.translate('xpack.nightshift.automations.flyout.noTrigger', {
    defaultMessage: 'No trigger',
  }),
  addTrigger: i18n.translate('xpack.nightshift.automations.addTriggerButton', {
    defaultMessage: 'Add trigger',
  }),
  searchTriggers: i18n.translate('xpack.nightshift.automations.flyout.searchTriggers', {
    defaultMessage: 'Search triggers…',
  }),
  noTriggers: i18n.translate('xpack.nightshift.automations.flyout.noTriggers', {
    defaultMessage: 'No triggers match your search',
  }),
  elastic: i18n.translate('xpack.nightshift.automations.flyout.elasticGroup', {
    defaultMessage: 'Elastic',
  }),
  slack: i18n.translate('xpack.nightshift.automations.flyout.slackGroup', {
    defaultMessage: 'Slack',
  }),
  every: i18n.translate('xpack.nightshift.automations.flyout.everyOption', {
    defaultMessage: 'Every…',
  }),
  from: i18n.translate('xpack.nightshift.automations.flyout.from', { defaultMessage: 'from' }),
  active: i18n.translate('xpack.nightshift.automations.activeOption', { defaultMessage: 'Active' }),
  anyRule: i18n.translate('xpack.nightshift.automations.flyout.anyRule', {
    defaultMessage: 'Any rule',
  }),
  everyLead: i18n.translate('xpack.nightshift.automations.flyout.everyLead', {
    defaultMessage: 'Every',
  }),
  scheduleUnit: i18n.translate('xpack.nightshift.automations.flyout.scheduleUnit', {
    defaultMessage: 'Schedule unit',
  }),
  hour: i18n.translate('xpack.nightshift.automations.flyout.hour', { defaultMessage: 'Hour' }),
  day: i18n.translate('xpack.nightshift.automations.flyout.day', { defaultMessage: 'Day' }),
  week: i18n.translate('xpack.nightshift.automations.flyout.week', { defaultMessage: 'Week' }),
  at: i18n.translate('xpack.nightshift.automations.flyout.at', { defaultMessage: 'at' }),
  on: i18n.translate('xpack.nightshift.automations.flyout.on', { defaultMessage: 'on' }),
  and: i18n.translate('xpack.nightshift.automations.flyout.and', { defaultMessage: 'and' }),
  betweenHours: i18n.translate('xpack.nightshift.automations.flyout.betweenHours', {
    defaultMessage: 'between hours',
  }),
  time: i18n.translate('xpack.nightshift.automations.flyout.time', { defaultMessage: 'Time' }),
  startTime: i18n.translate('xpack.nightshift.automations.flyout.startTime', {
    defaultMessage: 'Start time',
  }),
  endTime: i18n.translate('xpack.nightshift.automations.flyout.endTime', {
    defaultMessage: 'End time',
  }),
  daysOfWeek: i18n.translate('xpack.nightshift.automations.flyout.daysOfWeek', {
    defaultMessage: 'Days of week',
  }),
  timezone: i18n.translate('xpack.nightshift.automations.flyout.timezone', {
    defaultMessage: 'Timezone',
  }),
  timezonePlaceholder: i18n.translate('xpack.nightshift.automations.flyout.timezonePlaceholder', {
    defaultMessage: 'City or timezone…',
  }),
  dailyLimit: i18n.translate('xpack.nightshift.automations.dailyLimitLabel', {
    defaultMessage: 'Daily trigger limit',
  }),
  noLimit: i18n.translate('xpack.nightshift.automations.flyout.noLimit', {
    defaultMessage: 'No limit',
  }),
  noDailyLimit: i18n.translate('xpack.nightshift.automations.flyout.noDailyLimit', {
    defaultMessage: 'No daily limit',
  }),
  noDailyLimitHelp: i18n.translate('xpack.nightshift.automations.flyout.noDailyLimitHelp', {
    defaultMessage: 'This automation can run as many times as it is triggered each day.',
  }),
  perDay: i18n.translate('xpack.nightshift.automations.perDayAppend', {
    defaultMessage: 'per day',
  }),
  recommended: i18n.translate('xpack.nightshift.automations.flyout.recommendedLimit', {
    defaultMessage: 'Recommended: 15–20',
  }),
  dailyLimitHelp: i18n.translate('xpack.nightshift.automations.flyout.dailyLimitHelp', {
    defaultMessage: 'When reached, additional triggers are skipped. Resets daily at 12:00 AM UTC.',
  }),
  dailyLimitReached: i18n.translate('xpack.nightshift.automations.flyout.dailyLimitReached', {
    defaultMessage: 'Daily trigger limit reached',
  }),
  getDailyLimitReachedBody: (used: number, limit: number) =>
    used > limit
      ? i18n.translate('xpack.nightshift.automations.flyout.dailyLimitReachedOverBody', {
          defaultMessage:
            'This automation has handled {used} triggers today (limit of {limit}), {over} above the limit {over, plural, one {was} other {were}} not addressed. Further triggers will be skipped until the limit resets at midnight (UTC).',
          values: { used, limit, over: used - limit },
        })
      : i18n.translate('xpack.nightshift.automations.flyout.dailyLimitReachedBody', {
          defaultMessage:
            'This automation has handled {used} triggers today (limit of {limit}). Further triggers will be skipped until the limit resets at midnight (UTC).',
          values: { used, limit },
        }),
  dailyLimitApproaching: i18n.translate(
    'xpack.nightshift.automations.flyout.dailyLimitApproaching',
    {
      defaultMessage: 'Approaching daily trigger limit',
    }
  ),
  getDailyLimitApproachingBody: (used: number, limit: number) =>
    i18n.translate('xpack.nightshift.automations.flyout.dailyLimitApproachingBody', {
      defaultMessage:
        'This automation has handled {used} of {limit} triggers today. Once it reaches the limit, further triggers will be skipped until the limit resets at midnight (UTC).',
      values: { used, limit },
    }),
  highDailyLimit: i18n.translate('xpack.nightshift.automations.flyout.highDailyLimit', {
    defaultMessage: 'High daily trigger limit',
  }),
  getHighDailyLimitBody: (limit: number, softLimit: number) =>
    i18n.translate('xpack.nightshift.automations.flyout.highDailyLimitBody', {
      defaultMessage:
        'A limit of {limit} allows up to {limit} automation runs per day. Runs can consume investigation credits — consider staying at or below {softLimit} unless you expect sustained high volume.',
      values: { limit, softLimit },
    }),
  limitBelowScheduleTitle: i18n.translate(
    'xpack.nightshift.automations.flyout.limitBelowSchedule',
    {
      defaultMessage: 'Limit is lower than the schedule',
    }
  ),
  getLimitBelowScheduleBody: (runs: number, limit: number) =>
    i18n.translate('xpack.nightshift.automations.flyout.limitBelowScheduleBody', {
      defaultMessage:
        'This schedule runs up to {runs} times a day, but the daily trigger limit is {limit}. Runs above the limit are skipped.',
      values: { runs, limit },
    }),
  getPlanLimitBody: (max: number) =>
    i18n.translate('xpack.nightshift.automations.flyout.planLimitBody', {
      defaultMessage: 'Your plan allows up to {max} triggers per day for this automation.',
      values: { max },
    }),
  getUnsavedLimitTitle: (limit: number) =>
    i18n.translate('xpack.nightshift.automations.flyout.unsavedLimitTitle', {
      defaultMessage: 'New limit of {limit} applies when you save',
      values: { limit },
    }),
  getUnsavedLimitBody: (saved: number) =>
    i18n.translate('xpack.nightshift.automations.flyout.unsavedLimitBody', {
      defaultMessage:
        'The saved limit is still {saved} per day, so triggers above {saved} are throttled until you save.',
      values: { saved },
    }),
  getRaiseLimit: (limit: number) =>
    i18n.translate('xpack.nightshift.automations.flyout.raiseLimit', {
      defaultMessage: 'Raise limit to {limit}',
      values: { limit },
    }),
};

export const slackTriggerLeads: Record<SlackTriggerKind, string> = {
  slack_message: i18n.translate('xpack.nightshift.automations.flyout.slackMessageLead', {
    defaultMessage: 'New message',
  }),
};

export const alertSourceLabels = {
  anySource: i18n.translate('xpack.nightshift.automations.flyout.anySource', {
    defaultMessage: 'any source',
  }),
  title: i18n.translate('xpack.nightshift.automations.flyout.alertSources', {
    defaultMessage: 'Alert sources',
  }),
  include: i18n.translate('xpack.nightshift.automations.flyout.alertSourcesInclude', {
    defaultMessage: 'Only these sources',
  }),
  exclude: i18n.translate('xpack.nightshift.automations.flyout.alertSourcesExclude', {
    defaultMessage: 'All except these',
  }),
  classic: i18n.translate('xpack.nightshift.automations.flyout.alertSourceClassic', {
    defaultMessage: 'Classic',
  }),
  universalRules: i18n.translate('xpack.nightshift.automations.flyout.alertSourceUniversalRules', {
    defaultMessage: 'Universal rules',
  }),
  significantEvents: i18n.translate(
    'xpack.nightshift.automations.flyout.alertSourceSignificantEvents',
    { defaultMessage: 'Significant events' }
  ),
  external: i18n.translate('xpack.nightshift.automations.flyout.alertSourceExternal', {
    defaultMessage: 'External sources',
  }),
};

export const rulePickerLabels = {
  searchAriaLabel: i18n.translate('xpack.nightshift.automations.rulePicker.searchAriaLabel', {
    defaultMessage: 'Search rules and tags',
  }),
  searchSelected: i18n.translate('xpack.nightshift.automations.rulePicker.searchSelected', {
    defaultMessage: 'Search selected…',
  }),
  searchRules: (count: number) =>
    i18n.translate('xpack.nightshift.automations.rulePicker.searchRules', {
      defaultMessage: 'Search {count} rules…',
      values: { count },
    }),
  searchTags: (count: number) =>
    i18n.translate('xpack.nightshift.automations.rulePicker.searchTags', {
      defaultMessage: 'Search {count} tags…',
      values: { count },
    }),
  allTags: i18n.translate('xpack.nightshift.automations.rulePicker.allTags', {
    defaultMessage: 'All tags',
  }),
  filterByTag: i18n.translate('xpack.nightshift.automations.rulePicker.filterByTag', {
    defaultMessage: 'Filter rules by tag',
  }),
  rulesTab: i18n.translate('xpack.nightshift.automations.rulePicker.rulesTab', {
    defaultMessage: 'Rules',
  }),
  tagsTab: i18n.translate('xpack.nightshift.automations.rulePicker.tagsTab', {
    defaultMessage: 'Tags',
  }),
  selectedTab: i18n.translate('xpack.nightshift.automations.rulePicker.selectedTab', {
    defaultMessage: 'Selected',
  }),
  rulesList: i18n.translate('xpack.nightshift.automations.rulePicker.rulesList', {
    defaultMessage: 'Alert rules',
  }),
  tagsList: i18n.translate('xpack.nightshift.automations.rulePicker.tagsList', {
    defaultMessage: 'Rule tags',
  }),
  tagsHelp: i18n.translate('xpack.nightshift.automations.rulePicker.tagsHelp', {
    defaultMessage: 'A tag selects every rule with it, including rules added later.',
  }),
  tagsGroup: i18n.translate('xpack.nightshift.automations.rulePicker.tagsGroup', {
    defaultMessage: 'Tags · includes rules added later',
  }),
  rulesGroup: (count: number) =>
    i18n.translate('xpack.nightshift.automations.rulePicker.rulesGroup', {
      defaultMessage: 'Rules · {count} selected',
      values: { count },
    }),
  includedByTag: (tags: string) =>
    i18n.translate('xpack.nightshift.automations.rulePicker.includedByTag', {
      defaultMessage: 'Included by tag {tags}. Remove the tag to exclude this rule.',
      values: { tags },
    }),
  ruleTags: (tags: string) =>
    i18n.translate('xpack.nightshift.automations.rulePicker.ruleTags', {
      defaultMessage: 'Tags: {tags}',
      values: { tags },
    }),
  ruleCount: (count: number) =>
    i18n.translate('xpack.nightshift.automations.rulePicker.ruleCount', {
      defaultMessage: '{count, plural, one {# rule} other {# rules}}',
      values: { count },
    }),
  tagCount: (count: number) =>
    i18n.translate('xpack.nightshift.automations.rulePicker.tagCount', {
      defaultMessage: '{count, plural, one {# tag} other {# tags}}',
      values: { count },
    }),
  taggedPill: (tag: string) =>
    i18n.translate('xpack.nightshift.automations.rulePicker.taggedPill', {
      defaultMessage: 'Tagged {tag}',
      values: { tag },
    }),
  rulesNow: (count: number) =>
    i18n.translate('xpack.nightshift.automations.rulePicker.rulesNow', {
      defaultMessage: '{count, plural, one {# rule} other {# rules}} now',
      values: { count },
    }),
  loadError: i18n.translate('xpack.nightshift.automations.rulePicker.loadError', {
    defaultMessage: 'Unable to load rules.',
  }),
  clear: i18n.translate('xpack.nightshift.automations.rulePicker.clear', {
    defaultMessage: 'Clear',
  }),
  selectShown: (count: number) =>
    i18n.translate('xpack.nightshift.automations.rulePicker.selectShown', {
      defaultMessage: 'Select {count} shown',
      values: { count },
    }),
  deselectShown: (count: number) =>
    i18n.translate('xpack.nightshift.automations.rulePicker.deselectShown', {
      defaultMessage: 'Deselect {count} shown',
      values: { count },
    }),
  selectTag: (tag: string) =>
    i18n.translate('xpack.nightshift.automations.rulePicker.selectTag', {
      defaultMessage: 'Select tag {tag}, incl. future rules',
      values: { tag },
    }),
  removeTag: (tag: string) =>
    i18n.translate('xpack.nightshift.automations.rulePicker.removeTag', {
      defaultMessage: 'Remove tag {tag}',
      values: { tag },
    }),
  nothingSelected: i18n.translate('xpack.nightshift.automations.rulePicker.nothingSelected', {
    defaultMessage: 'Nothing selected yet. The trigger runs on alerts from any rule.',
  }),
  noRulesWithTag: (tag: string) =>
    i18n.translate('xpack.nightshift.automations.rulePicker.noRulesWithTag', {
      defaultMessage: 'No rules tagged {tag}.',
      values: { tag },
    }),
  noMatch: (kind: 'rules' | 'tags', query: string, tag: string) =>
    i18n.translate('xpack.nightshift.automations.rulePicker.noMatch', {
      defaultMessage:
        'No {kind, select, tags {tags} other {rules}} match “{query}”{tag, select, none {} other { tagged {tag}}}.',
      values: { kind, query, tag: tag || 'none' },
    }),
};

export const alertFilterLabels = {
  anyRuleType: i18n.translate('xpack.nightshift.automations.alertFilters.anyRuleType', {
    defaultMessage: 'any rule type',
  }),
  searchRuleTypes: i18n.translate('xpack.nightshift.automations.alertFilters.searchRuleTypes', {
    defaultMessage: 'Search rule types',
  }),
  ruleTypesLoadError: i18n.translate(
    'xpack.nightshift.automations.alertFilters.ruleTypesLoadError',
    { defaultMessage: 'Could not load rule types.' }
  ),
  ruleTypeCount: (count: number) =>
    i18n.translate('xpack.nightshift.automations.alertFilters.ruleTypeCount', {
      defaultMessage: '{count} rule types',
      values: { count },
    }),
  inActionGroup: i18n.translate('xpack.nightshift.automations.alertFilters.inActionGroup', {
    defaultMessage: 'in action group',
  }),
  searchActionGroups: i18n.translate(
    'xpack.nightshift.automations.alertFilters.searchActionGroups',
    { defaultMessage: 'Search action groups' }
  ),
  anyActionGroup: i18n.translate('xpack.nightshift.automations.alertFilters.anyActionGroup', {
    defaultMessage: 'any action group',
  }),
  withReason: i18n.translate('xpack.nightshift.automations.alertFilters.withReason', {
    defaultMessage: 'with reason',
  }),
  anyReason: i18n.translate('xpack.nightshift.automations.alertFilters.anyReason', {
    defaultMessage: 'Any reason',
  }),
  reasonContains: i18n.translate('xpack.nightshift.automations.alertFilters.reasonContains', {
    defaultMessage: 'Reason contains…',
  }),
  reasonMatches: i18n.translate('xpack.nightshift.automations.alertFilters.reasonMatches', {
    defaultMessage: 'Regular expression, for example ^CRITICAL:',
  }),
  reasonUnsupported: (ruleTypes: string) =>
    i18n.translate('xpack.nightshift.automations.alertFilters.reasonUnsupported', {
      defaultMessage:
        'Reason filters work for these rule types only: {ruleTypes}. Select only these rule types to filter by reason.',
      values: { ruleTypes },
    }),
  help: i18n.translate('xpack.nightshift.automations.alertFilters.help', {
    defaultMessage:
      'Rule type, action group and reason filters apply to Kibana rule alerts only. The reason is the alert message, for example "CRITICAL: The burn rate…". A rule type sets its action group when the alert becomes active.',
  }),
};
