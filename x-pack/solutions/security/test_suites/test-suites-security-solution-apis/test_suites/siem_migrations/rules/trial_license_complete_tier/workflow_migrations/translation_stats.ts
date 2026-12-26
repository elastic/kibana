/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from 'expect';
import type { TinesStoryExport } from '@kbn/security-solution-plugin/common/siem_migrations/model/vendor/workflows/tines.gen';
import type { FtrProviderContext } from '../../../../../ftr_provider_context';
import {
  deleteAllWorkflowMigrations,
  markWorkflowFailed,
  markWorkflowTranslated,
} from '../../../utils/es_queries_workflows';
import { tinesStoryExport } from '../../../utils/workflow_mocks';
import { workflowMigrationRouteFactory } from '../../../utils/workflows';

const secondStory: TinesStoryExport = {
  ...tinesStoryExport,
  name: 'Send notification',
  guid: 'story-send-notification',
};

export default ({ getService }: FtrProviderContext) => {
  const es = getService('es');
  const supertest = getService('supertest');
  const workflowMigrationRoutes = workflowMigrationRouteFactory(supertest);

  describe('@ess @serverless @serverlessQA Workflow Migration Translation Stats', () => {
    beforeEach(async () => {
      await deleteAllWorkflowMigrations(es);
    });

    it('returns no content when the migration has no workflows', async () => {
      const createResponse = await workflowMigrationRoutes.create({});
      await workflowMigrationRoutes.translationStats({
        migrationId: createResponse.body.migration_id,
        expectStatusCode: 204,
      });
    });

    it('returns per-workflow outcome counts after a mixed batch', async () => {
      const createResponse = await workflowMigrationRoutes.create({});
      const migrationId = createResponse.body.migration_id;
      await workflowMigrationRoutes.addTinesWorkflowsToMigration({
        migrationId,
        body: [tinesStoryExport, secondStory],
      });

      const workflows = await workflowMigrationRoutes.getWorkflows({ migrationId });
      const translated = workflows.body.data.find(
        (workflow) => workflow.original_workflow.title === tinesStoryExport.name
      );
      const failed = workflows.body.data.find(
        (workflow) => workflow.original_workflow.title === secondStory.name
      );
      if (!translated?.id || !failed?.id) {
        throw new Error('expected both stories to be stored as workflows');
      }
      await markWorkflowTranslated({
        es,
        migrationId,
        workflowId: translated.id,
        title: tinesStoryExport.name,
      });
      await markWorkflowFailed({ es, migrationId, workflowId: failed.id });

      const stats = await workflowMigrationRoutes.translationStats({ migrationId });
      expect(stats.body).toEqual(
        expect.objectContaining({
          id: migrationId,
          items: {
            total: 2,
            success: {
              total: 1,
              result: { full: 1, partial: 0, untranslatable: 0 },
              installable: 1,
            },
            failed: 1,
          },
        })
      );
    });

    it('returns 404 when the migration does not exist', async () => {
      const response = await workflowMigrationRoutes.translationStats({
        migrationId: 'missing-migration',
        expectStatusCode: 404,
      });
      expect(response.body).toEqual(
        expect.objectContaining({
          message: 'No Migration found with id: missing-migration',
        })
      );
    });
  });
};
