/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject } from 'rxjs';
import { schema } from '@kbn/config-schema';
import { ConfigService, Env } from '@kbn/config';
import { getEnvOptions } from '@kbn/config-mocks';
import { REPO_ROOT } from '@kbn/repo-info';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { executionContextServiceMock } from '@kbn/core-execution-context-server-mocks';
import { userActivityServiceMock } from '@kbn/core-user-activity-server-mocks';
import { contextServiceMock } from '@kbn/core-http-context-server-mocks';
import { docLinksServiceMock } from '@kbn/core-doc-links-server-mocks';
import { HttpService } from './http_service';
import type { HttpConfigType } from './http_config';
import { config } from './http_config';
import { cspConfig } from './csp';
import { externalUrlConfig } from './external_url';
import { permissionsPolicyConfig } from './permissions_policy';

const logger = loggingSystemMock.create();
const env = Env.createDefault(REPO_ROOT, getEnvOptions());
const coreId = Symbol();

const createConfigService = (value: Partial<HttpConfigType> = {}) => {
  const configService = new ConfigService(
    {
      getConfig$: () =>
        new BehaviorSubject({
          server: value,
        }),
    },
    env,
    logger
  );
  configService.setSchema(config.path, config.schema);
  configService.setSchema(cspConfig.path, cspConfig.schema);
  configService.setSchema(externalUrlConfig.path, externalUrlConfig.schema);
  configService.setSchema(permissionsPolicyConfig.path, permissionsPolicyConfig.schema);
  return configService;
};

describe('HttpService.getRegisteredRoutes', () => {
  let service: HttpService;

  beforeEach(() => {
    const configService = createConfigService({ autoListen: false, port: 0, host: '127.0.0.1' });
    service = new HttpService({
      configService,
      logger,
      env,
      coreId,
    });
  });

  afterEach(async () => {
    await service.stop();
  });

  const setupService = async () => {
    await service.preboot({
      context: contextServiceMock.createPrebootContract(),
      docLinks: docLinksServiceMock.createSetupContract(),
    });
    return service.setup({
      context: contextServiceMock.createSetupContract(),
      executionContext: executionContextServiceMock.createInternalSetupContract(),
      userActivity: userActivityServiceMock.createInternalSetupContract(),
    });
  };

  it('enumerates public and versioned routes by default, and internal routes when requested', async () => {
    const setup = await setupService();
    const router = setup.createRouter('/foo');
    const security = { authz: { requiredPrivileges: ['foo'] } };

    router.get(
      {
        path: '/public',
        validate: false,
        security,
        options: { access: 'public' },
      },
      (context, req, res) => res.ok()
    );
    router.post({ path: '/internal', validate: false, security }, (context, req, res) => res.ok());
    router.versioned
      .get({ path: '/versioned', access: 'public', security })
      .addVersion({ version: '2023-10-31', validate: false }, (context, req, res) => res.ok());

    const publicOnly = setup.getRegisteredRoutes();
    expect(publicOnly).toEqual(
      expect.arrayContaining([
        { path: '/foo/public', method: 'get', access: 'public' },
        { path: '/foo/versioned', method: 'get', access: 'public' },
      ])
    );
    expect(publicOnly.find((r) => r.path === '/foo/internal')).toBeUndefined();

    expect(setup.getRegisteredRoutes({ includeInternal: true })).toEqual(
      expect.arrayContaining([
        { path: '/foo/public', method: 'get', access: 'public' },
        { path: '/foo/internal', method: 'post', access: 'internal' },
        { path: '/foo/versioned', method: 'get', access: 'public' },
      ])
    );
  });

  it('extracts path, query, and body schemas for returned routes', async () => {
    const setup = await setupService();
    const router = setup.createRouter('/foo');

    router.post(
      {
        path: '/items/{kind}',
        validate: {
          params: schema.object({
            kind: schema.oneOf([schema.literal('a'), schema.literal('b')]),
          }),
          query: schema.object({
            perPage: schema.number(),
            sortOrder: schema.oneOf([schema.literal('asc'), schema.literal('desc')]),
            internal: schema.boolean(),
          }),
          body: schema.object({
            title: schema.string(),
            enabled: schema.boolean(),
          }),
        },
        security: { authz: { requiredPrivileges: ['foo'] } },
        options: { access: 'public' },
      },
      (context, req, res) => res.ok()
    );

    const routeWithSchemas = setup
      .getRegisteredRoutes()
      .find((r) => r.path === '/foo/items/{kind}');
    expect(routeWithSchemas?.pathParams).toEqual([{ name: 'kind', options: ['a', 'b'] }]);
    expect(routeWithSchemas?.queryParams).toEqual(
      expect.arrayContaining([
        { name: 'perPage' },
        { name: 'sortOrder', options: ['asc', 'desc'] },
        { name: 'internal', flag: true },
      ])
    );
    expect(routeWithSchemas?.requestBody).toEqual({
      title: '',
      enabled: { __one_of: [true, false] },
    });
  });
});
