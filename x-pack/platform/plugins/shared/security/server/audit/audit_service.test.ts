/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mkdtempSync, rmSync } from 'fs';
import type { Socket } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import { BehaviorSubject, Observable } from 'rxjs';

import type { LoggerContextConfigInput, ServiceStatus } from '@kbn/core/server';
import { ServiceStatusLevels } from '@kbn/core/server';
import { coreMock, statusServiceMock } from '@kbn/core/server/mocks';
import type { FakeRawRequest } from '@kbn/core-http-server';
import { httpServerMock, httpServiceMock } from '@kbn/core-http-server-internal/mocks';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import type {
  AppenderConfigType,
  FileAppenderPluginConfig,
  OtelAppenderPluginConfig,
} from '@kbn/core-logging-server';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { asSpaceId } from '@kbn/core-spaces-common';
import type { SecurityLicense, SecurityLicenseFeatures } from '@kbn/security-plugin-types-common';
import type { AuditEvent } from '@kbn/security-plugin-types-server';

import {
  applyAuditOtelFieldMap,
  AUDIT_OTEL_PROMOTE_RESOURCE_ATTRIBUTES,
  AUDIT_OTEL_RESOURCE_ATTRIBUTES,
} from './audit_otel_transform';
import {
  AuditService,
  createLoggingConfig,
  filterEvent,
  getForwardedFor,
  RECORD_USAGE_INTERVAL,
} from './audit_service';
import { licenseMock } from '../../common/licensing/index.mock';
import { createMinimallyAuthenticatedUser } from '../authentication/providers/base';
import type { ConfigType } from '../config';
import { ConfigSchema, createConfig } from '../config';
import { sessionMock } from '../session_management/session.mock';

jest.useFakeTimers({ legacyFakeTimers: true });

const logger = loggingSystemMock.createLogger();
const license = licenseMock.create();

const createAuditConfig = (settings: Partial<ConfigType['audit']>) => {
  return createConfig(ConfigSchema.validate({ audit: settings }), logger, { isTLSEnabled: false })
    .audit;
};

const config = createAuditConfig({ enabled: true });
const { logging } = coreMock.createSetup();
const status = statusServiceMock.createSetupContract();
const http = httpServiceMock.createSetupContract();
const getCurrentUser = jest
  .fn()
  .mockReturnValue({ username: 'jdoe', roles: ['admin'], profile_uid: 'uid' });
const getSpaceId = jest.fn().mockReturnValue('default');
const getSID = jest.fn().mockResolvedValue('SESSION_ID');
const recordAuditLoggingUsage = jest.fn();

// Lets a `log` call that nobody awaits, such as the one from the post-auth hook, finish.
const flushMicrotasks = async () => {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve();
  }
};

beforeEach(() => {
  logger.info.mockClear();
  logger.error.mockClear();
  logging.configure.mockClear();
  logger.isLevelEnabled.mockClear().mockReturnValue(true);
  recordAuditLoggingUsage.mockClear();
  http.registerOnPostAuth.mockClear();
});

describe('#setup', () => {
  it('returns the expected contract', () => {
    const audit = new AuditService(logger);
    expect(
      audit.setup({
        license,
        config,
        logging,
        status,
        http,
        getCurrentUser,
        getSpaceId,
        getSID,
        recordAuditLoggingUsage,
      })
    ).toMatchInlineSnapshot(`
      Object {
        "asScoped": [Function],
        "withoutRequest": Object {
          "enabled": true,
          "includeSavedObjectNames": true,
          "log": [Function],
        },
      }
    `);
    audit.stop();
  });

  it('configures logging correctly when using ecs logger', async () => {
    const audit = new AuditService(logger);
    audit.setup({
      license,
      config: {
        enabled: true,
        include_saved_object_names: false,
        appender: {
          type: 'console',
          layout: {
            type: 'pattern',
          },
        },
      },
      logging,
      status,
      http,
      getCurrentUser,
      getSpaceId,
      getSID,
      recordAuditLoggingUsage,
    });
    expect(logging.configure).toHaveBeenCalledWith(expect.any(Observable));
    audit.stop();
  });

  it('records feature usage correctly when using ecs logger', async () => {
    const audit = new AuditService(logger);
    audit.setup({
      license: licenseMock.create({
        allowAuditLogging: true,
      }),
      config: {
        enabled: true,
        include_saved_object_names: false,
        appender: {
          type: 'console',
          layout: {
            type: 'pattern',
          },
        },
      },
      logging,
      status,
      http,
      getCurrentUser,
      getSpaceId,
      getSID,
      recordAuditLoggingUsage,
    });
    expect(recordAuditLoggingUsage).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(RECORD_USAGE_INTERVAL);
    expect(recordAuditLoggingUsage).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(RECORD_USAGE_INTERVAL);
    expect(recordAuditLoggingUsage).toHaveBeenCalledTimes(3);
    audit.stop();
  });

  it('does not record feature usage when disabled', async () => {
    const audit = new AuditService(logger);
    audit.setup({
      license,
      config: {
        enabled: false,
        include_saved_object_names: false,
        appender: undefined,
      },
      logging,
      status,
      http,
      getCurrentUser,
      getSpaceId,
      getSID,
      recordAuditLoggingUsage,
    });
    expect(recordAuditLoggingUsage).not.toHaveBeenCalled();
    jest.advanceTimersByTime(RECORD_USAGE_INTERVAL);
    expect(recordAuditLoggingUsage).not.toHaveBeenCalled();
    jest.advanceTimersByTime(RECORD_USAGE_INTERVAL);
    expect(recordAuditLoggingUsage).not.toHaveBeenCalled();
    audit.stop();
  });

  it('registers post auth hook', () => {
    const audit = new AuditService(logger);
    audit.setup({
      license,
      config,
      logging,
      status,
      http,
      getCurrentUser,
      getSpaceId,
      getSID,
      recordAuditLoggingUsage,
    });
    expect(http.registerOnPostAuth).toHaveBeenCalledWith(expect.any(Function));
    audit.stop();
  });
});

