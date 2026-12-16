/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { timeoutSignal } from '@kbn/std';
import type { StreamsUnit } from '@kbn/streams-schema';
import type { ServiceCredentials } from '../../config/settings';
import { UNIT_ID } from '../../config/constants';
import { KibanaRequestError } from './kibana_request_error';

/** What `PUT /internal/streams/unit/{id}` answers. */
export type KibanaAvailability = 'available' | 'unauthorized' | 'unreachable';

export interface PutUnitResponse {
  acknowledged: boolean;
  compiled_config?: string;
  api_keys_may_remain?: boolean;
  ui_metadata_not_persisted?: boolean;
  remote_destinations_unverified?: unknown[];
}

/** What the source and destination key routes answer. */
export interface CreatedApiKey {
  id: string;
  name: string;
  createdAt: string;
  encodedApiKey: string;
}

/**
 * The Kibana routes the Streams UI itself calls. Publishing and key minting go through
 * these, never straight to the distributor or Elasticsearch, so the CLI exercises the same
 * validation, sealing and bookkeeping a user's click does.
 */
export class KibanaDevClient {
  constructor(public readonly credentials: ServiceCredentials) {}

  /** Whether Kibana is up, and whether it lets the configured user in. */
  public async getAvailability(): Promise<KibanaAvailability> {
    try {
      await this.request('GET', '/internal/security/me');
      return 'available';
    } catch (error) {
      const isRefused = error instanceof KibanaRequestError && [401, 403].includes(error.status);
      return isRefused ? 'unauthorized' : 'unreachable';
    }
  }

  /** Whether Kibana is up and the configured user can log in. */
  public async isAvailable(): Promise<boolean> {
    return (await this.getAvailability()) === 'available';
  }

  /** The published unit, or `undefined` when none was saved yet. */
  public async getUnit(): Promise<StreamsUnit.GetResponse | undefined> {
    try {
      return await this.request<StreamsUnit.GetResponse>('GET', unitPath());
    } catch (error) {
      if (error instanceof KibanaRequestError && error.status === 404) {
        return undefined;
      }
      throw error;
    }
  }

  /** Validates, seals and publishes a unit, exactly as saving the map does. */
  public putUnit(body: StreamsUnit.UpsertRequest): Promise<PutUnitResponse> {
    return this.request<PutUnitResponse>('PUT', unitPath(), body);
  }

  /** Clears the saved unit and revokes the keys Kibana minted for it. */
  public resetUnit(): Promise<{ acknowledged: boolean }> {
    return this.request('POST', `${unitPath()}/_reset`, {});
  }

  /** Mints a key that may only write to one managed source, as "Generate API key" does. */
  public createSourceApiKey(sourceId: string, sourceTypeSlug: string): Promise<CreatedApiKey> {
    return this.request<CreatedApiKey>('POST', '/internal/streams/sources/api_key', {
      sourceId,
      sourceTypeSlug,
    });
  }

  /** Mints a key that may only write to a destination's targets, as creating one in the UI does. */
  public createDestinationApiKey(
    destinationId: string,
    patterns: string[]
  ): Promise<CreatedApiKey> {
    return this.request<CreatedApiKey>('POST', '/internal/streams/destinations/api_key', {
      destinationId,
      patterns,
    });
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const { url, username, password } = this.credentials;
    const deadline = timeoutSignal(120_000);
    try {
      const response = await fetch(`${url}${path}`, {
        method,
        headers: {
          authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
          'content-type': 'application/json',
          'kbn-xsrf': 'true',
          // Marks the request as coming from Kibana itself, which internal routes require.
          'x-elastic-internal-origin': 'kibana',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        // Publishing waits on the distributor's compile, which can take a while on a cold cluster.
        signal: deadline,
      });

      const text = await response.text();
      if (!response.ok) {
        throw new KibanaRequestError(method, path, response.status, text);
      }
      return (text ? JSON.parse(text) : {}) as T;
    } finally {
      deadline.dispose();
    }
  }
}

const unitPath = (): string => `/internal/streams/unit/${UNIT_ID}`;
