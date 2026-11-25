/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import useObservable from 'react-use/lib/useObservable';
import type { PinnedEntity } from './pinned_entities_service';
import {
  activePinnedEntities$,
  getActivePinnedEntities,
} from '../prototype/pinned_entities_by_version';

export const usePinnedEntities = (): PinnedEntity[] =>
  useObservable(activePinnedEntities$, getActivePinnedEntities().get());
