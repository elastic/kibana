/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreSetup, CoreStart, Plugin, PluginInitializerContext } from '@kbn/core/public';
import type { ConfigSchema } from '../server/config';
import { createNativeAdapter } from './adapter/adapter';
import { detectModelContext } from './adapter/webmcp_api';
import { dumpCatalog } from './catalog';
import { defineTool } from './define_tool';
import { executeDefinition } from './pipeline';
import { createRegistry, type Registry } from './registry';
import type { AnyToolDefinition, RegistrationHandle, RegistrySnapshot } from './types';

export type WebmcpActivation =
  | { active: true }
  | { active: false; reason: 'not_dev_mode' | 'not_enabled' | 'api_unsupported' };

/**
 * Everything an adopter needs is on this contract so nothing in the plugin
 * is worth value-importing. Adopters import only types.
 */
export interface WebmcpStart {
  /** Why tools will or will not register in this session. */
  activation: WebmcpActivation;
  defineTool: typeof defineTool;
  /** Headless pipeline; runs without a browser. */
  executeDefinition: typeof executeDefinition;
  /** `webmcp-evals` `schema.json` shape. */
  dumpCatalog: typeof dumpCatalog;
  /**
   * Registers one tool for the lifetime of `signal`. When inactive, resolves
   * a `failed` handle naming the activation reason and registers nothing.
   */
  register: <TCtx>(
    def: AnyToolDefinition<TCtx>,
    ctx: TCtx,
    signal: AbortSignal
  ) => Promise<RegistrationHandle>;
  /** Registry-side view for tests and the divergence check. */
  snapshot: () => RegistrySnapshot;
}

export class WebmcpPlugin implements Plugin<void, WebmcpStart> {
  private readonly isDev: boolean;
  private readonly isEnabled: boolean;

  constructor(initializerContext: PluginInitializerContext) {
    this.isDev = initializerContext.env.mode.dev;
    this.isEnabled = initializerContext.config.get<ConfigSchema>().enabled;
  }

  public setup(_core: CoreSetup) {}

  public start(_core: CoreStart): WebmcpStart {
    const { activation, registry } = this.activate();
    return {
      activation,
      defineTool,
      executeDefinition,
      dumpCatalog,
      register: registry
        ? registry.register
        : async (def) => ({
            name: def.name,
            status: 'failed',
            error: `webmcp inactive: ${activation.active ? '' : activation.reason}`,
            dispose: () => {},
          }),
      snapshot: registry ? registry.snapshot : () => ({ registrations: [], liveNames: [] }),
    };
  }

  public stop() {}

  private activate(): { activation: WebmcpActivation; registry?: Registry } {
    if (!this.isDev) {
      return { activation: { active: false, reason: 'not_dev_mode' } };
    }
    if (!this.isEnabled) {
      return { activation: { active: false, reason: 'not_enabled' } };
    }
    const context = detectModelContext();
    if (!context) {
      return { activation: { active: false, reason: 'api_unsupported' } };
    }
    return {
      activation: { active: true },
      registry: createRegistry({ adapter: createNativeAdapter(context) }),
    };
  }
}
