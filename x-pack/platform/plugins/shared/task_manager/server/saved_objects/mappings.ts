/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsTypeMappingDefinition } from '@kbn/core/server';

export const taskMappings: SavedObjectsTypeMappingDefinition = {
  dynamic: false,
  properties: {
    taskType: {
      type: 'keyword',
    },
    scheduledAt: {
      type: 'date',
    },
    runAt: {
      type: 'date',
    },
    // NO NEED TO BE INDEXED
    // startedAt: {
    //   type: 'date',
    // },
    retryAt: {
      type: 'date',
    },
    enabled: {
      type: 'boolean',
    },
    schedule: {
      properties: {
        interval: {
          type: 'keyword',
        },
      },
    },
    attempts: {
      type: 'integer',
    },
    status: {
      type: 'keyword',
    },
    // NO NEED TO BE INDEXED
    // traceparent: {
    //   type: 'text',
    // },
    // params: {
    //   type: 'text',
    // },
    // state: {
    //   type: 'text',
    // },
    // NO NEED TO BE INDEXED
    // user: {
    //   type: 'keyword',
    // },
    scope: {
      type: 'keyword',
    },
    ownerId: {
      type: 'keyword',
    },
    partition: {
      type: 'integer',
    },
    priority: {
      type: 'integer',
    },
    cost: {
      type: 'keyword',
    },
    // NO NEED TO BE INDEXED
    // apiKey: {
    //   type: 'binary',
    // },
    userScope: {
      properties: {
        // Indexing apiKeyId to query for mass deletion in the future
        apiKeyId: {
          type: 'keyword',
        },
        uiamApiKeyId: {
          type: 'keyword',
        },
        // NO NEED TO BE INDEXED
        // apiKeyCreatedByUser: {
        //   type: 'boolean',
        // },
        // spaceId: {
        //   type: 'keyword',
        // },
        // userProfileId: {
        //   type: 'keyword',
        //   ignore_above: 1024,
        // },
      },
    },
    // Indexed to find tasks by credential type, and the tasks that run as a given workload or
    // service account
    credential: {
      properties: {
        type: {
          type: 'keyword',
          ignore_above: 1024,
        },
        workloadType: {
          type: 'keyword',
          ignore_above: 1024,
        },
        workloadId: {
          type: 'keyword',
          ignore_above: 1024,
        },
        spaceId: {
          type: 'keyword',
          ignore_above: 1024,
        },
        expectedServiceAccountId: {
          type: 'keyword',
          ignore_above: 1024,
        },
      },
    },
  },
};

export const backgroundTaskNodeMapping: SavedObjectsTypeMappingDefinition = {
  dynamic: false,
  properties: {
    id: {
      type: 'keyword',
    },
    last_seen: {
      type: 'date',
    },
  },
};

export const apiKeyToInvalidateMappings: SavedObjectsTypeMappingDefinition = {
  dynamic: false,
  properties: {
    apiKeyId: {
      type: 'keyword',
    },
    createdAt: {
      type: 'date',
    },
  },
};

// The single execution-control document is always fetched by id, never
// searched, so none of its attributes need to be indexed.
export const taskExecutionControlMapping: SavedObjectsTypeMappingDefinition = {
  dynamic: false,
  properties: {},
};

// Only index fields required for invalidation in-use checks and owner diagnostics.
export const executionCredentialMapping: SavedObjectsTypeMappingDefinition = {
  dynamic: false,
  properties: {
    credentialType: {
      type: 'keyword',
      ignore_above: 1024,
    },
    ownerType: {
      type: 'keyword',
      ignore_above: 1024,
    },
    apiKeys: {
      dynamic: false,
      properties: {
        esKeyId: {
          type: 'keyword',
          ignore_above: 1024,
        },
        uiamKeyId: {
          type: 'keyword',
          ignore_above: 1024,
        },
      },
    },
  },
};