describe('#asScoped', () => {
  it('logs event enriched with meta data from request', async () => {
    const audit = new AuditService(logger);
    const auditSetup = audit.setup({
      license,
      config,
      logging,
      status,
      http,
      getCurrentUser,
      getSpaceId,
      getSID,
      recordAuditLoggingUsage,
    });
    const request = httpServerMock.createKibanaRequest({
      socket: { remoteAddress: '3.3.3.3' } as Socket,
      headers: {
        'x-forwarded-for': '1.1.1.1, 2.2.2.2',
      },
      kibanaRequestState: {
        requestId: 'REQUEST_ID',
        requestUuid: 'REQUEST_UUID',
        startTime: Date.now(),
      },
    });

    await auditSetup.asScoped(request).log({
      message: 'MESSAGE',
      event: { action: 'ACTION' },
      http: { request: { method: 'GET' } },
    });
    expect(logger.info).toHaveBeenLastCalledWith('MESSAGE', {
      event: { action: 'ACTION' },
      kibana: { space_id: 'default', session_id: 'SESSION_ID' },
      trace: { id: 'REQUEST_ID' },
      client: { ip: '3.3.3.3' },
      http: {
        request: { method: 'GET', headers: { 'x-forwarded-for': '1.1.1.1, 2.2.2.2' } },
      },
      user: { id: 'uid', name: 'jdoe', roles: ['admin'] },
    });
    audit.stop();
  });

  it('keeps `user.target` from the event when the request user is resolved', async () => {
    const audit = new AuditService(logger);
    const auditSetup = audit.setup({
      license,
      config,
      logging,
      status,
      http,
      getCurrentUser,
      getSpaceId,
      getSID,
      recordAuditLoggingUsage,
    });
    const request = httpServerMock.createKibanaRequest();

    await auditSetup.asScoped(request).log({
      message: 'MESSAGE',
      event: { action: 'ACTION' },
      user: { name: 'DISCARDED', target: { id: 'kibana/relay', name: 'relay' } },
    });
    expect(logger.info).toHaveBeenLastCalledWith(
      'MESSAGE',
      expect.objectContaining({
        user: {
          id: 'uid',
          name: 'jdoe',
          roles: ['admin'],
          target: { id: 'kibana/relay', name: 'relay' },
        },
      })
    );
    audit.stop();
  });

  it('includes user.email when the current user has an email', async () => {
    const getCurrentUserWithEmail = jest.fn().mockReturnValue({
      username: 'jdoe',
      roles: ['admin'],
      profile_uid: 'uid',
      email: 'jdoe@example.com',
    });
    const audit = new AuditService(logger);
    const auditSetup = audit.setup({
      license,
      config,
      logging,
      status,
      http,
      getCurrentUser: getCurrentUserWithEmail,
      getSpaceId,
      getSID,
      recordAuditLoggingUsage,
    });
    const request = httpServerMock.createKibanaRequest();

    await auditSetup.asScoped(request).log({
      message: 'MESSAGE',
      event: { action: 'ACTION' },
    });
    expect(logger.info).toHaveBeenLastCalledWith(
      'MESSAGE',
      expect.objectContaining({
        user: { id: 'uid', name: 'jdoe', email: 'jdoe@example.com', roles: ['admin'] },
      })
    );
    audit.stop();
  });

  it('includes user.full_name when the current user has one', async () => {
    const getCurrentUserWithFullName = jest.fn().mockReturnValue({
      username: 'jdoe',
      roles: ['admin'],
      profile_uid: 'uid',
      full_name: 'Jane Doe',
    });
    const audit = new AuditService(logger);
    const auditSetup = audit.setup({
      license,
      config,
      logging,
      status,
      http,
      getCurrentUser: getCurrentUserWithFullName,
      getSpaceId,
      getSID,
      recordAuditLoggingUsage,
    });
    const request = httpServerMock.createKibanaRequest();

    await auditSetup.asScoped(request).log({
      message: 'MESSAGE',
      event: { action: 'ACTION' },
    });
    expect(logger.info).toHaveBeenLastCalledWith(
      'MESSAGE',
      expect.objectContaining({
        user: { id: 'uid', name: 'jdoe', full_name: 'Jane Doe', roles: ['admin'] },
      })
    );
    audit.stop();
  });

  describe('user.domain (Serverless OTel only)', () => {
    const getCurrentUserWithRealm = jest.fn().mockReturnValue({
      username: 'jdoe',
      roles: ['admin'],
      profile_uid: 'uid',
      authentication_realm: { name: 'cloud-saml-kibana', type: 'saml' },
    });

    const logWithConfig = async (
      auditConfig: Partial<ConfigType['audit']>,
      isServerless: boolean,
      getCurrentUserForRequest: jest.Mock = getCurrentUserWithRealm
    ) => {
      const audit = new AuditService(logger);
      const auditSetup = audit.setup({
        license,
        config: createAuditConfig(auditConfig),
        logging,
        status,
        http,
        isServerless,
        getCurrentUser: getCurrentUserForRequest,
        getSpaceId,
        getSID,
        recordAuditLoggingUsage,
      });

      await auditSetup
        .asScoped(httpServerMock.createKibanaRequest())
        .log({ message: 'MESSAGE', event: { action: 'ACTION' } });
      audit.stop();

      return (logger.info.mock.calls[logger.info.mock.calls.length - 1][1] as { user: object })
        .user;
    };

    const otelAppender = {
      enabled: true,
      appender: { type: 'otel' as const, protocol: 'http' as const, url: 'http://collector:4318' },
    };

    it('includes the authentication realm when serverless and shipping to OTel', async () => {
      expect(await logWithConfig(otelAppender, true)).toEqual({
        id: 'uid',
        name: 'jdoe',
        domain: 'cloud-saml-kibana',
        roles: ['admin'],
      });
    });

    it('omits it when serverless but not shipping to OTel', async () => {
      const user = await logWithConfig({ enabled: true }, true);
      expect(user).not.toHaveProperty('domain');
    });

    it('omits it when shipping to OTel but not serverless', async () => {
      const user = await logWithConfig(otelAppender, false);
      expect(user).not.toHaveProperty('domain');
    });

    it('omits it for a minimally authenticated user, and still logs the event', async () => {
      const minimalUser = createMinimallyAuthenticatedUser(
        sessionMock.createValue({ username: 'jdoe', userProfileId: 'uid' })
      );

      expect(
        await logWithConfig(otelAppender, true, jest.fn().mockReturnValue(minimalUser))
      ).toEqual({ id: 'uid', name: 'jdoe', roles: [] });
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('logs the request event for a minimally authenticated user from the post-auth hook', async () => {
      const minimalUser = createMinimallyAuthenticatedUser(
        sessionMock.createValue({ username: 'jdoe', userProfileId: 'uid' })
      );
      const audit = new AuditService(logger);
      audit.setup({
        license,
        config: createAuditConfig(otelAppender),
        logging,
        status,
        http,
        isServerless: true,
        getCurrentUser: jest.fn().mockReturnValue(minimalUser),
        getSpaceId,
        getSID,
        recordAuditLoggingUsage,
      });
      const [[onPostAuth]] = http.registerOnPostAuth.mock.calls;
      const request = httpServerMock.createKibanaRequest({ auth: { isAuthenticated: true } });

      await onPostAuth(
        request,
        httpServerMock.createResponseFactory(),
        httpServiceMock.createOnPostAuthToolkit()
      );
      await flushMicrotasks();

      expect(logger.info).toHaveBeenLastCalledWith(
        expect.any(String),
        expect.objectContaining({
          event: expect.objectContaining({ action: 'http_request' }),
          user: { id: 'uid', name: 'jdoe', roles: [] },
        })
      );
      expect(logger.error).not.toHaveBeenCalled();
      audit.stop();
    });
  });

  it('does not reject, and logs an error, when the event cannot be written', async () => {
    const audit = new AuditService(logger);
    const auditSetup = audit.setup({
      license,
      config,
      logging,
      status,
      http,
      getCurrentUser,
      getSpaceId,
      getSID: jest.fn().mockRejectedValue(new Error('Session index is unavailable.')),
      recordAuditLoggingUsage,
    });

    await expect(
      auditSetup
        .asScoped(httpServerMock.createKibanaRequest())
        .log({ message: 'MESSAGE', event: { action: 'ACTION' } })
    ).resolves.toBeUndefined();
    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      'Failed to write audit event [action=ACTION]: Session index is unavailable.'
    );
    audit.stop();
  });

  it('logs event enriched with meta data from fake request', async () => {
    const audit = new AuditService(logger);
    const auditSetup = audit.setup({
      license,
      config,
      logging,
      status,
      http,
      getCurrentUser,
      getSpaceId: () => undefined,
      getSID: () => Promise.resolve(undefined),
      recordAuditLoggingUsage,
    });

    const fakeRawRequest: FakeRawRequest = {
      headers: {},
    };
    const request = kibanaRequestFactory(fakeRawRequest);

    await auditSetup.asScoped(request).log({
      message: 'MESSAGE',
      event: { action: 'ACTION' },
    });
    expect(logger.info).toHaveBeenLastCalledWith('MESSAGE', {
      client: {
        ip: undefined,
      },
      event: {
        action: 'ACTION',
      },
      http: undefined,
      kibana: {
        session_id: undefined,
        space_id: undefined,
      },
      trace: {
        id: expect.any(String),
      },
      user: {
        id: 'uid',
        name: 'jdoe',
        roles: ['admin'],
      },
    });
    audit.stop();
  });

  it('logs space_id from a fake request that carries a spaceId', async () => {
    const audit = new AuditService(logger);
    const auditSetup = audit.setup({
      license,
      config,
      logging,
      status,
      http,
      getCurrentUser,
      // Mirror real wiring (spacesService.getSpaceId) by sourcing the space id
      // directly from the request.
      getSpaceId: (req) => req.spaceId,
      getSID: () => Promise.resolve(undefined),
      recordAuditLoggingUsage,
    });

    const fakeRawRequest: FakeRawRequest = {
      headers: {},
      spaceId: asSpaceId('my-space'),
    };
    const request = kibanaRequestFactory(fakeRawRequest);

    await auditSetup.asScoped(request).log({
      message: 'MESSAGE',
      event: { action: 'ACTION' },
    });
    expect(logger.info).toHaveBeenLastCalledWith(
      'MESSAGE',
      expect.objectContaining({
        kibana: expect.objectContaining({ space_id: 'my-space' }),
      })
    );
    audit.stop();
  });

  describe('service accounts', () => {
    const SERVICE_ACCOUNT_ID = 'kibana/nightshift-relay';
    const serviceAccountPrincipal = {
      type: 'service_account' as const,
      serviceAccountId: SERVICE_ACCOUNT_ID,
      variant: 'stack' as const,
    };

    const setupWith = (
      overrides: Partial<Parameters<AuditService['setup']>[0]> = {}
    ): { audit: AuditService; auditSetup: ReturnType<AuditService['setup']> } => {
      const audit = new AuditService(logger);
      const auditSetup = audit.setup({
        license,
        config,
        logging,
        status,
        http,
        getCurrentUser: () => null,
        getSpaceId: (req) => req.spaceId,
        getSID: () => Promise.resolve(undefined),
        recordAuditLoggingUsage,
        ...overrides,
      });
      return { audit, auditSetup };
    };

    const serviceAccountFakeRequest = () =>
      kibanaRequestFactory({
        headers: { authorization: 'Bearer essu_token' },
        spaceId: asSpaceId('my-space'),
      } as FakeRawRequest);

    it('names the service account a fake request runs as, without roles', async () => {
      const getFakeRequestPrincipal = jest.fn().mockReturnValue(serviceAccountPrincipal);
      const { audit, auditSetup } = setupWith({ getFakeRequestPrincipal });
      const request = serviceAccountFakeRequest();

      await auditSetup.asScoped(request).log({ message: 'MESSAGE', event: { action: 'ACTION' } });

      expect(getFakeRequestPrincipal).toHaveBeenCalledWith(request);
      expect(logger.info).toHaveBeenLastCalledWith(
        'MESSAGE',
        expect.objectContaining({
          user: { id: SERVICE_ACCOUNT_ID, name: SERVICE_ACCOUNT_ID },
          kibana: { space_id: 'my-space', session_id: undefined },
          trace: { id: request.id },
        })
      );
      audit.stop();
    });

    it('keeps `user.target` from the event on a service account fake request', async () => {
      const { audit, auditSetup } = setupWith({
        getFakeRequestPrincipal: () => serviceAccountPrincipal,
      });

      await auditSetup.asScoped(serviceAccountFakeRequest()).log({
        message: 'MESSAGE',
        event: { action: 'ACTION' },
        user: { name: 'DISCARDED', target: { id: 'kibana/other-account' } },
      });

      expect(logger.info).toHaveBeenLastCalledWith(
        'MESSAGE',
        expect.objectContaining({
          user: {
            id: SERVICE_ACCOUNT_ID,
            name: SERVICE_ACCOUNT_ID,
            target: { id: 'kibana/other-account' },
          },
        })
      );
      audit.stop();
    });

    it('keeps the event user on a fake request the service accounts backend did not mint', async () => {
      const { audit, auditSetup } = setupWith({ getFakeRequestPrincipal: () => null });

      await auditSetup.asScoped(serviceAccountFakeRequest()).log({
        message: 'MESSAGE',
        event: { action: 'ACTION' },
        user: { name: 'EVENT_USER' },
      });

      expect(logger.info).toHaveBeenLastCalledWith(
        'MESSAGE',
        expect.objectContaining({ user: { name: 'EVENT_USER' } })
      );
      audit.stop();
    });

    it('uses the service account id as `user.id` for a request authenticated with a service account token', async () => {
      const getFakeRequestPrincipal = jest.fn();
      const { audit, auditSetup } = setupWith({
        getFakeRequestPrincipal,
        getCurrentUser: () =>
          ({
            username: SERVICE_ACCOUNT_ID,
            roles: [],
            authentication_provider: { type: 'http', name: '__http__' },
            authentication_realm: { type: '_service_account', name: '_service_account' },
          }) as never,
      });

      await auditSetup
        .asScoped(httpServerMock.createKibanaRequest())
        .log({ message: 'MESSAGE', event: { action: 'ACTION' } });

      expect(logger.info).toHaveBeenLastCalledWith(
        'MESSAGE',
        expect.objectContaining({
          user: { id: SERVICE_ACCOUNT_ID, name: SERVICE_ACCOUNT_ID, roles: [] },
        })
      );
      expect(getFakeRequestPrincipal).not.toHaveBeenCalled();
      audit.stop();
    });

    it('leaves a user with a profile unchanged, without asking about fake requests', async () => {
      const getFakeRequestPrincipal = jest.fn();
      const { audit, auditSetup } = setupWith({ getFakeRequestPrincipal, getCurrentUser });

      await auditSetup
        .asScoped(httpServerMock.createKibanaRequest())
        .log({ message: 'MESSAGE', event: { action: 'ACTION' } });

      expect(logger.info).toHaveBeenLastCalledWith(
        'MESSAGE',
        expect.objectContaining({ user: { id: 'uid', name: 'jdoe', roles: ['admin'] } })
      );
      expect(getFakeRequestPrincipal).not.toHaveBeenCalled();
      audit.stop();
    });

    // `log` is not awaited by its callers, so a workload can release its fake request while the
    // session lookup is still pending.
    it('names the service account even when the fake request is released before the event is written', async () => {
      let resolveSID: (sid: string | undefined) => void = () => {};
      const getFakeRequestPrincipal = jest.fn().mockReturnValue(serviceAccountPrincipal);
      const { audit, auditSetup } = setupWith({
        getFakeRequestPrincipal,
        getSID: () =>
          new Promise((resolve) => {
            resolveSID = resolve;
          }),
      });

      const logged = auditSetup
        .asScoped(serviceAccountFakeRequest())
        .log({ message: 'MESSAGE', event: { action: 'ACTION' } });
      getFakeRequestPrincipal.mockReturnValue(null);
      resolveSID(undefined);
      await logged;

      expect(logger.info).toHaveBeenLastCalledWith(
        'MESSAGE',
        expect.objectContaining({ user: { id: SERVICE_ACCOUNT_ID, name: SERVICE_ACCOUNT_ID } })
      );
      audit.stop();
    });
  });

  it('does not log to audit logger if event matches ignore filter', async () => {
    const audit = new AuditService(logger);
    const auditSetup = audit.setup({
      license,
      config: {
        enabled: true,
        include_saved_object_names: false,
        appender: {
          type: 'console',
          layout: {
            type: 'json',
          },
        },
        ignore_filters: [{ actions: ['ACTION'] }],
      },
      logging,
      status,
      http,
      getCurrentUser,
      getSpaceId,
      getSID,
      recordAuditLoggingUsage,
    });
    const request = httpServerMock.createKibanaRequest({
      kibanaRequestState: {
        requestId: 'REQUEST_ID',
        requestUuid: 'REQUEST_UUID',
        startTime: Date.now(),
      },
    });

    await auditSetup.asScoped(request).log({ message: 'MESSAGE', event: { action: 'ACTION' } });
    expect(logger.info).not.toHaveBeenCalled();
    audit.stop();
  });

  it('does not log to audit logger if no event was generated', async () => {
    const audit = new AuditService(logger);
    const auditSetup = audit.setup({
      license,
      config: {
        enabled: true,
        include_saved_object_names: false,
        appender: {
          type: 'console',
          layout: {
            type: 'json',
          },
        },
        ignore_filters: [{ actions: ['ACTION'] }],
      },
      logging,
      status,
      http,
      getCurrentUser,
      getSpaceId,
      getSID,
      recordAuditLoggingUsage,
    });
    const request = httpServerMock.createKibanaRequest({
      kibanaRequestState: {
        requestId: 'REQUEST_ID',
        requestUuid: 'REQUEST_UUID',
        startTime: Date.now(),
      },
    });

    await auditSetup.asScoped(request).log(undefined);
    expect(logger.info).not.toHaveBeenCalled();
    audit.stop();
  });

  it('does not log to audit logger if info logging level is disabled', async () => {
    logger.isLevelEnabled.mockReturnValue(false);

    const audit = new AuditService(logger);
    const auditSetup = audit.setup({
      license,
      config,
      logging,
      status,
      http,
      getCurrentUser,
      getSpaceId,
      getSID,
      recordAuditLoggingUsage,
    });
    const request = httpServerMock.createKibanaRequest({
      socket: { remoteAddress: '3.3.3.3' } as Socket,
      headers: {
        'x-forwarded-for': '1.1.1.1, 2.2.2.2',
      },
      kibanaRequestState: {
        requestId: 'REQUEST_ID',
        requestUuid: 'REQUEST_UUID',
        startTime: Date.now(),
      },
    });

    await auditSetup.asScoped(request).log({
      message: 'MESSAGE',
      event: { action: 'ACTION' },
      http: { request: { method: 'GET' } },
    });

    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.isLevelEnabled).toHaveBeenCalledTimes(1);
    expect(logger.isLevelEnabled).toHaveBeenCalledWith('info');

    audit.stop();
  });
});

