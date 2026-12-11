/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { Logger } from '@kbn/core/server';
import type { TailSamplingConfig, TailSamplingDiagnostic } from '@kbn/apm-api-shared';
import { validateTailSamplingPolicies } from '../../../../common/tail_sampling';
import { getPoliciesHash } from './get_policies_hash';

export interface TailSamplingControlApiValidation {
  valid: boolean;
  diagnostics: TailSamplingDiagnostic[];
  hash: string;
}

export interface TailSamplingControlApiStatus {
  // The config the control API was last asked to roll out. Unset when sampling is off.
  desiredHash?: string;
  // The config the collectors run.
  activeHash?: string;
}

/** What Kibana needs from the tail-sampling control API. */
export interface TailSamplingControlApi {
  validate(config: TailSamplingConfig): Promise<TailSamplingControlApiValidation>;
  apply(config: TailSamplingConfig, hash: string): Promise<void>;
  deactivate(): Promise<void>;
  getStatus(): Promise<TailSamplingControlApiStatus>;
}

/**
 * How the local control API answers `apply` and `deactivate`. For local development only, to
 * see how Kibana and its pages behave when the real control API fails or is slow:
 * - 'ok': succeeds at once (the default).
 * - 'fail': throws, so the save keeps the config but ends with policyState 'failed'.
 * - 'slow': waits SLOW_CONTROL_API_MS first, so the saved config stays 'pending' meanwhile.
 */
export type LocalControlApiMode = 'ok' | 'fail' | 'slow';

export const SLOW_CONTROL_API_MS = 15_000;

/**
 * Used while no control API is configured. It runs Kibana's own validator and
 * only logs `apply` and `deactivate`: nothing reaches a collector.
 */
export class LocalTailSamplingControlApi implements TailSamplingControlApi {
  private desiredHash?: string;
  private mode: LocalControlApiMode = 'ok';

  constructor(private readonly logger: Logger) {}

  /** Changes how `apply` and `deactivate` answer from now on. Not stored: a restart resets it. */
  simulate(mode: LocalControlApiMode) {
    this.mode = mode;
    this.logger.info(`Tail sampling (local control API): simulating "${mode}"`);
  }

  private async simulateOutcome(action: 'apply' | 'deactivate') {
    if (this.mode === 'fail') {
      throw new Error(`Tail sampling (local control API): simulated ${action} failure`);
    }
    if (this.mode === 'slow') {
      await new Promise((resolve) => setTimeout(resolve, SLOW_CONTROL_API_MS));
    }
  }

  async validate(config: TailSamplingConfig) {
    const diagnostics = validateTailSamplingPolicies(config.policies);
    return {
      valid: diagnostics.length === 0,
      diagnostics,
      hash: getPoliciesHash(config.policies),
    };
  }

  async apply(config: TailSamplingConfig, hash: string) {
    await this.simulateOutcome('apply');
    this.desiredHash = hash;
    this.logger.info(`Tail sampling (local control API): apply ${hash}`);
  }

  async deactivate() {
    await this.simulateOutcome('deactivate');
    this.desiredHash = undefined;
    this.logger.info('Tail sampling (local control API): deactivate');
  }

  async getStatus() {
    return { desiredHash: this.desiredHash, activeHash: this.desiredHash };
  }
}

let controlApi: TailSamplingControlApi | undefined;

export function getTailSamplingControlApi(logger: Logger): TailSamplingControlApi {
  controlApi ??= new LocalTailSamplingControlApi(logger);
  return controlApi;
}
