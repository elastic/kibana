/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { AuthorComposition } from '@elastic/isomer-sdk/author';
import { i18n } from '@kbn/i18n';
import type { NotificationPhase } from '@kbn/nightshift-shared';
import { timeTagsToText } from '../lib';
import { primitives } from '../primitives';
import type { NightshiftNode } from '../primitives';
import { investigatingLabel, updatedLabel } from './labels';
import {
  renderCharts,
  renderContext,
  renderDetails,
  renderFailure,
  renderLeads,
  renderOpenAction,
  renderStatusTags,
  renderTitle,
  startedAt,
  triggerFacts,
} from './sections';
import type { NotifiableInvestigation } from './types';

const { Composition, toComposition } = primitives;

export interface InvestigationCompositionParams {
  investigation: NotifiableInvestigation;
  url: string;
  automationName?: string;
  phase?: NotificationPhase;
  reason?: string;
  /** Positions of the charts to show, the impact chart first; the rest are counted. */
  shownCharts?: readonly number[];
}

type InvestigationComposition = AuthorComposition<NightshiftNode>;

const timedOutLabel = (): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.timedOutLabel', {
    defaultMessage: 'Investigation timed out',
  });

const failedLabel = (): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.failedLabel', {
    defaultMessage: 'Investigation failed',
  });

const finishedLabel = (): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.finishedLabel', {
    defaultMessage: 'Finished',
  });

// The recorder writes times as `<time>` tags, which Slack would show as raw markup.
const withReadableTimes = (investigation: NotifiableInvestigation): NotifiableInvestigation => {
  const { summary, verdict, impact } = investigation;
  return {
    ...investigation,
    summary: summary && timeTagsToText(summary),
    verdict: verdict && timeTagsToText(verdict),
    impact: impact && {
      ...impact,
      summary: impact.summary && timeTagsToText(impact.summary),
      description: impact.description && timeTagsToText(impact.description),
      entities: impact.entities?.map(({ description, ...entity }) => ({
        ...entity,
        ...(description && { description: timeTagsToText(description) }),
      })),
    },
  };
};

const startedComposition = ({
  investigation,
  url,
  automationName,
}: InvestigationCompositionParams): InvestigationComposition =>
  toComposition(
    <Composition>
      {renderTitle(investigation, url)}
      {renderContext({
        moment: startedAt(investigation.created_at),
        facts: [{ text: `⏳ ${investigatingLabel()}` }],
        automationName,
      })}
      {renderOpenAction(url)}
    </Composition>
  );

const failedComposition = ({
  investigation,
  url,
  automationName,
  phase,
  reason,
}: InvestigationCompositionParams): InvestigationComposition => {
  const outcome = phase === 'timed_out' ? timedOutLabel() : failedLabel();
  return toComposition(
    <Composition>
      {renderTitle(investigation, url)}
      {renderContext({
        moment: startedAt(investigation.created_at),
        facts: [{ text: `⚠️ ${outcome}` }],
        automationName,
      })}
      {renderFailure(reason?.trim() || investigation.error?.trim() || outcome)}
      {renderOpenAction(url)}
    </Composition>
  );
};

const completedComposition = ({
  investigation,
  url,
  automationName,
  phase,
  shownCharts,
}: InvestigationCompositionParams): InvestigationComposition => {
  const readable = withReadableTimes(investigation);
  const {
    created_at: createdAt,
    updated_at: updatedAt,
    in_progress: inProgress,
    trigger,
  } = investigation;
  // The run that sends its own `completed` message is still in progress while it does.
  const finished = phase === 'completed' || !inProgress;
  return toComposition(
    <Composition>
      {renderTitle(investigation, url)}
      {renderStatusTags(investigation)}
      {renderContext({
        moment: updatedAt
          ? { at: updatedAt, label: finished ? finishedLabel() : updatedLabel() }
          : startedAt(createdAt),
        facts: triggerFacts(trigger),
        automationName,
      })}
      {renderLeads(readable, ['happened', 'impact'])}
      {renderCharts(readable, shownCharts)}
      {renderLeads(readable, ['conclusion'])}
      {renderDetails(readable)}
      {renderOpenAction(url)}
    </Composition>
  );
};

/** Lays an investigation's lifecycle message out as an Isomer composition. */
export const buildInvestigationComposition = (
  params: InvestigationCompositionParams
): InvestigationComposition => {
  const { phase = 'completed' } = params;
  if (phase === 'started') {
    return startedComposition(params);
  }
  if (phase === 'failed' || phase === 'timed_out') {
    return failedComposition(params);
  }
  return completedComposition(params);
};
