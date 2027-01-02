/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Copy for the per-Worker settings page.
 *
 * The API carries ids only, so every autonomy level resolves to a message here.
 * Keep AUTONOMY_LEVEL_NAMES in step with WATCH_AUTONOMY_LEVELS.
 */

import { i18n } from '@kbn/i18n';

/* -------------------------------------------------------------------------- */
/* Header                                                                     */
/* -------------------------------------------------------------------------- */

export const ENABLED_SWITCH_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.enabledSwitch',
  {
    defaultMessage: 'Enabled',
  }
);

export const VIEW_EXECUTIONS = i18n.translate('xpack.alertzero.watches.settings.viewExecutions', {
  defaultMessage: 'View executions',
});

export const viewExecutionsAriaLabel = (workerName: string) =>
  i18n.translate('xpack.alertzero.watches.settings.viewExecutionsAriaLabel', {
    defaultMessage: 'View executions for {workerName}',
    values: { workerName },
  });

export const workerWarningAriaLabel = (workerName: string): string =>
  i18n.translate('xpack.alertzero.watches.settings.workerWarningAriaLabel', {
    defaultMessage: 'Warnings for {workerName}',
    values: { workerName },
  });

export const READ_ONLY_CALLOUT_MESSAGE = i18n.translate(
  'xpack.alertzero.watches.settings.readOnlyCalloutMessage',
  {
    defaultMessage:
      'You have read-only access to Watch settings. Ask an administrator for the required privilege.',
  }
);

export const READ_ONLY_TOOLTIP = i18n.translate(
  'xpack.alertzero.watches.settings.readOnlyTooltip',
  {
    defaultMessage: 'Read-only access',
  }
);

export const UNSAVED_CHANGES_BADGE_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.unsavedChangesBadgeLabel',
  { defaultMessage: 'Unsaved changes' }
);

export const NO_CHANGES_TO_SAVE_TOOLTIP = i18n.translate(
  'xpack.alertzero.watches.settings.noChangesToSaveTooltip',
  { defaultMessage: 'No changes to save' }
);

export const KEEP_EDITING_BUTTON_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.keepEditingButtonLabel',
  { defaultMessage: 'Keep editing' }
);

export const LEAVE_PROMPT_TITLE = i18n.translate(
  'xpack.alertzero.watches.settings.leavePromptTitle',
  { defaultMessage: 'Leave without saving?' }
);

export const LEAVE_PROMPT_DESCRIPTION = i18n.translate(
  'xpack.alertzero.watches.settings.leavePromptDescription',
  {
    defaultMessage:
      'You have unsaved changes on this Watch. If you leave, those changes will be lost unless you save first.',
  }
);

export const LEAVE_PROMPT_CONFIRM_BUTTON_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.leavePromptConfirmButtonLabel',
  { defaultMessage: 'Leave without saving' }
);

export const DISCARD_CONFIRM_TITLE = i18n.translate(
  'xpack.alertzero.watches.settings.discardConfirmTitle',
  { defaultMessage: 'Discard unsaved changes?' }
);

export const DISCARD_CONFIRM_DESCRIPTION = i18n.translate(
  'xpack.alertzero.watches.settings.discardConfirmDescription',
  { defaultMessage: 'The following Workers have unsaved changes that will be lost:' }
);

export const DISCARD_CONFIRM_BUTTON_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.discardConfirmButtonLabel',
  { defaultMessage: 'Discard' }
);

/** Shown instead of navigating when managed workflows are hidden in this space. */
export const MANAGED_WORKFLOWS_DISABLED_POPOVER_TITLE = i18n.translate(
  'xpack.alertzero.watches.settings.managedWorkflowsDisabledPopoverTitle',
  { defaultMessage: 'Managed workflows are turned off' }
);

export const MANAGED_WORKFLOWS_DISABLED_BODY = i18n.translate(
  'xpack.alertzero.watches.settings.managedWorkflowsDisabledBody',
  {
    defaultMessage:
      'Execution history lives in Managed workflows, which is turned off for this space.',
  }
);

