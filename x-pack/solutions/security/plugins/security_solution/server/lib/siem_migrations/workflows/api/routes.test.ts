/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import type { RouteMethod } from '@kbn/core-http-server';
import { loggerMock } from '@kbn/logging-mocks';
import {
  SIEM_WORKFLOW_MIGRATIONS_ALL_STATS_PATH,
  SIEM_WORKFLOW_MIGRATIONS_PATH,
  SIEM_WORKFLOW_MIGRATION_PATH,
  SIEM_WORKFLOW_MIGRATION_START_PATH,
  SIEM_WORKFLOW_MIGRATION_STATS_PATH,
  SIEM_WORKFLOW_MIGRATION_STOP_PATH,
  SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
  SIEM_WORKFLOW_MIGRATION_TRANSLATION_STATS_PATH,
  SIEM_WORKFLOW_MIGRATION_WORKFLOWS_PATH,
} from '../../../../../common/siem_migrations/workflows/constants';
import type { ConfigType } from '../../../../config';
import {
  requestContextMock,
  requestMock,
  serverMock,
} from '../../../detection_engine/routes/__mocks__';
import { registerSiemWorkflowMigrationsCreateRoute } from './create';
import { registerSiemWorkflowMigrationsDeleteRoute } from './delete';
import { registerSiemWorkflowMigrationsGetRoute } from './get';
import { registerSiemWorkflowMigrationsRoutes } from '.';
import { registerSiemWorkflowMigrationsStartRoute } from './start';
import { registerSiemWorkflowMigrationsStatsAllRoute } from './stats_all';
import { registerSiemWorkflowMigrationsStatsRoute } from './stats';
import { registerSiemWorkflowMigrationsStopRoute } from './stop';
import { registerSiemWorkflowMigrationsTranslationStatsRoute } from './translation_stats';
import { registerSiemWorkflowMigrationsUpdateRoute } from './update';
import { registerSiemWorkflowMigrationsGetWorkflowsRoute } from './workflows/get';
import { registerSiemWorkflowMigrationsCreateTinesWorkflowsRoute } from './workflows/tines/create';

const enabledConfig = {
  experimentalFeatures: { tinesWorkflowsMigration: true },
} as ConfigType;

const tinesStory = {
  name: 'Receive alert',
  description: 'Imported from Tines',
  guid: 'story-guid-1',
  agents: [
    {
      type: 'Agents::WebhookAgent',
      name: 'Receive Alert',
      guid: 'agent-guid-1',
    },
  ],
};

const registeredPaths = (
  server: ReturnType<typeof serverMock.create>,
  method: 'get' | 'post' | 'put' | 'patch' | 'delete'
) => server.router.versioned[method].mock.calls.map((call) => call[0].path);