describe('#withoutRequest', () => {
  it('logs event without additional meta data', async () => {
    const audit = new AuditService(logger);
    const auditSetup = audit.setup({
      license,
      config,
      logging,
      status,
      http,
      getCurrentUser,
      getSpaceId,
      getSID,
      recordAuditLoggingUsage,
    });

    await auditSetup.withoutRequest.log({ message: 'MESSAGE', event: { action: 'ACTION' } });
    expect(logger.info).toHaveBeenCalledWith('MESSAGE', {
      event: { action: 'ACTION' },
    });
    audit.stop();
  });

  it('does not log to audit logger if event matches ignore filter', async () => {
    const audit = new AuditService(logger);
    const auditSetup = audit.setup({
      license,
      config: {
        enabled: true,
        include_saved_object_names: false,
        appender: {
          type: 'console',
          layout: {
            type: 'json',
          },
        },
        ignore_filters: [{ actions: ['ACTION'] }],
      },
      logging,
      status,
      http,
      getCurrentUser,
      getSpaceId,
      getSID,
      recordAuditLoggingUsage,
    });

    await auditSetup.withoutRequest.log({ message: 'MESSAGE', event: { action: 'ACTION' } });
    expect(logger.info).not.toHaveBeenCalled();
    audit.stop();
  });

  it('does not log to audit logger if no event was generated', async () => {
    const audit = new AuditService(logger);
    const auditSetup = audit.setup({
      license,
      config: {
        enabled: true,
        include_saved_object_names: false,
        appender: {
          type: 'console',
          layout: {
            type: 'json',
          },
        },
        ignore_filters: [{ actions: ['ACTION'] }],
      },
      logging,
      status,
      http,
      getCurrentUser,
      getSpaceId,
      getSID,
      recordAuditLoggingUsage,
    });

    await auditSetup.withoutRequest.log(undefined);
    expect(logger.info).not.toHaveBeenCalled();
    audit.stop();
  });
});

