/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { AgentAvailabilityConfig } from '@kbn/agent-builder-server/agents';
import type { NightshiftSpaceGate as NightshiftSpaceGateContract } from '@kbn/nightshift-shared';
import { EngineHttpError } from '../../lib/errors/engine_http_error';
import { getDetectionUnavailableMessage } from '../../lib/error_messages';
import { NightshiftSpaceGate } from '../../lib/spaces/nightshift_space_gate';
import { installDetectionTriagerAgent } from './install_detection_triager_agent';

interface InstallerStart {
  agentBuilder: AgentBuilderPluginStart;
  availability: AgentAvailabilityConfig;
}

/**
 * Installs the triager agent in a space just before it runs there, once per space and process.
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
    }).catch((error: unknown) => {
      // A failed install is forgotten, so the next run in the space tries again.
      this.installs.delete(spaceId);
      throw error;
    });
    this.installs.set(spaceId, pending);
    return pending;
  }
}
