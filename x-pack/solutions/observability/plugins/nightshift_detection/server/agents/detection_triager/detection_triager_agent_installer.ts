/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import pRetry, { AbortError } from 'p-retry';
import {
  AgentAccessControlMode,
  isAgentNotFoundError,
  SYSTEM_USER_ID,
} from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { AgentAvailabilityConfig } from '@kbn/agent-builder-server/agents';
import type { KibanaRequest } from '@kbn/core/server';
import type { NightshiftSpaceGate as NightshiftSpaceGateContract } from '@kbn/nightshift-shared';
import { EngineHttpError } from '../../lib/errors/engine_http_error';
import { getDetectionUnavailableMessage } from '../../lib/error_messages';
import { NightshiftSpaceGate } from '../../lib/spaces/nightshift_space_gate';
import { installDetectionTriagerAgent } from './install_detection_triager_agent';
import {
  NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID,
  NIGHTSHIFT_DETECTION_TRIAGER_AGENT_TYPE_ID,
} from '../../../common/constants';

const VISIBILITY_RETRY_OPTIONS = { retries: 9, factor: 1, minTimeout: 300 } as const;

interface InstallerStart {
  agentBuilder: AgentBuilderPluginStart;
  availability: AgentAvailabilityConfig;
}

/**
 * Installs the triager agent in a space just before it runs there. Runs that ask at the same time
 * share one install; a later run checks again, so a deleted agent comes back.
 * The plugin sets the Agent Builder start contract here at start; without Agent Builder it stays
 * unset and `ensure` is refused (503).
 */
@injectable()
export class DetectionTriagerAgentInstaller {
  private start: InstallerStart | undefined;
  private readonly installs = new Map<string, Promise<void>>();

  constructor(
    @inject(NightshiftSpaceGate) private readonly spaceGate: NightshiftSpaceGateContract
  ) {}

  public set(start: InstallerStart): void {
    this.start = start;
  }

  /** Binds the saved profile using the setup administrator's Agent Builder permissions. */
  public async bind({
    request,
    spaceId,
    serviceAccountId,
  }: {
    request: KibanaRequest;
    spaceId: string;
    serviceAccountId: string;
  }): Promise<void> {
    if (!this.start) return;

    await this.ensure(spaceId);
    const registry = await this.start.agentBuilder.agents.getRegistry({ request });
    await pRetry(async () => {
      try {
        const agent = await registry.get(NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID);
        if (agent.type !== NIGHTSHIFT_DETECTION_TRIAGER_AGENT_TYPE_ID) {
          throw new EngineHttpError('The detection triager profile has the wrong agent type.', 409);
        }
        // A legacy public profile may contain changes made by editors without manage_security.
        const isStockSharedProfile =
          agent.created_by?.username === SYSTEM_USER_ID &&
          agent.created_by.id === undefined &&
          agent.updated_by?.username === SYSTEM_USER_ID &&
          agent.updated_by.id === undefined &&
          agent.access_control?.access_mode === AgentAccessControlMode.Shared &&
          agent.access_control.entries.length === 0;
        if (agent.service_account_id !== serviceAccountId && !isStockSharedProfile) {
          throw new EngineHttpError(
            'Review the detection triager profile and bind it to the detection service account in Agent Builder, then run detection setup again.',
            409
          );
        }
        await registry.setServiceAccount(NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID, serviceAccountId);
      } catch (error) {
        throw isAgentNotFoundError(error) ? error : new AbortError(error);
      }
    }, VISIBILITY_RETRY_OPTIONS);
  }

  /**
   * Resolves once the agent document exists in the space. Agent Builder reads agents by search,
   * so a first install may take a refresh interval to be found.
   */
  public ensure(spaceId: string): Promise<void> {
    if (!this.start) {
      return Promise.reject(new EngineHttpError(getDetectionUnavailableMessage(), 503));
    }
    const existing = this.installs.get(spaceId);
    if (existing) return existing;

    const { agentBuilder, availability } = this.start;
    const pending = installDetectionTriagerAgent({
      agentBuilder,
      spaceId,
      spaceGate: this.spaceGate,
      availability,
    }).finally(() => {
      this.installs.delete(spaceId);
    });
    this.installs.set(spaceId, pending);
    return pending;
  }
}
