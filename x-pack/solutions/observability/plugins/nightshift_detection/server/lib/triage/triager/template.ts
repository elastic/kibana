/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Severity } from '@kbn/significant-events-schema';
import { TRIAGER_ANSWER_LIMITS } from '../../../../common/detection_triager_answer';
import type { TemplateAnswer } from '../../../../common/detection_triage';
import type { BaselineComparisonResult } from '../../../../common/baseline_comparison';
import type { CaseEventSummary, TriagerCase } from '../../triager_case/triager_case_types';

/** Nothing is confirmed without the triager, and no severity floor exists yet, so the template never rates above `medium`. */
export const TEMPLATE_SEVERITY: Severity = 'medium';

/** The members of related events the summary names; the rest are counted. */
const MAX_LISTED_MEMBERS = 5;

interface TemplateMember {
  title: string;
  entity: { type: string; name: string };
  importance: number;
}

const BASELINE_WORDS: Record<BaselineComparisonResult['comparison'], string> = {
  above_normal: 'above normal',
  within_normal: 'within normal',
  warming_up: 'too little history to say what is normal',
  not_compared: 'not compared with normal',
};

const describeMeasure = (
  { measure }: Pick<TriagerCase['signal'], 'measure'>,
  baseline: BaselineComparisonResult | undefined
): string => {
  const value =
    measure.value === undefined
      ? 'no data'
      : `${measure.value} ${measure.unit}${measure.meaning ? ` (${measure.meaning})` : ''}`;
  if (!baseline) {
    return `${value}; normal not available`;
  }
  const normal =
    baseline.median === null
      ? ''
      : `, normal is about ${baseline.median} ${measure.unit}${
          baseline.threshold === null ? '' : ` and up to ${baseline.threshold}`
        }`;
  return `${value} (${BASELINE_WORDS[baseline.comparison]}${normal})`;
};

const getRelatedEvents = ({
  candidates,
  closed_event: closedEvent,
}: TriagerCase): CaseEventSummary[] => [
  ...(candidates ?? []).map(({ event }) => event),
  ...(closedEvent ? [closedEvent] : []),
];

/** The member with the highest importance; the signal wins a tie, then the earlier member. */
const getWorstMember = (members: TemplateMember[]): TemplateMember =>
  members.reduce((worst, member) => (member.importance > worst.importance ? member : worst));

/**
 * The title names the signal, or the most important member when the engine has assigned an event.
 * The summary describes the measurement, candidate events or assignment, and the template's limits.
 */
export const buildTemplate = ({
  triagerCase,
  baseline,
}: {
  triagerCase: TriagerCase;
  baseline?: BaselineComparisonResult;
}): TemplateAnswer => {
  const { signal, assigned_event: assignment } = triagerCase;
  const establishedRelationship = assignment?.relationship;
  const relatedEvents = getRelatedEvents(triagerCase).filter(
    ({ id }) => !assignment || id === assignment.event_id
  );
  const relatedMembers = relatedEvents.flatMap(({ members }) => members);
  const headline = assignment ? getWorstMember([signal, ...relatedMembers]) : signal;
  const { title_max_length: titleLimit, summary_max_length: summaryLimit } = TRIAGER_ANSWER_LIMITS;
  const suffixLimit = Math.max(Math.floor(titleLimit / 2), titleLimit - headline.title.length);
  const serviceSuffix = ` (${headline.entity.name.slice(0, suffixLimit - 3)})`;
  const listed = relatedMembers
    .slice(0, MAX_LISTED_MEMBERS)
    .map(({ title, entity, measure, baseline: memberBaseline }) =>
      measure
        ? `${title} (${entity.name}): ${describeMeasure({ measure }, memberBaseline)}`
        : `${title} (${entity.name}): measurement not available`
    );
  const omitted = relatedMembers.length - listed.length;

  const relationship = {
    joined: 'Triage joined the signal to the event.',
    reopened: 'Triage reopened the event for this series.',
  };
  const lines = [
    `${signal.title} on ${signal.entity.type} ${signal.entity.name}: ${describeMeasure(
      signal,
      baseline
    )}.`,
    ...(relatedEvents.length > 0
      ? [
          `${establishedRelationship ? 'Related event' : 'It may relate to'} ${relatedEvents
            .map(({ title }) => title)
            .join('; ')}${
            listed.length > 0
              ? `, whose members are ${listed.join('; ')}${omitted > 0 ? ` and ${omitted} more` : ''}`
              : ''
          }. ${establishedRelationship ? relationship[establishedRelationship] : 'The join was not confirmed.'}`,
        ]
      : []),
  ];
  const disclosure = establishedRelationship
    ? ' Written without a model: the severity is not confirmed.'
    : ' Written without a model: the severity and any join are not confirmed.';
  return {
    title: `${headline.title.slice(0, titleLimit - serviceSuffix.length)}${serviceSuffix}`,
    summary: lines.join(' ').slice(0, summaryLimit - disclosure.length) + disclosure,
    severity: TEMPLATE_SEVERITY,
  };
};
