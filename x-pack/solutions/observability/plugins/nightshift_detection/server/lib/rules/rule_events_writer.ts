/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertingServerStart } from '@kbn/alerting-v2-plugin/server';
import type { KibanaRequest } from '@kbn/core/server';
import { PluginStart } from '@kbn/core-di';
import { Request } from '@kbn/core-di-server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import { inject, injectable } from 'inversify';
import { ScopeSpaceId } from '../engine/tokens';

/**
 * Writes signal documents to `.rule-events` beside the ones the engine's rules write, such as the
 * counts a strategy fills in for minutes its rules did not run for. Through Alerting v2's
 * `createSignalEvent`, with the scope's request, as the signal store writes signals.
 */
@injectable()
export class RuleEventsWriter {
  /** One client for the scope, which lives for one tick: a backfill writes once per series. */
  private client?: ReturnType<AlertingServerStart['getAlertEventsClientWithRequest']>;

  constructor(
    @inject(Request) private readonly request: KibanaRequest,
    @inject(PluginStart<AlertingServerStart>('alertingVTwo'))
    private readonly alerting: AlertingServerStart,
    @inject(PluginStart<SpacesPluginStart>('spaces')) private readonly spaces: SpacesPluginStart,
    @inject(ScopeSpaceId) private readonly spaceId: string
  ) {}

  /**
   * Writes one signal document in the scope's space. `fingerprint` is its series within `source`;
   * `timestamp` becomes its `@timestamp`, so a reader bounded on it finds the document.
   *
   * @throws Error when the request is in another space than the scope, or Alerting v2 refuses it.
   */
  public async write({
    source,
    fingerprint,
    timestamp,
    data,
  }: {
    source: string;
    fingerprint: string;
    /** ISO timestamp. */
    timestamp: string;
    data: Record<string, unknown>;
  }): Promise<void> {
    // Alerting v2 stores the document in the request's space, which the reads filter on.
    const requestSpaceId = this.spaces.spacesService.getSpaceId(this.request);
    if (requestSpaceId !== this.spaceId) {
      throw new Error(
        `The request is in space ${requestSpaceId}, not in the scope's space ${this.spaceId}.`
      );
    }
    this.client ??= this.alerting.getAlertEventsClientWithRequest(this.request);
    const client = await this.client;
    await client.createSignalEvent({ source, fingerprint, timestamp, data });
  }
}
