/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { SavedObjectsType } from '@kbn/core/server';
import { MAX_INVESTIGATION_VIEWS_PER_USER } from '../../../common/investigations/constants';

export const INVESTIGATION_QUEUE_VIEW_SAVED_OBJECT_TYPE = 'investigation-queue-view';

export interface InvestigationQueueViewAttributes {
  name: string;
  /** User profile uid of the owner. Views are private: every read filters on it. */
  owner: string;
  /** The view's search, filters and sort, as JSON. Validated on write, not indexed. */
  state: string;
}

const MAX_STATE_LENGTH = 16_384;

/**
 * A user's saved view of the investigations queue. Hidden: only this plugin reads and writes it,
 * through an internal repository, and it scopes every call to the caller's own views.
 */
export const investigationQueueViewSavedObjectType: SavedObjectsType<InvestigationQueueViewAttributes> =
  {
    name: INVESTIGATION_QUEUE_VIEW_SAVED_OBJECT_TYPE,
    hidden: true,
    namespaceType: 'single',
    mappings: {
      dynamic: false,
      properties: {
        name: { type: 'keyword' },
        owner: { type: 'keyword' },
        state: { type: 'text', index: false },
      },
    },
    modelVersions: {
      1: {
        changes: [],
        schemas: {
          create: schema.object({
            name: schema.string({ maxLength: 100 }),
            owner: schema.string({ maxLength: 256 }),
            state: schema.string({ maxLength: MAX_STATE_LENGTH }),
          }),
        },
      },
    },
  };

export const MAX_VIEWS_PER_USER = MAX_INVESTIGATION_VIEWS_PER_USER;
