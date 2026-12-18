/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ChangeHistoryClient } from '@kbn/change-history';
import type { IChangeHistoryClient } from '@kbn/change-history';
import type { CoreStart, ElasticsearchClient, Logger } from '@kbn/core/server';

export type CreateChangeHistoryClient = (params: {
  readonly module: string;
  readonly dataset: string;
}) => IChangeHistoryClient;

interface ChangeHistoryClientPoolOptions {
  readonly logger: Logger;
  readonly kibanaVersion: string;
  readonly internalEsClient: ElasticsearchClient;
  readonly userProfileService: CoreStart['userProfile'];
  readonly createClient?: CreateChangeHistoryClient;
}

export class ChangeHistoryClientPool {
  private readonly clientsByModule = new Map<string, Map<string, Promise<IChangeHistoryClient>>>();
  private readonly internalEsClient: ElasticsearchClient;
  private readonly userProfileService: CoreStart['userProfile'];
  private readonly createClient: CreateChangeHistoryClient;

  constructor({
    logger,
    kibanaVersion,
    internalEsClient,
    userProfileService,
    createClient = ({ module, dataset }) =>
      new ChangeHistoryClient({ module, dataset, logger, kibanaVersion }),
  }: ChangeHistoryClientPoolOptions) {
    this.internalEsClient = internalEsClient;
    this.userProfileService = userProfileService;
    this.createClient = createClient;
  }

  get({
    module,
    dataset,
  }: {
    readonly module: string;
    readonly dataset: string;
  }): Promise<IChangeHistoryClient> {
    const clientsByDataset = this.getClientsByDataset(module);
    const existing = clientsByDataset.get(dataset);
    if (existing) return existing;

    const client = this.createClient({ module, dataset });
    const pending: Promise<IChangeHistoryClient> = client
      .initialize(this.internalEsClient, { userProfileService: this.userProfileService })
      .then(
        () => client,
        (cause) => {
          if (clientsByDataset.get(dataset) === pending) clientsByDataset.delete(dataset);
          throw new Error(
            `Unable to initialize change history for module [${module}] and dataset [${dataset}]`,
            { cause }
          );
        }
      );
    clientsByDataset.set(dataset, pending);
    return pending;
  }

  private getClientsByDataset(module: string): Map<string, Promise<IChangeHistoryClient>> {
    const existing = this.clientsByModule.get(module);
    if (existing) return existing;
    const created = new Map<string, Promise<IChangeHistoryClient>>();
    this.clientsByModule.set(module, created);
    return created;
  }
}
