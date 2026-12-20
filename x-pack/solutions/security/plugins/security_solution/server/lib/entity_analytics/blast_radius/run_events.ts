/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import {
  millisToNanos,
  type IEvent,
  type IEventLogger,
  type IEventLogService,
} from '@kbn/event-log-plugin/server';
import type { WriteStep } from './write_blast_radius';

// A Kibana event log entry for the run and for each of its phases, and a log line for each phase,
// so every step of the daily job can be timed on any deployment. Each phase begins where the last
// one ended, and its counts are in the message. They only observe the run: the event logger queues
// and writes in the background.

export const BLAST_RADIUS_EVENT_PROVIDER = 'securitySolution.blastRadius';

const RUN = 'run';
const PHASES = [
  'crown-jewels',
  'walk',
  'choke-points',
  'write-details',
  'write-summaries',
  'clear-older-runs',
] as const;
export type RunEventPhase = (typeof PHASES)[number];

export const WRITE_STEP_PHASES: Readonly<Record<WriteStep, RunEventPhase>> = {
  writeDetails: 'write-details',
  writeSummaries: 'write-summaries',
  clearOlderRuns: 'clear-older-runs',
};

type Counts = Readonly<Record<string, number | string>>;

export interface RunEvents {
  /** Ends a phase, begun where the last one ended, at endedAt or now. */
  readonly endPhase: (phase: RunEventPhase, counts?: Counts, endedAt?: number) => void;
  /** Ends the run with the job's outcome and totals, and the error if it failed. */
  readonly endRun: (result: Counts & { readonly outcome: string }, error?: string) => void;
}

/** Registers the daily job's event log actions and returns its event logger. Call in setup. */
export const registerBlastRadiusEventLog = (eventLog: IEventLogService): IEventLogger => {
  eventLog.registerProviderActions(BLAST_RADIUS_EVENT_PROVIDER, [RUN, ...PHASES]);
  return eventLog.getLogger({
    event: { provider: BLAST_RADIUS_EVENT_PROVIDER },
  });
};

const toIso = (ms: number): string => new Date(ms).toISOString();

export const startRunEvents = ({
  eventLogger,
  logger,
  runId,
  namespace,
}: {
  eventLogger: IEventLogger;
  logger: Logger;
  runId: string;
  namespace: string;
}): RunEvents => {
  const runStartedAt = Date.now();
  let phaseStartedAt = runStartedAt;

  const logEvent = (
    action: string,
    startedAt: number,
    endedAt: number,
    message: string,
    error?: string
  ): void => {
    const event: IEvent = {
      message,
      event: {
        action,
        start: toIso(startedAt),
        end: toIso(endedAt),
        duration: millisToNanos(endedAt - startedAt),
        outcome: error ? 'failure' : 'success',
        ...(error ? { reason: error } : {}),
      },
      kibana: {
        space_ids: [namespace],
        task: { execution: { uuid: runId } },
      },
    };
    eventLogger.logEvent(event);
  };

  return {
    endPhase: (phase, counts = {}, endedAt = Date.now()) => {
      const seconds = (endedAt - phaseStartedAt) / 1000;
      const message = `Blast radius run ${runId} ${phase} took ${seconds} s ${JSON.stringify(
        counts
      )}`;
      logEvent(phase, phaseStartedAt, endedAt, message);
      logger.info(message);
      phaseStartedAt = endedAt;
    },
    endRun: (result, error) => {
      const message = `Blast radius run ${runId} ended: ${JSON.stringify(result)}`;
      logEvent(RUN, runStartedAt, Date.now(), message, error);
    },
  };
};