describe('#createLoggingConfig', () => {
  test('sets log level to `info` when audit logging is enabled and appender is defined', () => {
    const features = { allowAuditLogging: true };

    const loggingConfig = createLoggingConfig({
      enabled: true,
      include_saved_object_names: false,
      appender: {
        type: 'console',
        layout: {
          type: 'pattern',
        },
      },
    })(features);

    expect(loggingConfig).toMatchInlineSnapshot(`
      Object {
        "appenders": Object {
          "auditTrailAppender": Object {
            "layout": Object {
              "type": "pattern",
            },
            "type": "console",
          },
        },
        "loggers": Array [
          Object {
            "appenders": Array [
              "auditTrailAppender",
            ],
            "level": "info",
            "name": "audit.ecs",
          },
        ],
      }
    `);
  });

  test('sets log level to `off` when audit logging is disabled', () => {
    const features = { allowAuditLogging: true };

    const loggingConfig = createLoggingConfig({
      enabled: false,
      include_saved_object_names: false,
      appender: {
        type: 'console',
        layout: {
          type: 'pattern',
        },
      },
    })(features);

    expect(loggingConfig.loggers![0].level).toEqual('off');
  });

  test('sets log level to `off` when license does not allow audit logging', () => {
    const features = { allowAuditLogging: false };

    const loggingConfig = createLoggingConfig({
      enabled: true,
      include_saved_object_names: false,
      appender: {
        type: 'console',
        layout: {
          type: 'pattern',
        },
      },
    })(features);

    expect(loggingConfig.loggers![0].level).toEqual('off');
  });

  test('injects the audit OTel attribute transform when serverless and using an OTel appender', async () => {
    const features = { allowAuditLogging: true };

    const loggingConfig = createLoggingConfig(
      {
        enabled: true,
        include_saved_object_names: false,
        appender: {
          type: 'otel',
          protocol: 'http',
          url: 'http://collector:4318/v1/logs',
        },
      },
      true
    )(features);

    const appenders = loggingConfig.appenders as Record<string, AppenderConfigType>;
    const otelAppender = appenders.auditTrailAppender as OtelAppenderPluginConfig;
    expect(otelAppender.transformAttributes).toBe(applyAuditOtelFieldMap);
  });

  test('the injected transform maps flattened audit attributes to the Serverless field set', async () => {
    const features = { allowAuditLogging: true };

    const loggingConfig = createLoggingConfig(
      {
        enabled: true,
        include_saved_object_names: false,
        appender: {
          type: 'otel',
          protocol: 'http',
          url: 'http://collector:4318/v1/logs',
        },
      },
      true
    )(features);

    const appenders = loggingConfig.appenders as Record<string, AppenderConfigType>;
    const otelAppender = appenders.auditTrailAppender as OtelAppenderPluginConfig;
    const transform = otelAppender.transformAttributes;
    if (!transform) {
      throw new Error('expected transformAttributes to be injected for a serverless OTel appender');
    }
    const transformed = transform({
      'log.logger': 'plugins.security.audit.ecs',
      'kibana.space_id': 'default',
      'client.ip': '1.2.3.4',
      'http.request.method': 'get',
      'url.scheme': 'http',
      'url.domain': 'localhost',
      'url.path': '/api/status',
    });

    // Spot-check each stage of the pipeline: rename, fan-out, addition, drop, default, uppercase.
    expect(transformed).toEqual({
      'kibana.space.id': 'default',
      'source.address': '1.2.3.4',
      'source.ip': '1.2.3.4',
      'http.request.method': 'GET',
      'url.original': 'http://localhost/api/status',
      'event.type': ['access'],
      'log.type': 'audit',
    });
  });

  test('does not inject the audit transform for non-OTel appenders', async () => {
    const features = { allowAuditLogging: true };

    const loggingConfig = createLoggingConfig({
      enabled: true,
      include_saved_object_names: false,
      appender: {
        type: 'console',
        layout: { type: 'pattern' },
      },
    })(features);

    const appenders = loggingConfig.appenders as Record<string, AppenderConfigType>;
    expect(appenders.auditTrailAppender).not.toHaveProperty('transformAttributes');
  });

  test('injects a minimal resource allowlist + attributes when using an OTel appender', () => {
    const features = { allowAuditLogging: true };

    const loggingConfig = createLoggingConfig(
      {
        enabled: true,
        include_saved_object_names: false,
        appender: {
          type: 'otel',
          protocol: 'http',
          url: 'http://collector:4318/v1/logs',
        },
      },
      true
    )(features);

    const appenders = loggingConfig.appenders as Record<string, AppenderConfigType>;
    const otelAppender = appenders.auditTrailAppender as OtelAppenderPluginConfig;
    expect(otelAppender.includeResources).toEqual(['service.name', 'service.type']);
    expect(otelAppender.attributes).toEqual(AUDIT_OTEL_RESOURCE_ATTRIBUTES);
    // project.id is captured before filtering and emitted only in per-record attributes.
    expect(otelAppender.promoteResourceAttributes).toEqual(AUDIT_OTEL_PROMOTE_RESOURCE_ATTRIBUTES);
  });

  test('preserves configured attributes for promotion while restricting the resource to service identity', () => {
    const features = { allowAuditLogging: true };

    const loggingConfig = createLoggingConfig(
      {
        enabled: true,
        include_saved_object_names: false,
        appender: {
          type: 'otel',
          protocol: 'http',
          url: 'http://collector:4318/v1/logs',
          attributes: {
            'custom.attr': 'value',
            'project.id': 'configured-project',
            'service.name': 'custom-service',
            'service.type': 'custom-type',
          },
          promoteResourceAttributes: ['custom.attr'],
        },
      },
      true
    )(features);

    const appenders = loggingConfig.appenders as Record<string, AppenderConfigType>;
    const otelAppender = appenders.auditTrailAppender as OtelAppenderPluginConfig;
    expect(otelAppender.attributes).toEqual({
      'custom.attr': 'value',
      'project.id': 'configured-project',
      ...AUDIT_OTEL_RESOURCE_ATTRIBUTES,
    });
    expect(otelAppender.includeResources).toEqual(['service.name', 'service.type']);
    expect(otelAppender.promoteResourceAttributes).toEqual([
      'custom.attr',
      ...AUDIT_OTEL_PROMOTE_RESOURCE_ATTRIBUTES,
    ]);
  });

  test('does not inject the transform, includeResources or promoteResourceAttributes for non-OTel appenders', async () => {
    const features = { allowAuditLogging: true };

    const loggingConfig = createLoggingConfig({
      enabled: true,
      include_saved_object_names: false,
      appender: {
        type: 'console',
        layout: { type: 'pattern' },
      },
    })(features);

    const appenders = loggingConfig.appenders as Record<string, AppenderConfigType>;
    expect(appenders.auditTrailAppender).not.toHaveProperty('transformAttributes');
    expect(appenders.auditTrailAppender).not.toHaveProperty('includeResources');
    expect(appenders.auditTrailAppender).not.toHaveProperty('promoteResourceAttributes');
  });

  test('does not inject audit transforms for an OTel appender when not serverless', () => {
    const features = { allowAuditLogging: true };

    const loggingConfig = createLoggingConfig(
      {
        enabled: true,
        include_saved_object_names: false,
        appender: {
          type: 'otel',
          protocol: 'http',
          url: 'http://collector:4318/v1/logs',
        },
      },
      // not serverless — the OTel appender is left untouched
      false
    )(features);

    // The transform is Serverless-only: on other build flavors the OTel appender passes through
    // unchanged (full resource, raw ECS field names).
    const appenders = loggingConfig.appenders as Record<string, AppenderConfigType>;
    const otelAppender = appenders.auditTrailAppender as OtelAppenderPluginConfig;
    expect(otelAppender).not.toHaveProperty('transformAttributes');
    expect(otelAppender).not.toHaveProperty('includeResources');
    expect(otelAppender).not.toHaveProperty('promoteResourceAttributes');
  });
});