export const MANAGED_WORKFLOWS_DISABLED_DISMISS = i18n.translate(
  'xpack.alertzero.watches.settings.managedWorkflowsDisabledDismiss',
  { defaultMessage: 'Not now' }
);

export const MANAGED_WORKFLOWS_DISABLED_OPEN_SETTINGS = i18n.translate(
  'xpack.alertzero.watches.settings.managedWorkflowsDisabledOpenSettings',
  { defaultMessage: 'Open Advanced Settings' }
);

/** Read-only spaces get no popover, so the requirement is stated on the link itself. */
export const MANAGED_WORKFLOWS_REQUIRED_TOOLTIP = i18n.translate(
  'xpack.alertzero.watches.settings.managedWorkflowsRequiredTooltip',
  {
    defaultMessage: 'Requires Managed workflows. Ask an admin to enable it in Advanced Settings.',
  }
);

export const MANAGED_WORKFLOW_EXECUTIONS_PERMISSION_TOOLTIP = i18n.translate(
  'xpack.alertzero.watches.settings.managedWorkflowExecutionsPermissionTooltip',
  { defaultMessage: 'Requires permission to view managed workflow executions.' }
);

export const SAVE_WATCH_SETTINGS = i18n.translate(
  'xpack.alertzero.watches.settings.saveWatchSettings',
  { defaultMessage: 'Save' }
);

export const DISCARD_WATCH_SETTINGS = i18n.translate(
  'xpack.alertzero.watches.settings.discardWatchSettings',
  { defaultMessage: 'Discard' }
);

export const WORKER_SETTINGS_SAVE_ERROR = i18n.translate(
  'xpack.alertzero.watches.settings.worker.saveError',
  { defaultMessage: 'Could not save this Worker. Other saved changes were kept.' }
);

export const WORKER_DOCS_LINK_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.worker.docsLinkLabel',
  { defaultMessage: 'Learn more' }
);

export const WATCH_SETTINGS_INVALID = i18n.translate(
  'xpack.alertzero.watches.settings.invalidDrafts',
  { defaultMessage: 'Fix invalid settings before saving.' }
);

/* -------------------------------------------------------------------------- */
/* Models                                                                     */
/* -------------------------------------------------------------------------- */

export const FEATURE_SETTINGS_LINK = i18n.translate(
  'xpack.alertzero.watches.settings.featureSettingsLink',
  { defaultMessage: 'Feature settings' }
);

export const MODELS_LABEL = i18n.translate('xpack.alertzero.watches.settings.models.label', {
  defaultMessage: 'Models',
});

export const NO_MODEL_REASON_PLAIN = i18n.translate(
  'xpack.alertzero.watches.settings.worker.blockingReason.noModelPlain',
  {
    defaultMessage:
      'Some AI-powered steps in this Worker may not be configured. Check Feature settings below.',
  }
);

export const CONTEXT_ENGINE_REASON_PLAIN = i18n.translate(
  'xpack.alertzero.watches.settings.worker.blockingReason.contextEngineDisabledPlain',
  {
    defaultMessage:
      'This Worker needs Context Engine, which is off. Turn on contextEngine:enabled in Advanced Settings.',
  }
);

export const ELASTIC_DEFEND_REASON_PLAIN = i18n.translate(
  'xpack.alertzero.watches.settings.worker.blockingReason.elasticDefendMissingPlain',
  {
    defaultMessage:
      'This Worker needs Elastic Defend, and no Elastic Defend policy exists. Add the Elastic Defend integration in Integrations.',
  }
);

export const ADVANCED_SETTINGS_LINK = i18n.translate(
  'xpack.alertzero.watches.settings.advancedSettingsLink',
  { defaultMessage: 'Advanced Settings' }
);

export const INTEGRATIONS_LINK = i18n.translate(
  'xpack.alertzero.watches.settings.integrationsLink',
  {
    defaultMessage: 'Integrations',
  }
);

/* -------------------------------------------------------------------------- */
/* Section headings                                                           */
/* -------------------------------------------------------------------------- */

