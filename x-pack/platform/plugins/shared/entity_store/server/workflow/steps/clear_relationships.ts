/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { ExecutionError } from '@kbn/workflows/server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import { checkEntityStoreIndexPrivileges } from '../../routes/apis/utils/check_and_format_privileges';
import { ENTITY_ANALYTICS_KIBANA_FEATURE_PRIVILEGES } from '../../routes/constants';
import { clearRelationshipsStepCommonDefinition } from '../../../common/workflow/steps/clear_relationships';
import type { RelationshipsClient } from '../../domain/relationships';

export interface ClearRelationshipsStepDeps {
  createRelationshipsClient: (
    esClient: ElasticsearchClient,
    namespace: string
  ) => Pick<RelationshipsClient, 'clearRelationshipIds'>;
  getSecurityStart: () => Promise<SecurityPluginStart>;
}

export const getClearRelationshipsStepDefinition = ({
  createRelationshipsClient,
  getSecurityStart,
}: ClearRelationshipsStepDeps) =>
  createServerStepDefinition({
    ...clearRelationshipsStepCommonDefinition,
    handler: async (context) => {
      const { entity_source: entitySource, relationships } = context.input;
      const { workflow } = context.contextManager.getContext();

      const {
        has_write_permissions: hasWritePermissions,
        has_kibana_feature_access: hasKibanaFeatureAccess,
      } = await checkEntityStoreIndexPrivileges({
        request: context.contextManager.getFakeRequest(),
        security: await getSecurityStart(),
        spaceId: workflow.spaceId,
        kibanaFeaturePrivileges: ENTITY_ANALYTICS_KIBANA_FEATURE_PRIVILEGES,
      });
      if (!hasWritePermissions || !hasKibanaFeatureAccess) {
        throw new ExecutionError({
          type: 'PermissionError',
          message: 'You do not have permission to clear entity relationships in this space.',
          retryable: false,
        });
      }

      // Cleared as the identity the workflow runs as, like every other write to the entities.
      const relationshipsClient = createRelationshipsClient(
        context.contextManager.getScopedEsClient(),
        workflow.spaceId
      );
      let matched = 0;
      let cleared = 0;
      for (const relationshipKey of new Set(relationships)) {
        const { total, updated } = await relationshipsClient.clearRelationshipIds({
          entitySource,
          relationshipKey,
          signal: context.abortSignal,
        });
        matched += total;
        cleared += updated;
      }

      return { output: { matched, cleared } };
    },
  });