describe('#getForwardedFor', () => {
  it('extracts x-forwarded-for header from request', () => {
    const request = httpServerMock.createKibanaRequest({
      headers: {
        'x-forwarded-for': '1.1.1.1',
      },
    });
    expect(getForwardedFor(request)).toBe('1.1.1.1');
  });

  it('concatenates multiple headers into single string in correct order', () => {
    const request = httpServerMock.createKibanaRequest({
      headers: {
        // @ts-expect-error Headers can be arrays but HAPI mocks are incorrectly typed
        'x-forwarded-for': ['1.1.1.1, 2.2.2.2', '3.3.3.3'],
      },
    });
    expect(getForwardedFor(request)).toBe('1.1.1.1, 2.2.2.2, 3.3.3.3');
  });

  it('returns undefined when header not present', () => {
    const request = httpServerMock.createKibanaRequest();
    expect(getForwardedFor(request)).toBeUndefined();
  });
});

describe('#filterEvent', () => {
  let event: AuditEvent;

  beforeEach(() => {
    event = {
      message: 'this is my audit message',
      event: {
        action: 'http_request',
        category: ['web'],
        type: ['access'],
        outcome: 'success',
      },
      user: {
        name: 'jdoe',
      },
      kibana: {
        space_id: 'default',
      },
    };
  });

  test('keeps event when ignore filters are undefined or empty', () => {
    expect(filterEvent(event, undefined)).toBeTruthy();
    expect(filterEvent(event, [])).toBeTruthy();
  });

  test('filters event correctly when a single match is found per criteria', () => {
    expect(filterEvent(event, [{ actions: ['NO_MATCH'] }])).toBeTruthy();
    expect(filterEvent(event, [{ actions: ['NO_MATCH', 'http_request'] }])).toBeFalsy();
    expect(filterEvent(event, [{ categories: ['NO_MATCH', 'web'] }])).toBeFalsy();
    expect(filterEvent(event, [{ types: ['NO_MATCH', 'access'] }])).toBeFalsy();
    expect(filterEvent(event, [{ outcomes: ['NO_MATCH', 'success'] }])).toBeFalsy();
    expect(filterEvent(event, [{ spaces: ['NO_MATCH', 'default'] }])).toBeFalsy();
    expect(filterEvent(event, [{ users: ['NO_MATCH', 'jdoe'] }])).toBeFalsy();
  });

  test('keeps event when one criteria per rule does not match', () => {
    expect(
      filterEvent(event, [
        {
          actions: ['NO_MATCH'],
          categories: ['web'],
          types: ['access'],
          outcomes: ['success'],
          spaces: ['default'],
          users: ['jdoe'],
        },
        {
          actions: ['http_request'],
          categories: ['NO_MATCH'],
          types: ['access'],
          outcomes: ['success'],
          spaces: ['default'],
          users: ['jdoe'],
        },
        {
          actions: ['http_request'],
          categories: ['web'],
          types: ['NO_MATCH'],
          outcomes: ['success'],
          spaces: ['default'],
          users: ['jdoe'],
        },
        {
          actions: ['http_request'],
          categories: ['web'],
          types: ['access'],
          outcomes: ['NO_MATCH'],
          spaces: ['default'],
          users: ['jdoe'],
        },
        {
          actions: ['http_request'],
          categories: ['web'],
          types: ['access'],
          outcomes: ['success'],
          spaces: ['NO_MATCH'],
          users: ['jdoe'],
        },
        {
          actions: ['http_request'],
          categories: ['web'],
          types: ['access'],
          outcomes: ['success'],
          spaces: ['default'],
          users: ['NO_MATCH'],
        },
      ])
    ).toBeTruthy();
  });

  test('keeps event when one item per category does not match', () => {
    event = {
      message: 'this is my audit message',
      event: {
        action: 'http_request',
        category: ['authentication', 'web'],
        type: ['access'],
        outcome: 'success',
      },
      user: {
        name: 'jdoe',
      },
      kibana: {
        space_id: 'default',
      },
    };

    expect(
      filterEvent(event, [
        {
          actions: ['http_request'],
          categories: ['web', 'NO_MATCH'],
          types: ['access'],
          outcomes: ['success'],
          spaces: ['default'],
          users: ['jdoe'],
        },
      ])
    ).toBeTruthy();
  });

  test('keeps event when one item per type does not match', () => {
    event = {
      message: 'this is my audit message',
      event: {
        action: 'http_request',
        category: ['web'],
        type: ['access', 'user'],
        outcome: 'success',
      },
      user: {
        name: 'jdoe',
      },
      kibana: {
        space_id: 'default',
      },
    };

    expect(
      filterEvent(event, [
        {
          actions: ['http_request'],
          categories: ['web'],
          types: ['access', 'NO_MATCH'],
          outcomes: ['success'],
          spaces: ['default'],
          users: ['jdoe'],
        },
      ])
    ).toBeTruthy();
  });

  test('filters out event when all criteria in a single rule match', () => {
    expect(
      filterEvent(event, [
        {
          actions: ['NO_MATCH'],
          categories: ['NO_MATCH'],
          types: ['NO_MATCH'],
          outcomes: ['NO_MATCH'],
          spaces: ['NO_MATCH'],
          users: ['NO_MATCH'],
        },
        {
          actions: ['http_request'],
          categories: ['web'],
          types: ['access'],
          outcomes: ['success'],
          spaces: ['default'],
          users: ['jdoe'],
        },
      ])
    ).toBeFalsy();
  });

  test('filters out event when all categories match', () => {
    event = {
      message: 'this is my audit message',
      event: {
        action: 'http_request',
        category: ['authentication', 'web'],
        type: ['access'],
        outcome: 'success',
      },
      user: {
        name: 'jdoe',
      },
      kibana: {
        space_id: 'default',
      },
    };

    expect(
      filterEvent(event, [
        {
          actions: ['http_request'],
          categories: ['authentication', 'web'],
          types: ['access'],
          outcomes: ['success'],
          spaces: ['default'],
          users: ['jdoe'],
        },
      ])
    ).toBeFalsy();
  });

  test('filters out event when all types match', () => {
    event = {
      message: 'this is my audit message',
      event: {
        action: 'http_request',
        category: ['web'],
        type: ['access', 'user'],
        outcome: 'success',
      },
      user: {
        name: 'jdoe',
      },
      kibana: {
        space_id: 'default',
      },
    };

    expect(
      filterEvent(event, [
        {
          actions: ['http_request'],
          categories: ['web'],
          types: ['access', 'user'],
          outcomes: ['success'],
          spaces: ['default'],
        },
      ])
    ).toBeFalsy();
  });
});

