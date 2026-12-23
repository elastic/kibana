/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, boundedString, unboundedString, lazySchema } from '@kbn/zod/v4';
import { BooleanFromString } from '@kbn/zod-helpers/v4';
import type {
  InferenceInferenceEndpointInfo,
  MlTrainedModelStats,
} from '@elastic/elasticsearch/lib/api/types';
import type { InferenceAPIConfigResponse } from '@kbn/ml-trained-models-utils';
import type { InstallationStatus } from '@kbn/product-doc-base-plugin/common/install_status';
import { createObservabilityAIAssistantServerRoute } from '../create_observability_ai_assistant_server_route';
import type { Instruction, KnowledgeBaseEntry } from '../../../common/types';
import { KnowledgeBaseEntryRole, InferenceModelState } from '../../../common/types';

const getKnowledgeBaseStatus = createObservabilityAIAssistantServerRoute({
  endpoint: 'GET /internal/observability_ai_assistant/kb/status',
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  handler: async (
    resources
  ): Promise<{
    errorMessage?: string;
    enabled: boolean;
    endpoint?: InferenceInferenceEndpointInfo;
    modelStats?: Partial<MlTrainedModelStats>;
    inferenceModelState: InferenceModelState;
    currentInferenceId?: string | undefined;
    concreteWriteIndex: string | undefined;
    isReIndexing: boolean;
    productDocStatus: InstallationStatus;
  }> => {
    const client = await resources.service.getClient({ request: resources.request });
    return client.getKnowledgeBaseStatus();
  },
});

const setupKnowledgeBase = createObservabilityAIAssistantServerRoute({
  endpoint: 'POST /internal/observability_ai_assistant/kb/setup',
  params: lazySchema(() =>
    z.object({
      query: z.object({
        inference_id: boundedString({ maxLength: 512 }),
        wait_until_complete: BooleanFromString.optional(),
      }),
    })
  ),
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  handler: async (
    resources
  ): Promise<{
    reindex: boolean;
    currentInferenceId: string | undefined;
    nextInferenceId: string;
  }> => {
    const client = await resources.service.getClient({ request: resources.request });
    const { inference_id: inferenceId, wait_until_complete: waitUntilComplete } =
      resources.params.query;
    return client.setupKnowledgeBase(inferenceId, waitUntilComplete);
  },
});

const warmupModelKnowledgeBase = createObservabilityAIAssistantServerRoute({
  endpoint: 'POST /internal/observability_ai_assistant/kb/warmup_model',
  params: lazySchema(() =>
    z.object({
      query: z.object({
        inference_id: boundedString({ maxLength: 512 }),
      }),
    })
  ),
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  handler: async (resources): Promise<void> => {
    const client = await resources.service.getClient({ request: resources.request });
    const { inference_id: inferenceId } = resources.params.query;
    return client.warmupKbModel(inferenceId);
  },
});

const reIndexKnowledgeBase = createObservabilityAIAssistantServerRoute({
  endpoint: 'POST /internal/observability_ai_assistant/kb/reindex',
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  handler: async (resources): Promise<{ success: boolean }> => {
    const client = await resources.service.getClient({ request: resources.request });
    await client.reIndexKnowledgeBaseWithLock();
    return { success: true };
  },
});

const startupMigrationsKnowledgeBase = createObservabilityAIAssistantServerRoute({
  endpoint: 'POST /internal/observability_ai_assistant/kb/migrations/startup',
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  handler: async (resources): Promise<void> => {
    const client = await resources.service.getClient({ request: resources.request });
    return client.runStartupMigrations();
  },
});

const getKnowledgeBaseInferenceEndpoints = createObservabilityAIAssistantServerRoute({
  endpoint: 'GET /internal/observability_ai_assistant/kb/inference_endpoints',
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  handler: async (
    resources
  ): Promise<{
    endpoints: InferenceAPIConfigResponse[];
  }> => {
    const client = await resources.service.getClient({ request: resources.request });

    return {
      endpoints: await client.getInferenceEndpointsForEmbedding(),
    };
  },
});

const getKnowledgeBaseUserInstructions = createObservabilityAIAssistantServerRoute({
  endpoint: 'GET /internal/observability_ai_assistant/kb/user_instructions',
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  handler: async (
    resources
  ): Promise<{
    userInstructions: Array<Instruction & { public?: boolean }>;
  }> => {
    const client = await resources.service.getClient({ request: resources.request });

    return {
      userInstructions: await client.getKnowledgeBaseUserInstructions(),
    };
  },
});

