/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';

import { resolveByIdPath } from '../common';

/**
 * Base server-side client for an Elasticsearch `/_query/...` resource that is listed at `listPath`
 * and read, written and deleted by id at `byIdPath` (a path with an `{id}` segment).
 * Pass a scoped cluster client (`asCurrentUser`, `asInternalUser`, etc.).
 */
export abstract class EsQueryResourceClient<Resource, ResourceList, PutBody extends object> {
  constructor(
    private readonly esClient: ElasticsearchClient,
    private readonly listPath: string,
    private readonly byIdPath: string
  ) {}

  /** Calls Elasticsearch `GET` on the resource list path. */
  public async getAll(): Promise<ResourceList> {
    return this.esClient.transport.request({ method: 'GET', path: this.listPath });
  }

  /** Calls Elasticsearch `GET` on the resource `id`. */
  public async get(id: string): Promise<Resource> {
    return this.esClient.transport.request({ method: 'GET', path: this.getByIdPath(id) });
  }

  /** Calls Elasticsearch `PUT` on the resource `id`, which creates or replaces it. */
  public async put(id: string, body: PutBody): Promise<void> {
    return this.esClient.transport.request({ method: 'PUT', path: this.getByIdPath(id), body });
  }

  /** Calls Elasticsearch `DELETE` on the resource `id`. */
  public async delete(id: string): Promise<void> {
    return this.esClient.transport.request({ method: 'DELETE', path: this.getByIdPath(id) });
  }

  private getByIdPath(id: string): string {
    return resolveByIdPath(this.byIdPath, id);
  }
}
