/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { ISavedObjectsRepository, SavedObject } from '@kbn/core/server';
import type {
  CreateInvestigationViewRequest,
  InvestigationView,
  InvestigationViewState,
  UpdateInvestigationViewRequest,
} from '../../../common/investigations/saved_view';
import { investigationViewStateSchema } from '../../../common/investigations/saved_view';
import {
  INVESTIGATION_QUEUE_VIEW_SAVED_OBJECT_TYPE,
  MAX_VIEWS_PER_USER,
  type InvestigationQueueViewAttributes,
} from './saved_object';

export interface InvestigationViewsServiceDeps {
  repository: ISavedObjectsRepository;
}

/** Saved views of the investigations queue. Every call is scoped to one owner and one space. */
export class InvestigationViewsService {
  constructor(private readonly deps: InvestigationViewsServiceDeps) {}

  async list(owner: string, spaceId: string): Promise<InvestigationView[]> {
    const { saved_objects: found } =
      await this.deps.repository.find<InvestigationQueueViewAttributes>({
        type: INVESTIGATION_QUEUE_VIEW_SAVED_OBJECT_TYPE,
        namespaces: [spaceId],
        filter: ownerFilter(owner),
        perPage: MAX_VIEWS_PER_USER,
        sortField: 'created_at',
        sortOrder: 'asc',
      });
    return found.map(toView);
  }

  async create(
    owner: string,
    spaceId: string,
    { name, state }: CreateInvestigationViewRequest
  ): Promise<InvestigationView> {
    const { total } = await this.deps.repository.find({
      type: INVESTIGATION_QUEUE_VIEW_SAVED_OBJECT_TYPE,
      namespaces: [spaceId],
      filter: ownerFilter(owner),
      perPage: 0,
    });
    if (total >= MAX_VIEWS_PER_USER) {
      throw Boom.badRequest(`A user can save at most ${MAX_VIEWS_PER_USER} views`);
    }
    const created = await this.deps.repository.create<InvestigationQueueViewAttributes>(
      INVESTIGATION_QUEUE_VIEW_SAVED_OBJECT_TYPE,
      { name, owner, state: JSON.stringify(state) },
      { namespace: spaceId }
    );
    return toView(created);
  }

  async update(
    owner: string,
    spaceId: string,
    id: string,
    { name, state }: UpdateInvestigationViewRequest
  ): Promise<InvestigationView> {
    await this.getOwned(owner, spaceId, id);
    await this.deps.repository.update<InvestigationQueueViewAttributes>(
      INVESTIGATION_QUEUE_VIEW_SAVED_OBJECT_TYPE,
      id,
      {
        ...(name !== undefined && { name }),
        ...(state !== undefined && { state: JSON.stringify(state) }),
      },
      { namespace: spaceId }
    );
    return toView(await this.getOwned(owner, spaceId, id));
  }

  async delete(owner: string, spaceId: string, id: string): Promise<void> {
    await this.getOwned(owner, spaceId, id);
    await this.deps.repository.delete(INVESTIGATION_QUEUE_VIEW_SAVED_OBJECT_TYPE, id, {
      namespace: spaceId,
    });
  }

  /** A view someone else owns reads as missing, so ids do not leak across users. */
  private async getOwned(
    owner: string,
    spaceId: string,
    id: string
  ): Promise<SavedObject<InvestigationQueueViewAttributes>> {
    const view = await this.deps.repository.get<InvestigationQueueViewAttributes>(
      INVESTIGATION_QUEUE_VIEW_SAVED_OBJECT_TYPE,
      id,
      { namespace: spaceId }
    );
    if (view.attributes.owner !== owner) {
      throw Boom.notFound(`Investigation view ${id} not found`);
    }
    return view;
  }
}

const ownerFilter = (owner: string): string =>
  `${INVESTIGATION_QUEUE_VIEW_SAVED_OBJECT_TYPE}.attributes.owner: "${owner.replace(/(["\\])/g, '\\$1')}"`;

const parseState = (raw: string): InvestigationViewState => {
  try {
    const parsed = investigationViewStateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
};

const toView = (view: SavedObject<InvestigationQueueViewAttributes>): InvestigationView => ({
  id: view.id,
  name: view.attributes.name,
  state: parseState(view.attributes.state),
  created_at: view.created_at ?? new Date(0).toISOString(),
  updated_at: view.updated_at ?? view.created_at ?? new Date(0).toISOString(),
});