describe('runtime audit log write failures', () => {
  let testDir: string;

  beforeEach(() => {
    testDir = mkdtempSync(join(tmpdir(), 'kbn-audit-service-'));
  });

  afterEach(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  const setupWithFileAppender = (
    securityLicense: SecurityLicense = licenseMock.create({ allowAuditLogging: true })
  ) => {
    const fileName = join(testDir, 'audit.log');
    const audit = new AuditService(logger);
    const statusMock = statusServiceMock.createSetupContract();

    audit.setup({
      license: securityLicense,
      config: createAuditConfig({
        enabled: true,
        appender: { type: 'file', fileName, layout: { type: 'json' } },
      }),
      logging,
      status: statusMock,
      http,
      getCurrentUser,
      getSpaceId,
      getSID,
      recordAuditLoggingUsage,
    });

    const loggingConfigs: LoggerContextConfigInput[] = [];
    (logging.configure.mock.calls[0][0] as Observable<LoggerContextConfigInput>).subscribe((c) =>
      loggingConfigs.push(c)
    );

    const statuses: ServiceStatus[] = [];
    (statusMock.set.mock.calls[0][0] as Observable<ServiceStatus>).subscribe((s) =>
      statuses.push(s)
    );

    return { audit, fileName, loggingConfigs, statuses };
  };

  const auditAppender = (loggerContextConfig: LoggerContextConfigInput) =>
    (loggerContextConfig.appenders as Record<string, FileAppenderPluginConfig>).auditTrailAppender;

  it('hands the appender an `onWriteError` handler so a mid-write failure cannot crash Kibana', () => {
    const { audit, loggingConfigs } = setupWithFileAppender();

    const appender = auditAppender(loggingConfigs[0]);

    expect(appender.type).toEqual('file');
    expect(appender.onWriteError).toEqual(expect.any(Function));
    audit.stop();
  });

  it('reports degraded when the appender fails mid-write, not only at startup', () => {
    const { audit, fileName, loggingConfigs, statuses } = setupWithFileAppender();
    const { onWriteError } = auditAppender(loggingConfigs[0]);

    expect(statuses.at(-1)!.level).toEqual(ServiceStatusLevels.available);

    onWriteError!({ path: fileName, code: 'ENOSPC', reason: 'ENOSPC: no space left on device' });

    expect(statuses.at(-1)!.level).toEqual(ServiceStatusLevels.degraded);
    expect(statuses.at(-1)!.summary).toEqual('Audit log cannot be written');
    expect(statuses.at(-1)!.detail).toContain('ENOSPC');
    audit.stop();
  });

  it('turns the audit logger off once a write has failed, so the appender stops being used', () => {
    const { audit, fileName, loggingConfigs } = setupWithFileAppender();
    const { onWriteError } = auditAppender(loggingConfigs[0]);

    expect(loggingConfigs[0].loggers![0].level).toEqual('info');

    onWriteError!({ path: fileName, code: 'EROFS', reason: 'EROFS: read-only file system' });

    expect(loggingConfigs.at(-1)!.loggers![0].level).toEqual('off');
    audit.stop();
  });

  it('reconfigures the logger only once, no matter how many writes fail before it goes off', () => {
    const { audit, fileName, loggingConfigs } = setupWithFileAppender();
    const { onWriteError } = auditAppender(loggingConfigs[0]);
    const configCount = loggingConfigs.length;

    // The appender now discards an errored stream and reopens the file, so records still in flight
    // before the logger turns off each report a failure.
    onWriteError!({ path: fileName, code: 'ENOSPC', reason: 'ENOSPC: no space left on device' });
    onWriteError!({ path: fileName, code: 'ENOSPC', reason: 'ENOSPC: no space left on device' });
    onWriteError!({ path: fileName, code: 'ENOSPC', reason: 'ENOSPC: no space left on device' });

    expect(loggingConfigs).toHaveLength(configCount + 1);
    expect(loggingConfigs.at(-1)!.loggers![0].level).toEqual('off');
    audit.stop();
  });

  it('stays paused across a license change, since the probe cannot see a full disk', () => {
    const features$ = new BehaviorSubject({
      allowAuditLogging: true,
    } as SecurityLicenseFeatures);
    const { audit, fileName, loggingConfigs, statuses } = setupWithFileAppender(
      licenseMock.create(features$)
    );
    const { onWriteError } = auditAppender(loggingConfigs[0]);

    onWriteError!({ path: fileName, code: 'ENOSPC', reason: 'ENOSPC: no space left on device' });

    expect(loggingConfigs.at(-1)!.loggers![0].level).toEqual('off');
    expect(statuses.at(-1)!.level).toEqual(ServiceStatusLevels.degraded);

    features$.next({ allowAuditLogging: false } as SecurityLicenseFeatures);
    features$.next({ allowAuditLogging: true } as SecurityLicenseFeatures);

    expect(loggingConfigs.at(-1)!.loggers![0].level).toEqual('off');
    expect(auditAppender(loggingConfigs.at(-1)!).type).toEqual('console');
    expect(statuses.at(-1)!.level).toEqual(ServiceStatusLevels.degraded);
    audit.stop();
  });

  it('always installs its own handler, ignoring anything an operator put in the appender config', () => {
    const operatorHandler = jest.fn();
    const auditHandler = jest.fn();
    const auditConfig = createAuditConfig({
      enabled: true,
      appender: {
        type: 'file',
        fileName: join(testDir, 'audit.log'),
        layout: { type: 'json' },
        onWriteError: operatorHandler,
      } as AppenderConfigType,
    });

    const loggingConfig = createLoggingConfig(
      auditConfig,
      false,
      undefined,
      auditHandler
    )({ allowAuditLogging: true });
    auditAppender(loggingConfig).onWriteError!({ path: 'audit.log', reason: 'ENOSPC' });

    expect(auditHandler).toHaveBeenCalledTimes(1);
    expect(operatorHandler).not.toHaveBeenCalled();
  });
});
