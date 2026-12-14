/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from 'expect';
import pRetry from 'p-retry';
import type { TinesStoryExport } from '@kbn/security-solution-plugin/common/siem_migrations/model/vendor/workflows/tines.gen';
import type { FtrProviderContext } from '../../../../../ftr_provider_context';
import { createConnector, deleteConnector } from '../../../../detections_response/utils/connectors';
import {
  deleteAllWorkflowMigrations,
  markWorkflowFailed,
  markWorkflowTranslated,
} from '../../../utils/es_queries_workflows';
import { tinesStoryExport } from '../../../utils/workflow_mocks';
import { workflowMigrationRouteFactory } from '../../../utils/workflows';

const MOCK_BEDROCK_CONNECTOR = {
  name: 'siem-workflow-migrations-mock-bedrock',
  connector_type_id: '.bedrock',
  config: {
    apiUrl: 'https://mock-bedrock.invalid.example.com',
  },
  secrets: {
    accessKey: 'mock-access-key',
    secret: 'mock-secret-key',
  },
};

const storyNamed = (name: string): TinesStoryExport => ({
  ...tinesStoryExport,
  name,
  guid: `story-${name}`,
});

export default ({ getService }: FtrProviderContext) => {
  const es = getService('es');
  const supertest = getService('supertest');
  const workflowMigrationRoutes = workflowMigrationRouteFactory(supertest);

  describe('@ess @serverless @serverlessQA Start Workflow Migration', () => {
    let connectorId: string;

    const waitForStatus = async (migrationId: string, status: string) => {
      await pRetry(
        async () => {
          const response = await workflowMigrationRoutes.stats({ migrationId });
          if (response.body.status !== status) {
            throw new Error(`expected ${status}, received ${response.body.status}`);
          }
        },
        { retries: 10, minTimeout: 500 }
      );
    };

    before(async () => {
      connectorId = await createConnector(supertest, MOCK_BEDROCK_CONNECTOR);
    });

    after(async () => {
      await deleteConnector(supertest, connectorId).expect(204);
    });

    beforeEach(async () => {
      await deleteAllWorkflowMigrations(es);
    });

    it('should store the selected connector when the migration starts', async () => {
      const createResponse = await workflowMigrationRoutes.create({});
      const migrationId = createResponse.body.migration_id;
      await workflowMigrationRoutes.addTinesWorkflowsToMigration({
        migrationId,
        body: [tinesStoryExport],
      });

      const response = await workflowMigrationRoutes.start({
        migrationId,
        body: { settings: { connector_id: connectorId } },
      });
      expect(response.body).toEqual({ started: true });

      const migrationResponse = await workflowMigrationRoutes.get({ migrationId });
      expect(migrationResponse.body.last_execution?.connector_id).toEqual(connectorId);
      expect(migrationResponse.body.last_execution?.started_at).toEqual(expect.any(String));
    });

    it('should not translate a workflow that is already translated', async () => {
      const createResponse = await workflowMigrationRoutes.create({});
      const migrationId = createResponse.body.migration_id;
      await workflowMigrationRoutes.addTinesWorkflowsToMigration({
        migrationId,
        body: [tinesStoryExport],
      });

      const stored = await workflowMigrationRoutes.getWorkflows({ migrationId });
      const workflowId = stored.body.data[0]?.id;
      if (!workflowId) {
        throw new Error('expected the story to be stored as a workflow');
      }
      await markWorkflowTranslated({ es, migrationId, workflowId, title: tinesStoryExport.name });
      const translated = (await workflowMigrationRoutes.getWorkflows({ migrationId })).body
        .data[0];

      const response = await workflowMigrationRoutes.start({
        migrationId,
        body: { settings: { connector_id: connectorId } },
      });
      expect(response.body).toEqual({ started: false });

      const after = await workflowMigrationRoutes.getWorkflows({ migrationId });
      expect(after.body.total).toBe(1);
      expect(after.body.data[0].status).toBe('completed');
      expect(after.body.data[0].translation_result).toBe('full');
      expect(after.body.data[0].elastic_workflow).toEqual(translated.elastic_workflow);
    });

    it('should leave translated workflows untouched when retrying failed ones', async () => {
      const retriedTitle = 'Send notification';
      const createResponse = await workflowMigrationRoutes.create({});
      const migrationId = createResponse.body.migration_id;
      await workflowMigrationRoutes.addTinesWorkflowsToMigration({
        migrationId,
        body: [tinesStoryExport, storyNamed(retriedTitle)],
      });

      const workflows = await workflowMigrationRoutes.getWorkflows({ migrationId });
      const translated = workflows.body.data.find(
        (workflow) => workflow.original_workflow.title === tinesStoryExport.name
      );
      const failed = workflows.body.data.find(
        (workflow) => workflow.original_workflow.title === retriedTitle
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
      const translatedBefore = (
        await workflowMigrationRoutes.getWorkflows({ migrationId })
      ).body.data.find((workflow) => workflow.id === translated.id);

      const retryResponse = await workflowMigrationRoutes.start({
        migrationId,
        body: { settings: { connector_id: connectorId }, retry: 'failed' },
      });
      expect(retryResponse.body).toEqual({ started: true });
      await waitForStatus(migrationId, 'finished');

      const workflowsAfter = await workflowMigrationRoutes.getWorkflows({ migrationId });
      const translatedAfter = workflowsAfter.body.data.find(
        (workflow) => workflow.id === translated.id
      );
      expect(translatedAfter?.status).toBe('completed');
      expect(translatedAfter?.translation_result).toBe('full');
      expect(translatedAfter?.elastic_workflow).toEqual(translatedBefore?.elastic_workflow);
    });

    describe('error scenarios', () => {
      it('rejects an unknown connector', async () => {
        const createResponse = await workflowMigrationRoutes.create({});
        const migrationId = createResponse.body.migration_id;
        await workflowMigrationRoutes.addTinesWorkflowsToMigration({
          migrationId,
          body: [tinesStoryExport],
        });

        const response = await workflowMigrationRoutes.start({
          migrationId,
          expectStatusCode: 500,
          body: { settings: { connector_id: 'missing-connector' } },
        });
        expect(response.body).toEqual(
          expect.objectContaining({
            message: "No connector or inference endpoint found for ID 'missing-connector'",
          })
        );
      });

      it('returns 404 when the migration does not exist', async () => {
        await workflowMigrationRoutes.start({
          migrationId: 'missing-migration',
          expectStatusCode: 404,
          body: { settings: { connector_id: connectorId } },
        });
      });
    });
  });
};
