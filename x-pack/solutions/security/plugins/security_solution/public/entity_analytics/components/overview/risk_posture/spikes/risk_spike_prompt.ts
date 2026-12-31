/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RiskSpikeMover } from '../queries/risk_spike_movers_query';
import type { RiskSpike } from './detect_risk_spikes';
import type { RiskSpikeDetailsState } from './use_risk_spike_details';

const MAX_NAME_LENGTH = 100;

const ENTITIES_UNAVAILABLE =
  'The list of entities that moved could not be loaded. Help me identify which entities moved into high or critical risk in this period.';
const NOT_SETTLED =
  'Note: there is not enough data after this rise to say whether it lasted or fell back.';
const ASK =
  'Explain what is behind the rise (new alerts, watchlist changes or asset criticality changes), what these entities have in common, and what to check first.';

const getIntro = (countBefore: number, countAfter: number, start: string, end: string): string =>
  `Investigate a spike in entity risk. Critical- and high-risk entities rose from ${countBefore} to ${countAfter} between ${start} and ${end}.`;

const getMovedIn = (movedIn: number): string =>
  `${movedIn} ${
    movedIn === 1 ? 'entity' : 'entities'
  } moved into high or critical risk in this period. The ones whose risk score rose the most are listed below, biggest first:`;

const getRest = (rest: number): string => `and ${rest} more.`;

/**
 * An entity name goes into the prompt as data: on one line, cut short, 
 * and without the backticks that could end the block it sits in.
 */
const toPromptName = (name: string): string => {
  const oneLine = name.replace(/\s+/g, ' ').replaceAll('`', "'").trim();
  return oneLine.length > MAX_NAME_LENGTH ? `${oneLine.slice(0, MAX_NAME_LENGTH)}…` : oneLine;
};

const toEntityLine = ({ name, type, scoreChange }: RiskSpikeMover): string =>
  `- ${toPromptName(name)}${type ? ` (${type})` : ''}, score up ${scoreChange.toFixed(1)}`;

interface RiskSpikePromptInput {
  spike: RiskSpike;
  startTimeLabel: string;
  endTimeLabel: string;
  state: RiskSpikeDetailsState;
}

export const buildRiskSpikePrompt = ({
  spike,
  startTimeLabel,
  endTimeLabel,
  state,
}: RiskSpikePromptInput): string => {
  const { countBefore, countAfter, isSettled } = spike;
  const entities = (() => {
    if (state.status !== 'ready') return ENTITIES_UNAVAILABLE;
    const { movedIn, movers } = state.details;
    if (movedIn === 0) return null;
    const rest = movedIn - movers.length;
    return [
      getMovedIn(movedIn),
      '```',
      ...movers.map(toEntityLine),
      '```',
      ...(rest > 0 ? [getRest(rest)] : []),
    ].join('\n');
  })();

  return [
    getIntro(countBefore, countAfter, startTimeLabel, endTimeLabel),
    isSettled ? null : NOT_SETTLED,
    entities,
    ASK,
  ]
    .filter((part): part is string => part !== null)
    .join('\n\n');
};