const saveKnowledgeBaseUserInstruction = createObservabilityAIAssistantServerRoute({
  endpoint: 'PUT /internal/observability_ai_assistant/kb/user_instructions',
  params: lazySchema(() =>
    z.object({
      body: z.object({
        id: boundedString({ maxLength: 512 }),
        text: unboundedString({ reason: 'User instruction text may be arbitrarily long' }).min(1),
        public: BooleanFromString,
      }),
    })
  ),
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  handler: async (resources): Promise<void> => {
    const client = await resources.service.getClient({ request: resources.request });

    const { id, text, public: isPublic } = resources.params.body;
    return client.addUserInstruction({
      entry: { id, text, public: isPublic, title: `User instruction` },
    });
  },
});

const getKnowledgeBaseEntries = createObservabilityAIAssistantServerRoute({
  endpoint: 'GET /internal/observability_ai_assistant/kb/entries',
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  params: lazySchema(() =>
    z.object({
      query: z.object({
        query: boundedString({ maxLength: 4096 }),
        sortBy: boundedString({ maxLength: 256 }),
        sortDirection: z.enum(['asc', 'desc']),
      }),
    })
  ),
  handler: async (
    resources
  ): Promise<{
    entries: KnowledgeBaseEntry[];
  }> => {
    const client = await resources.service.getClient({ request: resources.request });
    const { query, sortBy, sortDirection } = resources.params.query;

    return client.getKnowledgeBaseEntries({ query, sortBy, sortDirection });
  },
});

const knowledgeBaseEntrySchema = lazySchema(() =>
  z.object({
    id: boundedString({ maxLength: 512 }),
    title: boundedString({ maxLength: 1024 }),
    text: unboundedString({ reason: 'Knowledge base entry text may be arbitrarily long' }).min(1),
    public: BooleanFromString.optional(),
    labels: z
      .record(boundedString({ maxLength: 256 }), boundedString({ maxLength: 1024 }))
      .optional(),
    role: z
      .enum([
        KnowledgeBaseEntryRole.AssistantSummarization,
        KnowledgeBaseEntryRole.UserEntry,
        KnowledgeBaseEntryRole.Elastic,
      ])
      .optional(),
  })
);

const saveKnowledgeBaseEntry = createObservabilityAIAssistantServerRoute({
  endpoint: 'POST /internal/observability_ai_assistant/kb/entries/save',
  params: lazySchema(() =>
    z.object({
      body: knowledgeBaseEntrySchema,
    })
  ),
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  handler: async (resources): Promise<void> => {
    const client = await resources.service.getClient({ request: resources.request });

    const entry = resources.params.body;
    return client.addKnowledgeBaseEntry({
      entry: {
        public: true,
        labels: {},
        role: KnowledgeBaseEntryRole.UserEntry,
        ...entry,
      },
    });
  },
});

const deleteKnowledgeBaseEntry = createObservabilityAIAssistantServerRoute({
  endpoint: 'DELETE /internal/observability_ai_assistant/kb/entries/{entryId}',
  params: lazySchema(() =>
    z.object({
      path: z.object({
        entryId: boundedString({ maxLength: 512 }),
      }),
    })
  ),
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  handler: async (resources): Promise<void> => {
    const client = await resources.service.getClient({ request: resources.request });
    return client.deleteKnowledgeBaseEntry(resources.params.path.entryId);
  },
});

const importKnowledgeBaseEntries = createObservabilityAIAssistantServerRoute({
  endpoint: 'POST /internal/observability_ai_assistant/kb/entries/import',
  params: lazySchema(() =>
    z.object({
      body: z.object({
        entries: z.array(knowledgeBaseEntrySchema).max(10_000),
      }),
    })
  ),
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  handler: async (resources): Promise<void> => {
    const client = await resources.service.getClient({ request: resources.request });

    const { inferenceModelState } = await client.getKnowledgeBaseStatus();

    if (inferenceModelState !== InferenceModelState.READY) {
      throw new Error('Knowledge base is not ready');
    }

    const entries = resources.params.body.entries.map((entry) => ({
      public: true,
      labels: {},
      role: KnowledgeBaseEntryRole.UserEntry,
      ...entry,
    }));

    await client.addKnowledgeBaseBulkEntries({ entries });

    resources.logger.info(`Imported ${entries.length} knowledge base entries`);
  },
});

export const knowledgeBaseRoutes = {
  ...reIndexKnowledgeBase,
  ...startupMigrationsKnowledgeBase,
  ...setupKnowledgeBase,
  ...reIndexKnowledgeBase,
  ...getKnowledgeBaseStatus,
  ...getKnowledgeBaseEntries,
  ...saveKnowledgeBaseUserInstruction,
  ...importKnowledgeBaseEntries,
  ...getKnowledgeBaseUserInstructions,
  ...saveKnowledgeBaseEntry,
  ...deleteKnowledgeBaseEntry,
  ...getKnowledgeBaseInferenceEndpoints,
  ...warmupModelKnowledgeBase,
};
