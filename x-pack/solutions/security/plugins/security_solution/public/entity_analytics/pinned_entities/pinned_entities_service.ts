/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject, type Observable } from 'rxjs';
import type { EntityType } from '@kbn/entity-store/public';

export interface PinnedEntity {
  /** EUID, as in `entity.id`. */
  id: string;
  name: string;
  type: EntityType;
}

const STORAGE_KEY = 'securitySolution.entityAnalytics.pinnedEntities';

/** What a browser that never pinned anything starts with; matches the EA vision mock data. */
const DEFAULT_PINNED_ENTITIES: PinnedEntity[] = [
  {
    id: 'user:amber.rodriguez@acme.com@okta',
    name: 'amber.rodriguez@acme.com',
    type: 'user',
  },
  { id: 'host:ep-a2f9-4c1e-88b3-71d0', name: 'web-prod-042', type: 'host' },
  {
    id: 'user:S-1-5-21-397955417-626881126-188441444-9001@active_directory',
    name: 'CORP\\jdoe_admin',
    type: 'user',
  },
  { id: 'host:ep-b7c3-11aa-40de-92f1', name: 'db-core-003', type: 'host' },
];

/** Entities the user pinned to the Entity analytics navigation, kept in this browser. */
export class PinnedEntitiesService {
  private readonly pinned$: BehaviorSubject<PinnedEntity[]>;

  constructor(
    private readonly storageKey: string = STORAGE_KEY,
    private readonly defaults: PinnedEntity[] = DEFAULT_PINNED_ENTITIES
  ) {
    this.pinned$ = new BehaviorSubject<PinnedEntity[]>(this.read());
    window.addEventListener('storage', (event) => {
      if (event.key === this.storageKey) this.pinned$.next(this.read());
    });
  }

  private read(): PinnedEntity[] {
    try {
      const stored = window.localStorage.getItem(this.storageKey);
      return stored === null ? this.defaults : JSON.parse(stored);
    } catch {
      return this.defaults;
    }
  }

  public get$(): Observable<PinnedEntity[]> {
    return this.pinned$.asObservable();
  }

  public get(): PinnedEntity[] {
    return this.pinned$.getValue();
  }

  public isPinned(id: string): boolean {
    return this.get().some((entity) => entity.id === id);
  }

  public pin(entity: PinnedEntity): void {
    if (!this.isPinned(entity.id)) this.set([...this.get(), entity]);
  }

  public unpin(id: string): void {
    this.set(this.get().filter((entity) => entity.id !== id));
  }

  private set(entities: PinnedEntity[]): void {
    try {
      window.localStorage.setItem(this.storageKey, JSON.stringify(entities));
    } catch {
      // Storage full or disabled: the pins still apply to this page load.
    }
    this.pinned$.next(entities);
  }
}

/** The v.0 prototype's pinned entities. */
export const pinnedEntities = new PinnedEntitiesService();