export const AUTONOMY_SECTION_TITLE = i18n.translate(
  'xpack.alertzero.watches.settings.autonomy.sectionTitle',
  { defaultMessage: 'Autonomy' }
);

export const WORKER_SETTINGS_UNAVAILABLE = i18n.translate(
  'xpack.alertzero.watches.settings.worker.unavailable',
  { defaultMessage: 'Settings could not be read; reload and try again' }
);

/* -------------------------------------------------------------------------- */
/* Autonomy                                                                   */
/* -------------------------------------------------------------------------- */

export const AUTONOMY_LEVEL_NAMES: Record<string, string> = {
  manual: i18n.translate('xpack.alertzero.watches.settings.autonomy.manual.name', {
    defaultMessage: 'Manual',
  }),
  assisted: i18n.translate('xpack.alertzero.watches.settings.autonomy.assisted.name', {
    defaultMessage: 'Assisted',
  }),
  supervised: i18n.translate('xpack.alertzero.watches.settings.autonomy.supervised.name', {
    defaultMessage: 'Supervised',
  }),
};

export const autonomyLevelName = (levelId: string): string =>
  AUTONOMY_LEVEL_NAMES[levelId] ?? levelId;

export const AUTONOMY_ACTOR_WORKER = i18n.translate(
  'xpack.alertzero.watches.settings.autonomy.actor.worker',
  { defaultMessage: 'Worker' }
);

export const AUTONOMY_ACTOR_YOU = i18n.translate(
  'xpack.alertzero.watches.settings.autonomy.actor.you',
  { defaultMessage: 'You' }
);

export const AUTONOMY_RADIOGROUP_ARIA_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.autonomy.radiogroupAriaLabel',
  { defaultMessage: 'Autonomy level' }
);

/* -------------------------------------------------------------------------- */
/* Trigger row and Workers empty state                                        */
/* -------------------------------------------------------------------------- */

export const scheduleUnitDays = (amount: number) =>
  i18n.translate('xpack.alertzero.watches.settings.trigger.unit.days', {
    defaultMessage: '{amount, plural, one {day} other {days}}',
    values: { amount },
  });

export const scheduleUnitHours = (amount: number) =>
  i18n.translate('xpack.alertzero.watches.settings.trigger.unit.hours', {
    defaultMessage: '{amount, plural, one {hour} other {hours}}',
    values: { amount },
  });

export const scheduleUnitMinutes = (amount: number) =>
  i18n.translate('xpack.alertzero.watches.settings.trigger.unit.minutes', {
    defaultMessage: '{amount, plural, one {minute} other {minutes}}',
    values: { amount },
  });

export const TRIGGER_AMOUNT_ARIA_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.trigger.amountAriaLabel',
  { defaultMessage: 'Interval amount' }
);

export const TRIGGER_EVERY = i18n.translate('xpack.alertzero.watches.settings.trigger.every', {
  defaultMessage: 'Runs every',
});

export const TRIGGER_HELP_TEXT = i18n.translate(
  'xpack.alertzero.watches.settings.trigger.helpText',
  { defaultMessage: 'Set how often this Worker runs.' }
);

export const TRIGGER_HELP_READ_ONLY_4H = i18n.translate(
  'xpack.alertzero.watches.settings.trigger.helpTextReadOnly4h',
  {
    defaultMessage: 'The interval is fixed.',
  }
);

export const TRIGGER_LABEL = i18n.translate('xpack.alertzero.watches.settings.trigger.label', {
  defaultMessage: 'Schedule',
});

export const TRIGGER_UNIT_ARIA_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.trigger.unitAriaLabel',
  { defaultMessage: 'Interval unit' }
);

export const WORKERS_EMPTY_BODY = i18n.translate(
  'xpack.alertzero.watches.settings.workers.empty.body',
  {
    defaultMessage: 'This Watch has no Workers yet.',
  }
);

export const WORKERS_EMPTY_TITLE = i18n.translate(
  'xpack.alertzero.watches.settings.workers.empty.title',
  {
    defaultMessage: 'No Workers in this Watch',
  }
);
