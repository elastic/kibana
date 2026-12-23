/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { NightshiftSetupState } from '@kbn/significant-events-plugin/common';
import type { ConnectionState } from '../../automations/connections/types';

export type ChecklistItemStatus = 'done' | 'running' | 'pending' | 'failed';

export type AutomaticStepId = 'sources' | 'knowledge' | 'automation';
export type ManualStepId = 'github' | 'slack' | 'slackAutomation';

export interface ChecklistItem<Id extends string> {
  id: Id;
  status: ChecklistItemStatus;
  title: string;
  /** What happened or what is happening, or the reason a step failed. */
  detail?: string;
}

export interface AutomaticItem extends ChecklistItem<AutomaticStepId> {
  /** What the step does, shown until it has something to report. */
  description: string;
  /** The headline of a finished step: a short value and the line under it. */
  result?: { value: string; label: string };
}

const titles = {
  sources: i18n.translate('xpack.nightshift.homepageV2.setup.steps.sources.title', {
    defaultMessage: 'Find your data sources',
  }),
  knowledge: i18n.translate('xpack.nightshift.homepageV2.setup.steps.knowledge.title', {
    defaultMessage: 'Generate knowledge indicators',
  }),
  automation: i18n.translate('xpack.nightshift.homepageV2.setup.steps.automation.title', {
    defaultMessage: 'Investigate high and critical significant events and alerts',
  }),
  github: i18n.translate('xpack.nightshift.homepageV2.setup.steps.github.title', {
    defaultMessage: 'Connect GitHub',
  }),
  slack: i18n.translate('xpack.nightshift.homepageV2.setup.steps.slack.title', {
    defaultMessage: 'Connect Slack',
  }),
  slackAutomation: i18n.translate('xpack.nightshift.homepageV2.setup.steps.slackAutomation.title', {
    defaultMessage: 'Set up a Slack automation',
  }),
};

const descriptions: Record<AutomaticStepId, string> = {
  sources: i18n.translate('xpack.nightshift.homepageV2.setup.steps.sources.description', {
    defaultMessage:
      'It looks through the data in this cluster and creates a source for each one it finds.',
  }),
  knowledge: i18n.translate('xpack.nightshift.homepageV2.setup.steps.knowledge.description', {
    defaultMessage: 'It learns the services, dependencies and technologies behind each source.',
  }),
  automation: i18n.translate('xpack.nightshift.homepageV2.setup.steps.automation.description', {
    defaultMessage:
      'It investigates high and critical significant events and alerts on its own. Lower severities stay manual.',
  }),
};

const toStatus = (
  step: 'pending' | 'running' | 'completed' | 'failed' | 'skipped'
): ChecklistItemStatus => (step === 'completed' ? 'done' : step === 'skipped' ? 'pending' : step);

/** The steps the setup does on its own, read from the server state and the automations list. */
export const getAutomaticItems = ({
  setup,
  hasSignificantEventsAutomation,
}: {
  setup: NightshiftSetupState | undefined;
  hasSignificantEventsAutomation: boolean;
}): AutomaticItem[] => {
  const discovery = setup?.discovery;
  const generation = setup?.generation;

  const sources: AutomaticItem = {
    id: 'sources',
    title: titles.sources,
    description: descriptions.sources,
    status: discovery ? toStatus(discovery.status) : 'pending',
  };
  if (discovery?.status === 'running') {
    sources.detail = i18n.translate('xpack.nightshift.homepageV2.setup.steps.sources.running', {
      defaultMessage: 'Discovering sources…',
    });
  } else if (discovery?.status === 'failed') {
    sources.detail = discovery.error?.message;
  } else if (discovery?.status === 'completed') {
    const created = discovery.createdSourceIds.length;
    sources.detail =
      created > 0
        ? i18n.translate('xpack.nightshift.homepageV2.setup.steps.sources.created', {
            defaultMessage: '{count, plural, one {# source} other {# sources}} created',
            values: { count: created },
          })
        : i18n.translate('xpack.nightshift.homepageV2.setup.steps.sources.nothingNew', {
            defaultMessage: 'No new sources found, your data is already covered',
          });
    if (created > 0) {
      sources.result = {
        value: String(created),
        label: i18n.translate('xpack.nightshift.homepageV2.setup.steps.sources.resultLabel', {
          defaultMessage: '{count, plural, one {source} other {sources}} created',
          values: { count: created },
        }),
      };
    }
  }

  const knowledge: AutomaticItem = {
    id: 'knowledge',
    title: titles.knowledge,
    description: descriptions.knowledge,
    // Skipped means there was nothing to generate for: done once the sources were looked at.
    status:
      generation?.status === 'skipped' && discovery?.status === 'completed'
        ? 'done'
        : generation
          ? toStatus(generation.status)
          : 'pending',
  };
  if (generation?.status === 'running') {
    knowledge.detail = i18n.translate('xpack.nightshift.homepageV2.setup.steps.knowledge.running', {
      defaultMessage: 'Generating…',
    });
  } else if (generation?.status === 'failed') {
    knowledge.detail = generation.error?.message;
  } else if (generation?.status === 'completed') {
    knowledge.detail = i18n.translate('xpack.nightshift.homepageV2.setup.steps.knowledge.started', {
      defaultMessage:
        'Started for {count, plural, one {# source} other {# sources}}. Follow it on the Sources page.',
      values: { count: generation.scheduledSourceIds.length },
    });
    knowledge.result = {
      value: i18n.translate('xpack.nightshift.homepageV2.setup.steps.knowledge.resultValue', {
        defaultMessage: 'Started',
      }),
      label: i18n.translate('xpack.nightshift.homepageV2.setup.steps.knowledge.resultLabel', {
        defaultMessage: 'for {count, plural, one {# source} other {# sources}}',
        values: { count: generation.scheduledSourceIds.length },
      }),
    };
  } else if (generation?.status === 'skipped' && discovery?.status === 'completed') {
    knowledge.detail = i18n.translate(
      'xpack.nightshift.homepageV2.setup.steps.knowledge.nothingNew',
      {
        defaultMessage: 'Nothing new to generate',
      }
    );
  }

  return [
    sources,
    knowledge,
    {
      id: 'automation',
      title: titles.automation,
      description: descriptions.automation,
      status: hasSignificantEventsAutomation ? 'done' : 'pending',
      detail: hasSignificantEventsAutomation
        ? i18n.translate('xpack.nightshift.homepageV2.setup.steps.automation.done', {
            defaultMessage: 'Lower severities stay manual',
          })
        : undefined,
      result: hasSignificantEventsAutomation
        ? {
            value: i18n.translate(
              'xpack.nightshift.homepageV2.setup.steps.automation.resultValue',
              {
                defaultMessage: 'On',
              }
            ),
            label: i18n.translate(
              'xpack.nightshift.homepageV2.setup.steps.automation.resultLabel',
              {
                defaultMessage: 'for high and critical',
              }
            ),
          }
        : undefined,
    },
  ];
};

