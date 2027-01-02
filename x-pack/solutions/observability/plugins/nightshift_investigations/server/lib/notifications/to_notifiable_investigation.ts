/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Investigation } from '@kbn/agentic-investigations-plugin/common';
import type { NotifiableInvestigation } from '@kbn/nightshift-isomer';
import { SIGNIFICANT_EVENTS_ALERT_SOURCE } from '@kbn/significant-events-schema';

/**
 * The subject that started the investigation, named the way the investigation flyout names it. A
 * Slack thread is left unnamed, since the message can reach people outside the thread's channel.
 */
export const triggerOf = ([
  subject,
]: Investigation['subjects']): NotifiableInvestigation['trigger'] => {
  if (!subject) {
    return undefined;
  }
  const { type, id, summary, snapshot, via } = subject;
  const significant = type === 'alert' && snapshot?.source === SIGNIFICANT_EVENTS_ALERT_SOURCE;
  const names = {
    alert: snapshot?.rule_name ?? summary ?? id,
    significant_event: summary,
    manual: summary,
    slack_thread: undefined,
  };
  const title = names[type];
  return {
    type: significant ? 'significant_event' : type,
    ...(title && { title }),
    ...(via && { automated: true }),
  };
};

/**
 * A lifecycle message's view of an investigation. Until Agent Builder titles it, the title is the
 * run's `title` input; its recommendations are the pending proposals.
 */
export const toNotifiableInvestigation = (
  {
    id,
    title,
    title_pending: titlePending,
    created_at: createdAt,
    updated_at: updatedAt,
    in_progress: inProgress,
    metadata,
    subjects,
    impact,
    hypotheses,
    proposals,
  }: Investigation,
  fallbackTitle: string | undefined
): NotifiableInvestigation => ({
  investigation_id: id,
  title: titlePending ? (fallbackTitle ?? '') : title,
  created_at: createdAt,
  updated_at: updatedAt,
  in_progress: inProgress,
  status: metadata.status,
  trigger: triggerOf(subjects),
  ...(metadata.severity && { severity: metadata.severity }),
  ...(metadata.summary && { summary: metadata.summary }),
  ...(metadata.verdict && { verdict: metadata.verdict }),
  ...(impact && {
    impact: {
      ...(impact.summary && { summary: impact.summary }),
      entities: impact.entities.map(({ id: entityId, name, evidence }) => ({
        name: name ?? entityId,
        ...(evidence?.description && { description: evidence.description }),
        ...(evidence?.chart && { chart: evidence.chart }),
      })),
      ...(impact.evidence?.description && { description: impact.evidence.description }),
      ...(impact.evidence?.chart && { chart: impact.evidence.chart }),
    },
  }),
  ...(hypotheses?.hypotheses.length && {
    hypotheses: hypotheses.hypotheses.map(({ candidate, confidence, status, reason }) => ({
      candidate,
      confidence,
      status,
      ...(reason && { reason }),
    })),
  }),
  recommendations: proposals
    .filter(({ status }) => status === 'pending')
    .map(({ title: proposalTitle, impact: proposalImpact, confidence }) => ({
      title: proposalTitle,
      ...(proposalImpact && { impact: proposalImpact }),
      ...(confidence && { confidence }),
    })),
});
