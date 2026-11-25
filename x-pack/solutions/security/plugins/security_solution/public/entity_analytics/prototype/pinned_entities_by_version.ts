/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { switchMap } from 'rxjs';
import {
  PinnedEntitiesService,
  pinnedEntities as v0PinnedEntities,
} from '../pinned_entities/pinned_entities_service';
import {
  activePrototypeVersion$,
  getActivePrototypeVersion,
  type PrototypeVersion,
} from './active_version';

/**
 * Each prototype version keeps its own pinned entities. Kept apart from the pages registry so
 * the navigation can read it at plugin start without loading the pages.
 */
export const PINNED_ENTITIES_BY_VERSION: Record<PrototypeVersion, PinnedEntitiesService> = {
  v0: v0PinnedEntities,
  v1: new PinnedEntitiesService('securitySolution.entityAnalytics.pinnedEntities.v1'),
};

export const getActivePinnedEntities = (): PinnedEntitiesService =>
  PINNED_ENTITIES_BY_VERSION[getActivePrototypeVersion()];

/** The pinned entities of whichever version is active. */
export const activePinnedEntities$ = activePrototypeVersion$.pipe(
  switchMap((version) => PINNED_ENTITIES_BY_VERSION[version].get$())
);
