/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import { Client, HttpConnection } from '@elastic/elasticsearch';
import { CA_CERT_PATH } from '@kbn/dev-utils';
import type { ServiceCredentials } from '../../config/settings';

/** The few Elasticsearch calls the CLI makes itself. Everything else goes through Kibana. */
export class ElasticsearchDevClient {
  private readonly client: Client;

  constructor(public readonly credentials: ServiceCredentials) {
    const { url, username, password } = credentials;
    this.client = new Client({
      node: url,
      auth: { username, password },
      Connection: HttpConnection,
      requestTimeout: 15_000,
      // Local Elasticsearch serves the certificate of Kibana's development CA.
      ...(url.startsWith('https:') ? { tls: { ca: Fs.readFileSync(CA_CERT_PATH) } } : {}),
    });
  }

  /** Version of the cluster, or `undefined` when it cannot be reached. */
  public async getVersion(): Promise<string | undefined> {
    try {
      const { version } = await this.client.info();
      return `${version.number} (${version.build_flavor})`;
    } catch {
      return undefined;
    }
  }

  /** Documents in an index expression, or 0 when nothing matches it yet. */
  public async count(index: string): Promise<number> {
    try {
      const { count } = await this.client.count({ index, ignore_unavailable: true });
      return count;
    } catch {
      return 0;
    }
  }

  /** Names of the data streams matching a pattern. */
  public async listDataStreams(pattern: string): Promise<string[]> {
    try {
      const { data_streams: dataStreams } = await this.client.indices.getDataStream({
        name: pattern,
      });
      return dataStreams.map(({ name }) => name);
    } catch {
      return [];
    }
  }

  /** Deletes data streams by exact name; one that is already gone is not an error. */
  public async deleteDataStreams(names: string[]): Promise<void> {
    for (const name of names) {
      await this.client.indices.deleteDataStream({ name }, { ignore: [404] });
    }
  }

  /** Invalidates the API keys with this exact name. The ones already invalid are counted apart. */
  public async invalidateApiKeysByName(
    name: string
  ): Promise<{ invalidated: number; alreadyInvalid: number }> {
    const response = await this.client.security.invalidateApiKey({ name });
    return {
      invalidated: response.invalidated_api_keys.length,
      alreadyInvalid: response.previously_invalidated_api_keys.length,
    };
  }

  public close(): Promise<void> {
    return this.client.close();
  }
}
