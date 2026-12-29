/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import { Logger as CoreLogger, PluginStart } from '@kbn/core-di';
import { asSpaceId } from '@kbn/core-spaces-common';
import {
  DiscoveryNotRetiredError,
  type DiscoveryHandover,
  type SignificantEventsServerStart,
} from '@kbn/significant-events-plugin/server';
import type { ReconcileRulesResponse } from '../../../common/reconcile';
import { getErrorMessage } from '../errors/get_error_message';
import { EngineHealthService } from '../health/engine_health_service';

// Temporary: hands each space's detection from Discovery to the engine, and goes away with the
// legacy Significant Events cleanup.

/**
 * The engine's side of the handover: it retires Discovery in a space once it is set up there, and
 * purges what Discovery left once it has shown it works. Nothing happens while the deployment keeps
 * Discovery on (`xpack.significantEvents.discovery.enabled`). Neither call throws: a failed
 * handover step must not fail the engine's own setup or reconciliation.
 */
@injectable()
export class DiscoveryHandoverCalls {
  private readonly logger: Logger;

  constructor(
    @inject(PluginStart<SignificantEventsServerStart>('significantEvents'))
    private readonly significantEvents: Pick<
      SignificantEventsServerStart,
      'isDiscoveryEnabled' | 'retireDiscovery' | 'purgeDiscovery'
    >,
    @inject(EngineHealthService) private readonly health: Pick<EngineHealthService, 'getHealth'>,
    @inject(CoreLogger) logger: Logger
  ) {
    this.logger = logger.get('discovery-handover');
  }

  /**
   * After a successful `_enable`. A retire that fails partway leaves the space `retiring`, which
   * every managed workflow install retries; one that throws is retried by the next clean
   * reconciliation.
   */
  public async retireAfterEnable(spaceId: string): Promise<void> {
    if (this.significantEvents.isDiscoveryEnabled) {
      return;
    }
    try {
      this.logOutcome({ step: 'retire', spaceId, handover: await this.retire(spaceId) });
    } catch (error) {
      this.logger.error(
        `Could not retire Discovery in space [${spaceId}]; the next clean reconciliation tries again: ${getErrorMessage(
          error
        )}`
      );
    }
  }

  /**
   * After a reconciliation in the space; does nothing unless it completed with no failed operation,
   * no strategy error and no rule skipped for the space's budget, so every knowledge indicator has
   * its rule before Discovery's go. With the engine `healthy` there it purges Discovery, otherwise, or when
   * the space isn't retired yet, it retires it: a retire that threw on `_enable`, or a space set up
   * before the deployment turned Discovery off, is handed over this way. A space is never retired
   * and purged by the same reconciliation, so Discovery's rules stay disabled, and a revert
   * possible, until at least the next one. Retire and purge do nothing in a space past them.
   *
   * @param accountRequest A request authenticated as the space's detection service account, which
   *   deletes Discovery's rules.
   */
  public async advanceAfterReconcile({
    accountRequest,
    spaceId,
    reconciliation,
    abortSignal,
  }: {
    accountRequest: KibanaRequest;
    spaceId: string;
    reconciliation: ReconcileRulesResponse;
    /** Fires when the reconcile's caller went away; nobody waits for the handover then. */
    abortSignal: AbortSignal;
  }): Promise<void> {
    if (
      this.significantEvents.isDiscoveryEnabled ||
      abortSignal.aborted ||
      !isClean(reconciliation)
    ) {
      return;
    }
    try {
      if (await this.purgeIfHealthy({ accountRequest, spaceId })) {
        return;
      }
      this.logOutcome({
        step: 'retire',
        spaceId,
        handover: await this.retire(spaceId),
        quiet: true,
      });
    } catch (error) {
      this.logger.warn(
        `Could not hand Discovery over in space [${spaceId}]; the next clean reconciliation tries again: ${getErrorMessage(
          error
        )}`
      );
    }
  }

  /** Whether the space was purged, or already was; `false` when the engine isn't healthy or the space isn't retired. */
  private async purgeIfHealthy({
    accountRequest,
    spaceId,
  }: {
    accountRequest: KibanaRequest;
    spaceId: string;
  }): Promise<boolean> {
    const { status } = await this.health.getHealth({ spaceId, now: Date.now(), isSetUp: true });
    if (status !== 'healthy') {
      return false;
    }
    try {
      const handover = await this.significantEvents.purgeDiscovery({
        request: accountRequest,
        spaceId: asSpaceId(spaceId),
      });
      this.logOutcome({ step: 'purge', spaceId, handover, quiet: true });
      return true;
    } catch (error) {
      if (error instanceof DiscoveryNotRetiredError) {
        return false;
      }
      throw error;
    }
  }

  private retire(spaceId: string): Promise<DiscoveryHandover> {
    return this.significantEvents.retireDiscovery({ spaceId: asSpaceId(spaceId) });
  }

  /** `quiet` for the calls every reconciliation repeats, which mostly find nothing to do. */
  private logOutcome({
    step,
    spaceId,
    handover: { state, failures },
    quiet = false,
  }: {
    step: 'retire' | 'purge';
    spaceId: string;
    handover: DiscoveryHandover;
    quiet?: boolean;
  }): void {
    if (failures.length > 0) {
      this.logger.warn(
        `Discovery ${step} in space [${spaceId}] left it ${state} with ${
          failures.length
        } failure(s): ${failures.map(({ target, error }) => `${target}: ${error}`).join('; ')}`
      );
      return;
    }
    const message = `Discovery is ${state} in space [${spaceId}]`;
    if (quiet) {
      this.logger.debug(message);
      return;
    }
    this.logger.info(message);
  }
}

const isClean = (reconciliation: ReconcileRulesResponse): boolean =>
  reconciliation.status === 'completed' &&
  reconciliation.failures.length === 0 &&
  reconciliation.strategy_errors.length === 0 &&
  reconciliation.skipped.length === 0;
