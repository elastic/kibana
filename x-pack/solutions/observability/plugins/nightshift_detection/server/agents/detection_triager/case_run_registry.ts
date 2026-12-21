/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RunContext } from '@kbn/agent-builder-server';
import type { IDependencyMap } from '../../../common/dependency_map';
import type { EvidenceReader } from '../../lib/judge_case/evidence_reader';
import type { JudgeCase } from '../../lib/judge_case/judge_case_types';
import type { ReturnedRows } from './validate_answer';

/**
 * What the tools of one triager run may touch: the case, the run's reader and the maps they fill
 * for validation. Registered under the run's execution id before the agent starts, so a tool takes
 * its evidence from the case and never from the model.
 */
export interface CaseRunState {
  judgeCase: JudgeCase;
  reader: EvidenceReader;
  /** The Nightshift source the signal came from; the dependency map is read for it. */
  sourceId: string;
  dependencyMap?: IDependencyMap;
  /** Tool calls the case may still make. */
  toolCallsLeft: number;
  /** Rows `detection_read_case_evidence` returned, per evidence id. Written by the tool, read by validation. */
  returnedRows: Record<string, number>;
  /** `in_topology` per name `lookup_service_topology` was asked about; `null` when the map could not say. */
  dependencyLookups: Record<string, boolean | null>;
}

/** Keeps the state of the runs in flight on this node; a run runs locally, so memory is enough. */
export class CaseRunRegistry {
  private readonly runs = new Map<string, CaseRunState>();

  /** Registers a run and returns the function that releases it. */
  register(executionId: string, state: CaseRunState): () => void {
    this.runs.set(executionId, state);
    return () => {
      this.runs.delete(executionId);
    };
  }

  get(executionId: string): CaseRunState | undefined {
    return this.runs.get(executionId);
  }

  /** The state of the run a tool call belongs to; undefined for any other run. */
  forRun(runContext: RunContext): CaseRunState | undefined {
    const executionId = executionIdOf(runContext);
    return executionId === undefined ? undefined : this.runs.get(executionId);
  }

  /** The rows returned so far, for validation. */
  returnedRows(executionId: string): ReturnedRows {
    return { ...(this.runs.get(executionId)?.returnedRows ?? {}) };
  }
}

/** The execution id of the innermost agent of the run. */
export const executionIdOf = ({ stack }: RunContext): string | undefined => {
  for (let index = stack.length - 1; index >= 0; index--) {
    const entry = stack[index];
    if (entry.type === 'agent') return entry.executionId;
  }
  return undefined;
};
