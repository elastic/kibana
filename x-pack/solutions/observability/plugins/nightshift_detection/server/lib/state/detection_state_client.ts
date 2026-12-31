/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ISavedObjectsRepository } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { StateConflictError } from '../errors/state_conflict_error';
import {
  DETECTION_STATE_SO_TYPE,
  type GeneratorStateAttributes,
  type TriagerBudgetAttributes,
} from './detection_state_saved_object';

function getGeneratorStateId(strategyId: string) {
  return `generator_state:${strategyId}`;
}

const TRIAGE_QUEUE_STATE_ID = 'triage_queue_scan';
const TRIAGER_BUDGET_STATE_ID = 'triager_budget';
const BUDGET_WRITE_ATTEMPTS = 3;

const getEnqueueStateId = (strategyId: string): string => `triage_enqueue:${strategyId}`;

/** A write that lost to another writer, or whose object is gone since it was read. */
function isLostWrite(error: unknown, { updating }: { updating: boolean }) {
  return (
    error instanceof Error &&
    (SavedObjectsErrorHelpers.isConflictError(error) ||
      (updating && SavedObjectsErrorHelpers.isNotFoundError(error)))
  );
}

/**
 * The engine's checkpoints in hidden saved objects, for generator windows and the triage queue. The
 * space is the namespace of the saved object, so a space's state goes with the space. A conditional
 * write is a saved object `version` match, and creating an object that exists is a conflict.
 */
export class DetectionStateClient {
  constructor(private readonly repository: ISavedObjectsRepository) {}

  /**
   * The end of the last fully processed minute of each strategy, in epoch milliseconds. A strategy
   * that never ran is absent.
   */
  public async readGeneratorStates({
    spaceId,
    strategyIds,
  }: {
    spaceId: string;
    strategyIds: string[];
  }): Promise<Map<string, number>> {
    return this.readCheckpoints({ spaceId, strategyIds, getId: getGeneratorStateId });
  }

  /** Resumes from the latest enqueue or the last publication made by an older engine. */
  public async readEnqueueCheckpoints({
    spaceId,
    strategyIds,
  }: {
    spaceId: string;
    strategyIds: string[];
  }): Promise<Map<string, number>> {
    const [published, queued] = await Promise.all([
      this.readGeneratorStates({ spaceId, strategyIds }),
      this.readCheckpoints({ spaceId, strategyIds, getId: getEnqueueStateId }),
    ]);
    for (const [strategy, checkpoint] of queued) {
      published.set(strategy, Math.max(published.get(strategy) ?? checkpoint, checkpoint));
    }
    return published;
  }

  private async readCheckpoints({
    spaceId,
    strategyIds,
    getId,
  }: {
    spaceId: string;
    strategyIds: string[];
    getId(strategyId: string): string;
  }): Promise<Map<string, number>> {
    const { saved_objects: objects } = await this.repository.bulkGet<GeneratorStateAttributes>(
      strategyIds.map((strategyId) => ({
        type: DETECTION_STATE_SO_TYPE,
        id: getId(strategyId),
      })),
      { namespace: spaceId }
    );

    // A bulk get reports an item that failed to read as not found, so an absence is only believed
    // after a plain get, which throws on a real failure. Otherwise a checkpoint that is unreadable
    // for a moment would look like a strategy that never ran, and its backlog would be skipped.
    const checkpoints = await Promise.all(
      objects.map(async (object, index) => {
        const strategyId = strategyIds[index];
        const found =
          'error' in object
            ? await this.getObject<GeneratorStateAttributes>({
                spaceId,
                id: getId(strategyId),
              })
            : object;

        return found ? ([strategyId, found.attributes.processed_until] as const) : undefined;
      })
    );

    return new Map(checkpoints.filter((checkpoint) => checkpoint !== undefined));
  }

  public async advanceEnqueueCheckpoint({
    spaceId,
    strategyId,
    processedUntil,
  }: {
    spaceId: string;
    strategyId: string;
    processedUntil: number;
  }): Promise<void> {
    await this.advanceCheckpoint({ spaceId, id: getEnqueueStateId(strategyId), processedUntil });
  }