describe('workflow migration routes', () => {
  const logger = loggerMock.create();

  it('registers the rule-migration equivalent endpoints when the feature is enabled', () => {
    const server = serverMock.create();
    registerSiemWorkflowMigrationsRoutes(server.router, enabledConfig, logger);

    expect(registeredPaths(server, 'put')).toEqual([SIEM_WORKFLOW_MIGRATIONS_PATH]);
    expect(registeredPaths(server, 'get')).toEqual([
      SIEM_WORKFLOW_MIGRATION_PATH,
      SIEM_WORKFLOW_MIGRATION_WORKFLOWS_PATH,
      SIEM_WORKFLOW_MIGRATIONS_ALL_STATS_PATH,
      SIEM_WORKFLOW_MIGRATION_STATS_PATH,
      SIEM_WORKFLOW_MIGRATION_TRANSLATION_STATS_PATH,
    ]);
    expect(registeredPaths(server, 'post')).toEqual([
      SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
      SIEM_WORKFLOW_MIGRATION_START_PATH,
      SIEM_WORKFLOW_MIGRATION_STOP_PATH,
    ]);
    expect(registeredPaths(server, 'patch')).toEqual([
      SIEM_WORKFLOW_MIGRATION_PATH,
      SIEM_WORKFLOW_MIGRATION_WORKFLOWS_PATH,
    ]);
    expect(registeredPaths(server, 'delete')).toEqual([SIEM_WORKFLOW_MIGRATION_PATH]);
  });

  it('does not register routes when the feature is disabled', () => {
    const server = serverMock.create();
    registerSiemWorkflowMigrationsRoutes(
      server.router,
      { experimentalFeatures: { tinesWorkflowsMigration: false } } as ConfigType,
      logger
    );

    expect(registeredPaths(server, 'put')).toEqual([]);
    expect(registeredPaths(server, 'get')).toEqual([]);
    expect(registeredPaths(server, 'post')).toEqual([]);
    expect(registeredPaths(server, 'patch')).toEqual([]);
    expect(registeredPaths(server, 'delete')).toEqual([]);
  });

  describe('handlers', () => {
    let server: ReturnType<typeof serverMock.create>;
    let context: ReturnType<typeof requestContextMock.createTools>['context'];
    let clients: ReturnType<typeof requestContextMock.createTools>['clients'];

    beforeEach(() => {
      jest.clearAllMocks();
      server = serverMock.create();
      ({ context, clients } = requestContextMock.createTools());
    });

    const invokeHandler = async (
      method: Exclude<RouteMethod, 'options'>,
      path: string,
      request: ReturnType<typeof requestMock.create>
    ) => {
      const response = httpServerMock.createResponseFactory();
      const handler = server.router.versioned.getRoute(method, path).versions['1'].handler;
      await handler(requestContextMock.convertContext(context), request, response);
      return response;
    };

    it('creates a migration and returns the stored id', async () => {
      registerSiemWorkflowMigrationsCreateRoute(server.router, logger);
      const response = await server.inject(
        requestMock.create({
          method: 'put',
          path: SIEM_WORKFLOW_MIGRATIONS_PATH,
          body: { name: 'Tines stories' },
        }),
        requestContextMock.convertContext(context)
      );

      expect(clients.siemWorkflowMigrationsClient.data.migrations.create).toHaveBeenCalledWith(
        'Tines stories'
      );
      expect(response.status).toEqual(200);
      expect(response.body).toEqual({ migration_id: 'migration-1' });
    });

    it('rejects a create request without a name', () => {
      registerSiemWorkflowMigrationsCreateRoute(server.router, logger);
      const result = server.validate(
        requestMock.create({
          method: 'put',
          path: SIEM_WORKFLOW_MIGRATIONS_PATH,
          body: {},
        })
      );

      expect(result.badRequest).toHaveBeenCalled();
    });

    it('returns the stored migration', async () => {
      registerSiemWorkflowMigrationsGetRoute(server.router, logger);
      const response = await server.inject(
        requestMock.create({
          method: 'get',
          path: SIEM_WORKFLOW_MIGRATION_PATH,
          params: { migration_id: 'mig-1' },
        }),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(200);
      expect(response.body).toEqual({
        id: 'mig-1',
        name: 'Tines stories',
        created_by: 'user',
        created_at: '2026-01-01T00:00:00.000Z',
      });
    });

    it('returns 404 when the migration is not stored', async () => {
      clients.siemWorkflowMigrationsClient.data.migrations.get.mockResolvedValueOnce(undefined);
      registerSiemWorkflowMigrationsGetRoute(server.router, logger);
      const response = await invokeHandler(
        'get',
        SIEM_WORKFLOW_MIGRATION_PATH,
        requestMock.create({
          method: 'get',
          path: SIEM_WORKFLOW_MIGRATION_PATH,
          routePath: SIEM_WORKFLOW_MIGRATION_PATH,
          params: { migration_id: 'missing' },
        })
      );

      expect(response.notFound).toHaveBeenCalled();
    });

    it('renames a stored migration', async () => {
      registerSiemWorkflowMigrationsUpdateRoute(server.router, logger);
      const response = await invokeHandler(
        'patch',
        SIEM_WORKFLOW_MIGRATION_PATH,
        requestMock.create({
          method: 'patch',
          path: SIEM_WORKFLOW_MIGRATION_PATH,
          routePath: SIEM_WORKFLOW_MIGRATION_PATH,
          params: { migration_id: 'mig-1' },
          body: { name: 'Renamed stories' },
        })
      );

      expect(clients.siemWorkflowMigrationsClient.data.migrations.update).toHaveBeenCalledWith(
        'mig-1',
        { name: 'Renamed stories' }
      );
      expect(response.ok).toHaveBeenCalled();
    });

    it('returns 500 when deleting a migration fails', async () => {
      clients.siemWorkflowMigrationsClient.data.deleteMigration.mockRejectedValueOnce(
        new Error('index write blocked')
      );
      registerSiemWorkflowMigrationsDeleteRoute(server.router, logger);
      const response = await server.inject(
        requestMock.create({
          method: 'delete',
          path: SIEM_WORKFLOW_MIGRATION_PATH,
          params: { migration_id: 'mig-1' },
        }),
        requestContextMock.convertContext(context)
      );

      expect(clients.siemWorkflowMigrationsClient.data.deleteMigration).toHaveBeenCalledWith(
        'mig-1'
      );
      expect(response.status).toEqual(500);
    });

    it('returns 409 when deleting a running migration', async () => {
      clients.siemWorkflowMigrationsClient.task.isMigrationRunning.mockReturnValueOnce(true);
      registerSiemWorkflowMigrationsDeleteRoute(server.router, logger);
      const response = await server.inject(
        requestMock.create({
          method: 'delete',
          path: SIEM_WORKFLOW_MIGRATION_PATH,
          params: { migration_id: 'mig-1' },
        }),
        requestContextMock.convertContext(context)
      );

      expect(clients.siemWorkflowMigrationsClient.data.deleteMigration).not.toHaveBeenCalled();
      expect(response.status).toEqual(409);
      expect(response.body).toEqual(
        'A running workflow migration cannot be deleted. Please stop the migration first and try again'
      );
    });

    it('stores a Tines story as a workflow document', async () => {
      registerSiemWorkflowMigrationsCreateTinesWorkflowsRoute(server.router, logger);
      const response = await invokeHandler(
        'post',
        SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
        requestMock.create({
          method: 'post',
          path: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          routePath: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          params: { migration_id: 'mig-1' },
          body: [tinesStory],
        })
      );

      expect(clients.siemWorkflowMigrationsClient.data.items.getSpaceStories).toHaveBeenCalledWith([
        'story-guid-1',
      ]);
      expect(
        clients.siemWorkflowMigrationsClient.data.items.createWithStableIds
      ).toHaveBeenCalledWith([
        {
          migration_id: 'mig-1',
          original_workflow: {
            id: 'story-guid-1',
            vendor: 'tines',
            title: 'Receive alert',
            description: 'Imported from Tines',
            data: JSON.stringify(tinesStory),
            format: 'json',
          },
        },
      ]);
      expect(
        clients.siemWorkflowMigrationsClient.data.items.replaceOriginalWorkflow
      ).not.toHaveBeenCalled();
      expect(clients.siemWorkflowMigrationsClient.data.resources.create).not.toHaveBeenCalled();
      expect(response.ok).toHaveBeenCalledWith({ body: [] });
    });

    it('omits a null description', async () => {
      const story = {
        ...tinesStory,
        description: null,
      };
      registerSiemWorkflowMigrationsCreateTinesWorkflowsRoute(server.router, logger);
      await invokeHandler(
        'post',
        SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
        requestMock.create({
          method: 'post',
          path: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          routePath: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          params: { migration_id: 'mig-1' },
          body: [story],
        })
      );

      expect(
        clients.siemWorkflowMigrationsClient.data.items.createWithStableIds
      ).toHaveBeenCalledWith([
        {
          migration_id: 'mig-1',
          original_workflow: {
            id: 'story-guid-1',
            vendor: 'tines',
            title: 'Receive alert',
            data: JSON.stringify(story),
            format: 'json',
          },
        },
      ]);
    });

    it('stores an embedded sub-story under its own guid', async () => {
      const child = {
        name: 'MISP query',
        guid: 'child-guid',
        agents: [{ type: 'Agents::HTTPRequestAgent', name: 'Search', guid: 'child-agent' }],
      };
      const parent = { ...tinesStory, send_to_stories: [child] };
      registerSiemWorkflowMigrationsCreateTinesWorkflowsRoute(server.router, logger);
      await invokeHandler(
        'post',
        SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
        requestMock.create({
          method: 'post',
          path: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          routePath: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          params: { migration_id: 'mig-1' },
          body: [parent],
        })
      );

      expect(clients.siemWorkflowMigrationsClient.data.items.getSpaceStories).toHaveBeenCalledWith([
        'story-guid-1',
        'child-guid',
      ]);
      expect(
        clients.siemWorkflowMigrationsClient.data.items.createWithStableIds
      ).toHaveBeenCalledWith([
        {
          migration_id: 'mig-1',
          original_workflow: {
            id: 'story-guid-1',
            vendor: 'tines',
            title: 'Receive alert',
            description: 'Imported from Tines',
            data: JSON.stringify(tinesStory),
            format: 'json',
          },
        },
        {
          migration_id: 'mig-1',
          original_workflow: {
            id: 'child-guid',
            vendor: 'tines',
            title: 'MISP query',
            data: JSON.stringify(child),
            format: 'json',
          },
        },
      ]);
    });

    it('stores the last copy when one upload contains the same guid twice', async () => {
      const first = { ...tinesStory, description: 'first' };
      const last = { ...tinesStory, description: 'last' };
      registerSiemWorkflowMigrationsCreateTinesWorkflowsRoute(server.router, logger);
      await invokeHandler(
        'post',
        SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
        requestMock.create({
          method: 'post',
          path: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          routePath: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          params: { migration_id: 'mig-1' },
          body: [first, last],
        })
      );

      expect(
        clients.siemWorkflowMigrationsClient.data.items.createWithStableIds
      ).toHaveBeenCalledWith([
        {
          migration_id: 'mig-1',
          original_workflow: {
            id: 'story-guid-1',
            vendor: 'tines',
            title: 'Receive alert',
            description: 'last',
            data: JSON.stringify(last),
            format: 'json',
          },
        },
      ]);
    });

    it('updates an existing story and does not change its migration id', async () => {
      clients.siemWorkflowMigrationsClient.data.items.getSpaceStories.mockResolvedValueOnce([
        {
          documentId: 'doc-1',
          originalWorkflowId: 'story-guid-1',
          migrationId: 'mig-1',
        },
      ]);
      registerSiemWorkflowMigrationsCreateTinesWorkflowsRoute(server.router, logger);
      await invokeHandler(
        'post',
        SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
        requestMock.create({
          method: 'post',
          path: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          routePath: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          params: { migration_id: 'mig-2' },
          body: [tinesStory],
        })
      );

      expect(
        clients.siemWorkflowMigrationsClient.data.items.createWithStableIds
      ).not.toHaveBeenCalled();
      expect(
        clients.siemWorkflowMigrationsClient.data.items.replaceOriginalWorkflow
      ).toHaveBeenCalledWith([
        {
          id: 'doc-1',
          original_workflow: {
            id: 'story-guid-1',
            vendor: 'tines',
            title: 'Receive alert',
            description: 'Imported from Tines',
            data: JSON.stringify(tinesStory),
            format: 'json',
          },
        },
      ]);
    });

    it('stores referenced resources without content and returns those still missing', async () => {
      const story = {
        ...tinesStory,
        agents: [
          {
            ...tinesStory.agents[0],
            options: { url: '{{.RESOURCE.the_hive_url}}/api/alert' },
          },
        ],
      };
      const next = jest
        .fn()
        .mockResolvedValueOnce([
          { type: 'resource', name: 'the_hive_url', id: 'res-1', migration_id: 'mig-1' },
        ])
        .mockResolvedValueOnce([]);
      clients.siemWorkflowMigrationsClient.data.resources.searchBatches.mockReturnValueOnce({
        next,
      });
      registerSiemWorkflowMigrationsCreateTinesWorkflowsRoute(server.router, logger);
      const response = await invokeHandler(
        'post',
        SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
        requestMock.create({
          method: 'post',
          path: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          routePath: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          params: { migration_id: 'mig-1' },
          body: [story],
        })
      );

      expect(clients.siemWorkflowMigrationsClient.data.resources.create).toHaveBeenCalledWith([
        { migration_id: 'mig-1', type: 'resource', name: 'the_hive_url' },
      ]);
      expect(response.ok).toHaveBeenCalledWith({
        body: [{ type: 'resource', name: 'the_hive_url' }],
      });
    });

    it('records a resource on the migration that already owns the story', async () => {
      const story = {
        ...tinesStory,
        agents: [
          {
            ...tinesStory.agents[0],
            options: { url: '{{.RESOURCE.the_hive_url}}/api/alert' },
          },
        ],
      };
      clients.siemWorkflowMigrationsClient.data.items.getSpaceStories.mockResolvedValueOnce([
        {
          documentId: 'doc-1',
          originalWorkflowId: 'story-guid-1',
          migrationId: 'mig-9',
        },
      ]);
      clients.siemWorkflowMigrationsClient.data.resources.searchBatches.mockReturnValueOnce({
        next: jest.fn().mockResolvedValue([]),
      });
      registerSiemWorkflowMigrationsCreateTinesWorkflowsRoute(server.router, logger);
      await invokeHandler(
        'post',
        SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
        requestMock.create({
          method: 'post',
          path: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          routePath: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          params: { migration_id: 'mig-2' },
          body: [story],
        })
      );

      expect(clients.siemWorkflowMigrationsClient.data.resources.create).toHaveBeenCalledWith([
        { migration_id: 'mig-9', type: 'resource', name: 'the_hive_url' },
      ]);
      expect(
        clients.siemWorkflowMigrationsClient.data.resources.searchBatches
      ).toHaveBeenCalledWith('mig-2', { filters: { hasContent: false } });
    });

    it('replaces the original workflow when a concurrent create already stored the guid', async () => {
      const story = {
        ...tinesStory,
        agents: [
          {
            ...tinesStory.agents[0],
            options: { url: '{{.RESOURCE.the_hive_url}}/api/alert' },
          },
        ],
      };
      clients.siemWorkflowMigrationsClient.data.items.getSpaceStories
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            documentId: 'story-guid-1',
            originalWorkflowId: 'story-guid-1',
            migrationId: 'mig-9',
          },
        ]);
      clients.siemWorkflowMigrationsClient.data.items.createWithStableIds.mockResolvedValueOnce({
        conflicts: ['story-guid-1'],
      });
      registerSiemWorkflowMigrationsCreateTinesWorkflowsRoute(server.router, logger);
      const response = await invokeHandler(
        'post',
        SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
        requestMock.create({
          method: 'post',
          path: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          routePath: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          params: { migration_id: 'mig-1' },
          body: [story],
        })
      );

      expect(
        clients.siemWorkflowMigrationsClient.data.items.createWithStableIds
      ).toHaveBeenCalledTimes(1);
      expect(
        clients.siemWorkflowMigrationsClient.data.items.replaceOriginalWorkflow
      ).toHaveBeenCalledWith([
        {
          id: 'story-guid-1',
          original_workflow: {
            id: 'story-guid-1',
            vendor: 'tines',
            title: 'Receive alert',
            description: 'Imported from Tines',
            data: JSON.stringify(story),
            format: 'json',
          },
        },
      ]);
      expect(clients.siemWorkflowMigrationsClient.data.resources.create).toHaveBeenCalledWith([
        { migration_id: 'mig-9', type: 'resource', name: 'the_hive_url' },
      ]);
      expect(response.ok).toHaveBeenCalled();
    });

    it('stores a story with no guid under its name', async () => {
      const unnamed = {
        name: 'Triage',
        agents: [{ type: 'Agents::WebhookAgent', name: 'Start', guid: 'agent-guid' }],
      };
      registerSiemWorkflowMigrationsCreateTinesWorkflowsRoute(server.router, logger);
      const response = await invokeHandler(
        'post',
        SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
        requestMock.create({
          method: 'post',
          path: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          routePath: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          params: { migration_id: 'mig-1' },
          body: [unnamed],
        })
      );

      expect(clients.siemWorkflowMigrationsClient.data.items.getSpaceStories).toHaveBeenCalledWith([
        'Triage',
      ]);
      expect(
        clients.siemWorkflowMigrationsClient.data.items.createWithStableIds
      ).toHaveBeenCalledWith([
        {
          migration_id: 'mig-1',
          original_workflow: {
            id: 'Triage',
            vendor: 'tines',
            title: 'Triage',
            data: JSON.stringify(unnamed),
            format: 'json',
          },
        },
      ]);
      expect(response.ok).toHaveBeenCalledWith({ body: [] });
    });

    it('stores an embedded sub-story with no guid under its name', async () => {
      const child = {
        name: 'MISP query',
        agents: [{ type: 'Agents::HTTPRequestAgent', name: 'Search', guid: 'child-agent' }],
      };
      const parent = {
        ...tinesStory,
        send_to_stories: [child],
      };
      registerSiemWorkflowMigrationsCreateTinesWorkflowsRoute(server.router, logger);
      await invokeHandler(
        'post',
        SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
        requestMock.create({
          method: 'post',
          path: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          routePath: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          params: { migration_id: 'mig-1' },
          body: [parent],
        })
      );

      expect(clients.siemWorkflowMigrationsClient.data.items.getSpaceStories).toHaveBeenCalledWith([
        'story-guid-1',
        'MISP query',
      ]);
      expect(
        clients.siemWorkflowMigrationsClient.data.items.createWithStableIds
      ).toHaveBeenCalledWith([
        {
          migration_id: 'mig-1',
          original_workflow: {
            id: 'story-guid-1',
            vendor: 'tines',
            title: 'Receive alert',
            description: 'Imported from Tines',
            data: JSON.stringify(tinesStory),
            format: 'json',
          },
        },
        {
          migration_id: 'mig-1',
          original_workflow: {
            id: 'MISP query',
            vendor: 'tines',
            title: 'MISP query',
            data: JSON.stringify(child),
            format: 'json',
          },
        },
      ]);
    });

    it('does not store workflows when the Tines story list is empty', async () => {
      registerSiemWorkflowMigrationsCreateTinesWorkflowsRoute(server.router, logger);
      const response = await invokeHandler(
        'post',
        SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
        requestMock.create({
          method: 'post',
          path: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          routePath: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          params: { migration_id: 'mig-1' },
          body: [],
        })
      );

      expect(
        clients.siemWorkflowMigrationsClient.data.items.createWithStableIds
      ).not.toHaveBeenCalled();
      expect(response.noContent).toHaveBeenCalled();
    });

    it('rejects a Tines body that is not a story export', () => {
      registerSiemWorkflowMigrationsCreateTinesWorkflowsRoute(server.router, logger);
      const result = server.validate(
        requestMock.create({
          method: 'post',
          path: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
          params: { migration_id: 'mig-1' },
          body: [{ name: 'Missing agents' }],
        })
      );

      expect(result.badRequest).toHaveBeenCalled();
    });

    it('lists stored workflows with the request filters', async () => {
      const stored = { total: 1, data: [{ id: 'wf-1' }] };
      clients.siemWorkflowMigrationsClient.data.items.get.mockResolvedValueOnce(stored);
      registerSiemWorkflowMigrationsGetWorkflowsRoute(server.router, logger);
      const response = await server.inject(
        requestMock.create({
          method: 'get',
          path: SIEM_WORKFLOW_MIGRATION_WORKFLOWS_PATH,
          params: { migration_id: 'mig-1' },
          query: {
            page: 1,
            per_page: 25,
            sort_field: 'original_workflow.title',
            sort_direction: 'desc',
            search_term: 'alert',
            is_installed: false,
            is_fully_translated: true,
            is_partially_translated: false,
            is_untranslatable: false,
            is_failed: false,
          },
        }),
        requestContextMock.convertContext(context)
      );

      expect(clients.siemWorkflowMigrationsClient.data.items.get).toHaveBeenCalledWith('mig-1', {
        filters: {
          searchTerm: 'alert',
          ids: undefined,
          installed: false,
          fullyTranslated: true,
          partiallyTranslated: false,
          untranslatable: false,
          failed: false,
        },
        sort: { sortField: 'original_workflow.title', sortDirection: 'desc' },
        size: 25,
        from: 25,
      });
      expect(response.status).toEqual(200);
      expect(response.body).toEqual(stored);
    });

    it('starts a migration with the selected connector', async () => {
      const getConnectorById = jest.fn().mockResolvedValue({ id: 'connector-1' });
      clients.getInferenceClient.mockReturnValue({ getConnectorById });
      registerSiemWorkflowMigrationsStartRoute(server.router, logger);
      const response = await server.inject(
        requestMock.create({
          method: 'post',
          path: SIEM_WORKFLOW_MIGRATION_START_PATH,
          params: { migration_id: 'mig-1' },
          body: { settings: { connector_id: 'connector-1' } },
        }),
        requestContextMock.convertContext(context)
      );

      expect(getConnectorById).toHaveBeenCalledWith('connector-1');
      expect(clients.siemWorkflowMigrationsClient.task.start).toHaveBeenCalledWith({
        migrationId: 'mig-1',
        connectorId: 'connector-1',
        invocationConfig: { callbacks: expect.any(Array) },
      });
      expect(response.status).toEqual(200);
      expect(response.body).toEqual({ started: true });
    });

    it('retries only the selected failed workflows before starting', async () => {
      clients.getInferenceClient.mockReturnValue({
        getConnectorById: jest.fn().mockResolvedValue({ id: 'connector-1' }),
      });
      registerSiemWorkflowMigrationsStartRoute(server.router, logger);
      const response = await server.inject(
        requestMock.create({
          method: 'post',
          path: SIEM_WORKFLOW_MIGRATION_START_PATH,
          params: { migration_id: 'mig-1' },
          body: {
            settings: { connector_id: 'connector-1' },
            retry: 'failed',
          },
        }),
        requestContextMock.convertContext(context)
      );

      expect(clients.siemWorkflowMigrationsClient.task.updateToRetry).toHaveBeenCalledWith(
        'mig-1',
        { failed: true }
      );
      expect(response.status).toEqual(200);
      expect(response.body).toEqual({ started: true });
    });

    it('does not start when a running migration cannot be marked for retry', async () => {
      clients.getInferenceClient.mockReturnValue({
        getConnectorById: jest.fn().mockResolvedValue({ id: 'connector-1' }),
      });
      clients.siemWorkflowMigrationsClient.task.updateToRetry.mockResolvedValueOnce({
        updated: false,
      });
      registerSiemWorkflowMigrationsStartRoute(server.router, logger);
      const response = await server.inject(
        requestMock.create({
          method: 'post',
          path: SIEM_WORKFLOW_MIGRATION_START_PATH,
          params: { migration_id: 'mig-1' },
          body: {
            settings: { connector_id: 'connector-1' },
            retry: 'selected',
            selection: { ids: ['workflow-1'] },
          },
        }),
        requestContextMock.convertContext(context)
      );

      expect(clients.siemWorkflowMigrationsClient.task.start).not.toHaveBeenCalled();
      expect(response.status).toEqual(200);
      expect(response.body).toEqual({ started: false });
    });

    it('stops a running migration', async () => {
      registerSiemWorkflowMigrationsStopRoute(server.router, logger);
      const response = await server.inject(
        requestMock.create({
          method: 'post',
          path: SIEM_WORKFLOW_MIGRATION_STOP_PATH,
          params: { migration_id: 'mig-1' },
        }),
        requestContextMock.convertContext(context)
      );

      expect(clients.siemWorkflowMigrationsClient.task.stop).toHaveBeenCalledWith('mig-1');
      expect(response.status).toEqual(200);
      expect(response.body).toEqual({ stopped: true });
    });

    it('returns migration stats', async () => {
      registerSiemWorkflowMigrationsStatsRoute(server.router, logger);
      const response = await server.inject(
        requestMock.create({
          method: 'get',
          path: SIEM_WORKFLOW_MIGRATION_STATS_PATH,
          params: { migration_id: 'mig-1' },
        }),
        requestContextMock.convertContext(context)
      );

      expect(clients.siemWorkflowMigrationsClient.task.getStats).toHaveBeenCalledWith('mig-1');
      expect(response.status).toEqual(200);
      expect(response.body).toEqual(
        expect.objectContaining({
          id: 'mig-1',
          status: 'ready',
          items: { total: 1, pending: 1, processing: 0, completed: 0, failed: 0 },
        })
      );
    });

    it('returns no content when a migration has no workflows', async () => {
      clients.siemWorkflowMigrationsClient.task.getStats.mockResolvedValueOnce({
        id: 'mig-1',
        name: 'Tines stories',
        status: 'ready',
        items: { total: 0, pending: 0, processing: 0, completed: 0, failed: 0 },
        created_at: '2026-01-01T00:00:00.000Z',
        last_updated_at: '2026-01-01T00:00:00.000Z',
      });
      registerSiemWorkflowMigrationsStatsRoute(server.router, logger);
      const response = await invokeHandler(
        'get',
        SIEM_WORKFLOW_MIGRATION_STATS_PATH,
        requestMock.create({
          method: 'get',
          path: SIEM_WORKFLOW_MIGRATION_STATS_PATH,
          routePath: SIEM_WORKFLOW_MIGRATION_STATS_PATH,
          params: { migration_id: 'mig-1' },
        })
      );

      expect(response.noContent).toHaveBeenCalled();
    });

    it('returns stats for every migration', async () => {
      clients.siemWorkflowMigrationsClient.task.getAllStats.mockResolvedValueOnce([
        {
          id: 'mig-1',
          name: 'Tines stories',
          status: 'ready',
          items: { total: 1, pending: 1, processing: 0, completed: 0, failed: 0 },
          created_at: '2026-01-01T00:00:00.000Z',
          last_updated_at: '2026-01-01T00:00:00.000Z',
        },
      ]);
      registerSiemWorkflowMigrationsStatsAllRoute(server.router, logger);
      const response = await server.inject(
        requestMock.create({
          method: 'get',
          path: SIEM_WORKFLOW_MIGRATIONS_ALL_STATS_PATH,
        }),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(200);
      expect(response.body).toEqual([
        expect.objectContaining({
          id: 'mig-1',
          items: { total: 1, pending: 1, processing: 0, completed: 0, failed: 0 },
        }),
      ]);
    });

    it('returns translation stats', async () => {
      clients.siemWorkflowMigrationsClient.data.items.getTranslationStats.mockResolvedValueOnce({
        id: 'mig-1',
        items: {
          total: 2,
          success: {
            total: 1,
            result: { full: 1, partial: 0, untranslatable: 0 },
            installable: 0,
          },
          failed: 1,
        },
      });
      registerSiemWorkflowMigrationsTranslationStatsRoute(server.router, logger);
      const response = await server.inject(
        requestMock.create({
          method: 'get',
          path: SIEM_WORKFLOW_MIGRATION_TRANSLATION_STATS_PATH,
          params: { migration_id: 'mig-1' },
        }),
        requestContextMock.convertContext(context)
      );

      expect(
        clients.siemWorkflowMigrationsClient.data.items.getTranslationStats
      ).toHaveBeenCalledWith('mig-1');
      expect(response.status).toEqual(200);
      expect(response.body).toEqual({
        id: 'mig-1',
        items: {
          total: 2,
          success: {
            total: 1,
            result: { full: 1, partial: 0, untranslatable: 0 },
            installable: 0,
          },
          failed: 1,
        },
      });
    });
  });
});
