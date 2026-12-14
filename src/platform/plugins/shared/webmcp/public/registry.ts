/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ModelContextAdapter } from './adapter/adapter';
import { toInputJsonSchema } from './catalog';
import { executeDefinition } from './pipeline';
import { anySignal } from './signals';
import type {
  AnyToolDefinition,
  RegistrationHandle,
  RegistrationStatus,
  RegistrySnapshot,
  ToolLifecycleEvent,
} from './types';

export interface RegistryOptions {
  adapter: ModelContextAdapter;
  onEvent?: (event: ToolLifecycleEvent) => void;
}

export interface Registry {
  /**
   * Registers one tool for the lifetime of `signal`. Resolves, never rejects:
   * a failure is reported on the handle. The handle is live; read `status`
   * at any time.
   */
  register: <TCtx>(
    def: AnyToolDefinition<TCtx>,
    ctx: TCtx,
    signal: AbortSignal
  ) => Promise<RegistrationHandle>;
  /** Registry-side view for tests and the tier-3 divergence check. */
  snapshot: () => RegistrySnapshot;
}

/**
 * One registration owns its own controller. The signal handed to the browser
 * is the caller's signal combined with that controller, so either the caller
 * or `dispose()` removes the tool, and neither can touch another registration
 * made later under the same name.
 */
class Registration implements RegistrationHandle {
  readonly signal: AbortSignal;
  private readonly controller = new AbortController();
  private state: RegistrationStatus = 'registering';
  private failure: string | undefined;

  constructor(
    public readonly name: string,
    callerSignal: AbortSignal
  ) {
    this.signal = anySignal([callerSignal, this.controller.signal]);
    this.signal.addEventListener(
      'abort',
      () => {
        if (this.state !== 'failed') this.state = 'disposed';
      },
      { once: true }
    );
    if (this.signal.aborted) this.state = 'disposed';
  }

  public get status() {
    return this.state;
  }

  public get error() {
    return this.failure;
  }

  public dispose = () => {
    this.controller.abort();
  };

  /** Only a registration still in flight can become registered. */
  public markRegistered() {
    if (this.state === 'registering') this.state = 'registered';
    return this;
  }

  public fail(message: string) {
    this.state = 'failed';
    this.failure = message;
    this.controller.abort();
    return this;
  }
}

export function createRegistry({ adapter, onEvent }: RegistryOptions): Registry {
  const registrations: Registration[] = [];

  const liveNames = () => registrations.filter((r) => r.status === 'registered').map((r) => r.name);

  return {
    async register(def, ctx, signal) {
      const registration = new Registration(def.name, signal);
      registrations.push(registration);

      if (registration.status === 'disposed') {
        return registration;
      }
      if (liveNames().includes(def.name)) {
        return registration.fail(`"${def.name}" is already registered and live`);
      }

      try {
        // Schema conversion comes first so a bad schema never reaches the browser.
        const inputSchema = toInputJsonSchema(def);
        await adapter.registerTool(
          {
            name: def.name,
            description: def.description,
            inputSchema,
            annotations: def.annotations,
            execute: (input, { signal: execSignal }) =>
              executeDefinition(def, ctx, input, { signal: execSignal, onEvent }),
          },
          { signal: registration.signal }
        );
      } catch (error) {
        return registration.fail(
          `registration of "${def.name}" failed: ${
            error instanceof Error ? error.message : 'unknown error'
          }`
        );
      }
      return registration.markRegistered();
    },

    snapshot: () => ({
      registrations: registrations.map(({ name, status }) => ({ name, status })),
      liveNames: liveNames(),
    }),
  };
}