  /** Reserves a call before invocation, even if the tick later loses its lock or summary. */
  public async reserveTriagerCall({
    spaceId,
    now,
    limit,
  }: {
    spaceId: string;
    now: number;
    limit: number;
  }): Promise<boolean> {
    const dayStart = new Date(now).setUTCHours(0, 0, 0, 0);
    for (let attempt = 0; attempt < BUDGET_WRITE_ATTEMPTS; attempt++) {
      const current = await this.getObject<TriagerBudgetAttributes>({
        spaceId,
        id: TRIAGER_BUDGET_STATE_ID,
      });
      if (current && current.attributes.day_start > dayStart) {
        return false;
      }
      const calls = current?.attributes.day_start === dayStart ? current.attributes.calls : 0;
      if (calls >= limit) {
        return false;
      }
      try {
        await this.writeState(
          spaceId,
          TRIAGER_BUDGET_STATE_ID,
          { day_start: dayStart, calls: calls + 1 },
          current
        );
        return true;
      } catch (error) {
        if (!(error instanceof StateConflictError)) {
          throw error;
        }
      }
    }
    return false;
  }

  /**
   * Moves a strategy's generator state forward. It never moves back, so a late writer cannot undo
   * the progress of a newer run.
   *
   * @throws StateConflictError when another writer changed the generator state between this read
   * and this write.
   */
  public async advanceGeneratorState({
    spaceId,
    strategyId,
    processedUntil,
  }: {
    spaceId: string;
    strategyId: string;
    processedUntil: number;
  }): Promise<void> {
    await this.advanceCheckpoint({
      spaceId,
      id: getGeneratorStateId(strategyId),
      processedUntil,
    });
  }

  public async readTriageQueueScanStart(spaceId: string): Promise<number | undefined> {
    const state = await this.getObject<GeneratorStateAttributes>({
      spaceId,
      id: TRIAGE_QUEUE_STATE_ID,
    });
    return state?.attributes.processed_until;
  }

  /** Saves the start of a completed scan so late revisions are eligible on the next tick. */
  public async advanceTriageQueueScanStart(spaceId: string, scanStart: number): Promise<void> {
    await this.advanceCheckpoint({ spaceId, id: TRIAGE_QUEUE_STATE_ID, processedUntil: scanStart });
  }

  private async advanceCheckpoint({
    spaceId,
    id,
    processedUntil,
  }: {
    spaceId: string;
    id: string;
    processedUntil: number;
  }): Promise<void> {
    const current = await this.getObject<GeneratorStateAttributes>({ spaceId, id });

    if (current && current.attributes.processed_until >= processedUntil) {
      return;
    }

    await this.writeState(spaceId, id, { processed_until: processedUntil }, current);
  }

  private async writeState(
    spaceId: string,
    id: string,
    attributes: GeneratorStateAttributes | TriagerBudgetAttributes,
    current: { version?: string } | undefined
  ): Promise<void> {
    try {
      if (current) {
        await this.repository.update<GeneratorStateAttributes | TriagerBudgetAttributes>(
          DETECTION_STATE_SO_TYPE,
          id,
          attributes,
          {
            version: current.version,
            namespace: spaceId,
            refresh: false,
          }
        );
      } else {
        await this.repository.create(DETECTION_STATE_SO_TYPE, attributes, {
          id,
          namespace: spaceId,
          refresh: false,
        });
      }
    } catch (error) {
      if (isLostWrite(error, { updating: current !== undefined })) {
        throw new StateConflictError(id);
      }

      throw error;
    }
  }

  private async getObject<TAttributes>({ spaceId, id }: { spaceId: string; id: string }) {
    try {
      return await this.repository.get<TAttributes>(DETECTION_STATE_SO_TYPE, id, {
        namespace: spaceId,
      });
    } catch (error) {
      if (error instanceof Error && SavedObjectsErrorHelpers.isNotFoundError(error)) {
        return undefined;
      }

      throw error;
    }
  }
}