/** Why a tool cannot be connected in this deployment. */
export const unavailableDetail = {
  github: i18n.translate('xpack.nightshift.homepageV2.setup.steps.github.unavailable', {
    defaultMessage: 'No GitHub connector is available yet. Ask an admin to add one in Connectors.',
  }),
  slack: i18n.translate('xpack.nightshift.homepageV2.setup.steps.slack.unavailable', {
    defaultMessage: 'Slack is not available in this deployment yet.',
  }),
};

const fromConnection = (id: 'github' | 'slack', { status, detail }: ConnectionState) => ({
  id,
  title: titles[id],
  status: (status === 'connected'
    ? 'done'
    : status === 'loading'
      ? 'running'
      : 'pending') as ChecklistItemStatus,
  detail: status === 'unavailable' ? unavailableDetail[id] : detail,
});

/**
 * The steps that need the user. All of them are always listed. An integration the deployment does
 * not offer stays on the list with the reason, so the user sees the whole picture.
 */
export const getManualItems = ({
  github,
  slack,
  hasSlackAutomation,
}: {
  github: ConnectionState;
  slack: ConnectionState;
  hasSlackAutomation: boolean;
}): Array<ChecklistItem<ManualStepId>> => [
  fromConnection('github', github),
  fromConnection('slack', slack),
  {
    id: 'slackAutomation',
    title: titles.slackAutomation,
    status: hasSlackAutomation ? 'done' : 'pending',
    detail:
      !hasSlackAutomation && slack.status === 'unavailable' ? unavailableDetail.slack : undefined,
  },
];

/**
 * How many of the tools are connected. Slack counts once it also has an automation that uses it.
 * A tool the deployment does not offer is left out, so the count can reach its total.
 */
export const getToolsProgress = ({
  github,
  slack,
  hasSlackAutomation: slackHasAutomation,
}: {
  github: ConnectionState;
  slack: ConnectionState;
  hasSlackAutomation: boolean;
}): { done: number; total: number } => {
  const tools = [
    { isAvailable: github.status !== 'unavailable', isDone: github.status === 'connected' },
    {
      isAvailable: slack.status !== 'unavailable',
      isDone: slack.status === 'connected' && slackHasAutomation,
    },
  ].filter(({ isAvailable }) => isAvailable);
  return { done: tools.filter(({ isDone }) => isDone).length, total: tools.length };
};

interface SlackAwareAutomation {
  trigger: { rows: ReadonlyArray<{ kind: string }> };
  completions: ReadonlyArray<{ action?: string }>;
}

/** An automation counts as a Slack automation when it listens to Slack or posts to it. */
export const hasSlackAutomation = (automations: readonly SlackAwareAutomation[]): boolean =>
  automations.some(
    ({ trigger, completions }) =>
      trigger.rows.some(({ kind }) => kind === 'slack') ||
      completions.some(({ action }) => action === 'post_to_slack')
  );

export const isChecklistComplete = (
  items: ReadonlyArray<{ status: ChecklistItemStatus }>
): boolean => items.length > 0 && items.every(({ status }) => status === 'done');
