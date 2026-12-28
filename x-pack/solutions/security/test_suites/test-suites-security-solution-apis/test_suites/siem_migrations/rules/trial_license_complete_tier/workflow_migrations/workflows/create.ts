/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from 'expect';
import type { TinesStoryExport } from '@kbn/security-solution-plugin/common/siem_migrations/model/vendor/workflows/tines.gen';
import type { FtrProviderContext } from '../../../../../../ftr_provider_context';
import {
  deleteAllWorkflowMigrations,
  getWorkflowResourcesPerMigrationFromES,
  getWorkflowsPerMigrationFromES,
  setWorkflowResourceContent,
  updateStoredWorkflow,
} from '../../../../utils/es_queries_workflows';
import { tinesStoryExport } from '../../../../utils/workflow_mocks';
import { workflowMigrationRouteFactory } from '../../../../utils/workflows';

const storyWithResource = (name: string, guid: string, resourceName: string): TinesStoryExport => ({
  name,
  guid,
  agents: [
    {
      type: 'Agents::HTTPRequestAgent',
      name: 'Call API',
      guid: `${guid}-agent`,
      options: { url: `{{.RESOURCE.${resourceName}}}/api` },
    },
  ],
});

export default ({ getService }: FtrProviderContext) => {
  const es = getService('es');
  const supertest = getService('supertest');
  const workflowMigrationRoutes = workflowMigrationRouteFactory(supertest);

  describe('@ess @serverless @serverlessQA Create Workflow Migration Workflows API', () => {
    let migrationId: string;

    beforeEach(async () => {
      await deleteAllWorkflowMigrations(es);
      const response = await workflowMigrationRoutes.create({});
      migrationId = response.body.migration_id;
    });

    it('stores each Tines story under its guid', async () => {
      const { body } = await workflowMigrationRoutes.addTinesWorkflowsToMigration({
        migrationId,
        body: [tinesStoryExport],
      });

      expect(body).toEqual([]);
      const indexed = await getWorkflowsPerMigrationFromES({ es, migrationId });
      expect(indexed.hits.hits).toHaveLength(1);
      expect(indexed.hits.hits[0]._id).toBe('story-guid-1');
      expect(indexed.hits.hits[0]._source?.original_workflow).toMatchObject({
        id: 'story-guid-1',
        vendor: 'tines',
        title: tinesStoryExport.name,
        description: tinesStoryExport.description,
        format: 'json',
        data: JSON.stringify(tinesStoryExport),
      });
      expect(indexed.hits.hits[0]._source?.original_workflow).not.toHaveProperty('guid');
      expect(indexed.hits.hits[0]._source?.status).toBe('pending');
    });

    it('stores each embedded sub-story as its own workflow', async () => {
      const child: TinesStoryExport = {
        name: 'MISP query',
        guid: 'child-guid',
        agents: [
          {
            type: 'Agents::HTTPRequestAgent',
            name: 'Search',
            guid: 'child-agent',
          },
        ],
      };
      const parent: TinesStoryExport = {
        ...tinesStoryExport,
        send_to_stories: [child],
      };

      await workflowMigrationRoutes.addTinesWorkflowsToMigration({
        migrationId,
        body: [parent],
      });

      const indexed = await getWorkflowsPerMigrationFromES({ es, migrationId });
      const stored = indexed.hits.hits.map((hit) => hit._source?.original_workflow);
      expect(stored).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'story-guid-1', title: 'Receive alert' }),
          expect.objectContaining({ id: 'child-guid', title: 'MISP query' }),
        ])
      );
      expect(indexed.hits.hits.map((hit) => hit._id).sort()).toEqual([
        'child-guid',
        'story-guid-1',
      ]);
      expect(stored).toHaveLength(2);
      const parentData = stored.find((item) => item?.title === 'Receive alert')?.data;
      expect(parentData).toBeDefined();
      expect(JSON.parse(parentData ?? '{}')).not.toHaveProperty('send_to_stories');
    });

    it('rejects a re-upload of a stored story and leaves that story unchanged', async () => {
      await workflowMigrationRoutes.addTinesWorkflowsToMigration({
        migrationId,
        body: [tinesStoryExport],
      });
      const first = await getWorkflowsPerMigrationFromES({ es, migrationId });
      const workflowId = first.hits.hits[0]._id;
      if (workflowId == null) {
        throw new Error('stored workflow is missing an id');
      }
      await updateStoredWorkflow({
        es,
        migrationId,
        workflowId,
        doc: {
          status: 'completed',
          elastic_workflow: {
            id: 'installed-workflow',
            title: 'Receive alert',
            yaml: 'version: "1"\n',
          },
        },
      });

      await workflowMigrationRoutes.addTinesWorkflowsToMigration({
        migrationId,
        body: [{ ...tinesStoryExport, description: 'Updated from Tines' }],
        expectStatusCode: 500,
      });

      const indexed = await getWorkflowsPerMigrationFromES({ es, migrationId });
      expect(indexed.hits.hits).toHaveLength(1);
      expect(indexed.hits.hits[0]._id).toBe(workflowId);
      expect(indexed.hits.hits[0]._source).toMatchObject({
        migration_id: migrationId,
        status: 'completed',
        elastic_workflow: {
          id: 'installed-workflow',
          yaml: 'version: "1"\n',
        },
        original_workflow: {
          id: 'story-guid-1',
          description: 'Imported from Tines',
        },
      });
    });

    it('returns resources that still have no content and leaves stored content in place', async () => {
      const story = storyWithResource('Receive alert', 'story-guid-1', 'the_hive_url');
      const created = await workflowMigrationRoutes.addTinesWorkflowsToMigration({
        migrationId,
        body: [story],
      });
      expect(created.body).toEqual([{ type: 'resource', name: 'the_hive_url' }]);

      await setWorkflowResourceContent({
        es,
        migrationId,
        name: 'the_hive_url',
        content: 'https://example.test',
      });

      await workflowMigrationRoutes.addTinesWorkflowsToMigration({
        migrationId,
        body: [story],
        expectStatusCode: 500,
      });

      const resources = await getWorkflowResourcesPerMigrationFromES({ es, migrationId });
      expect(resources.hits.hits).toHaveLength(1);
      expect(resources.hits.hits[0]._source).toMatchObject({
        type: 'resource',
        name: 'the_hive_url',
        content: 'https://example.test',
      });
    });

    it('returns 204 and stores nothing when the story list is empty', async () => {
      await workflowMigrationRoutes.addTinesWorkflowsToMigration({
        migrationId,
        body: [],
        expectStatusCode: 204,
      });

      const indexed = await getWorkflowsPerMigrationFromES({ es, migrationId });
      expect(indexed.hits.hits).toHaveLength(0);
    });

    it('stores a story with no guid under its name', async () => {
      const story = { ...tinesStoryExport, guid: undefined };
      const { body } = await workflowMigrationRoutes.addTinesWorkflowsToMigration({
        migrationId,
        body: [story],
      });

      expect(body).toEqual([]);
      const indexed = await getWorkflowsPerMigrationFromES({ es, migrationId });
      expect(indexed.hits.hits).toHaveLength(1);
      expect(indexed.hits.hits[0]._id).toBe(tinesStoryExport.name);
      expect(indexed.hits.hits[0]._source?.original_workflow).toMatchObject({
        id: tinesStoryExport.name,
        title: tinesStoryExport.name,
      });
    });

    it('rejects a body that is not a Tines story and stores nothing', async () => {
      await workflowMigrationRoutes.addTinesWorkflowsToMigration({
        migrationId,
        // @ts-expect-error missing required agents
        body: [{ name: 'Not a story' }],
        expectStatusCode: 400,
      });

      const indexed = await getWorkflowsPerMigrationFromES({ es, migrationId });
      expect(indexed.hits.hits).toHaveLength(0);
    });

    it('returns 404 when the migration id is not stored', async () => {
      const { body } = await workflowMigrationRoutes.addTinesWorkflowsToMigration({
        migrationId: 'non-existent-migration',
        body: [tinesStoryExport],
        expectStatusCode: 404,
      });

      expect(body).toMatchObject({
        message: 'No Migration found with id: non-existent-migration',
      });
    });
  });
};
