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
import type { Severity } from '@kbn/significant-events-schema';
import { timeTagsToText } from '../lib';
import { primitives } from '../primitives';
import type { NightshiftNode } from '../primitives';
import {
  renderCharts,
  renderContext,
  renderDetails,
  renderFailure,
  renderLeads,
  renderOpenAction,
  renderTitle,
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

// The only severity label map lives in the nightshift public plugin, which the server cannot import.
const SEVERITY_LABELS: Record<Severity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

const severityText = (severity?: Severity): string =>
  severity ? `Severity: ${SEVERITY_LABELS[severity]}` : '';

const timedOutLabel = (): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.timedOutLabel', {
    defaultMessage: 'Investigation timed out',
  });

// The recorder writes times as `<time>` tags, which Slack would show as raw markup.
const withReadableTimes = (investigation: NotifiableInvestigation): NotifiableInvestigation => {
  const { summary, verdict, impact, hypotheses } = investigation;
  return {
    ...investigation,
    summary: summary && timeTagsToText(summary),
    verdict: verdict && timeTagsToText(verdict),
    impact: impact && { ...impact, summary: impact.summary && timeTagsToText(impact.summary) },
    hypotheses: hypotheses?.map((hypothesis) => ({
      ...hypothesis,
      reason: hypothesis.reason && timeTagsToText(hypothesis.reason),
    })),
  };
};

const startedComposition = ({
  investigation,
  url,
  automationName,
}: InvestigationCompositionParams): InvestigationComposition =>
  toComposition(
    <Composition>
      {renderTitle(investigation)}
      {renderContext('⏳ Investigating…', automationName)}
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
  const outcome = phase === 'timed_out' ? timedOutLabel() : 'Investigation failed';
  return toComposition(
    <Composition>
      {renderTitle(investigation)}
      {renderContext(`⚠️ ${outcome}`, automationName)}
      {renderFailure(reason?.trim() || investigation.error?.trim() || outcome)}
      {renderOpenAction(url)}
    </Composition>
  );
};

const completedComposition = ({
  investigation,
  url,
  automationName,
  shownCharts,
}: InvestigationCompositionParams): InvestigationComposition => {
  const readable = withReadableTimes(investigation);
  return toComposition(
    <Composition>
      {renderTitle(investigation)}
      {renderContext(severityText(investigation.severity), automationName)}
      {renderLeads(readable)}
      {renderCharts(readable, shownCharts)}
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
