/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { SamlSessionManager } from '@kbn/test-saml-auth';
import { test } from '@playwright/test';
import type { ScoutTestConfig } from '../../types';
import type { ScoutLogger } from './logger';
import { beginCloudLogin, createSamlSessionManager } from './saml_auth';

jest.mock('@playwright/test', () => ({ test: { info: jest.fn() } }));

jest.mock('@kbn/test-saml-auth', () => ({
  SamlSessionManager: jest.fn(),
}));

const SamlSessionManagerMock = SamlSessionManager as unknown as jest.Mock;

const log = { serviceLoaded: jest.fn() } as unknown as ScoutLogger;

const echConfig: ScoutTestConfig = {
  serverless: false,
  isCloud: true,
  http2: false,
  uiam: false,
  license: 'trial',
  cloudHostName: 'qa.elastic-cloud.com',
  cloudUsersFilePath: '/secrets/role_users.json',
  hosts: {
    kibana: 'https://my.deployment.kb.co',
    elasticsearch: 'https://my.deployment.es.co',
  },
  auth: { username: 'elastic', password: 'changeme' },
};

describe('createSamlSessionManager', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it(`routes the worker's custom role through the custom SAML provider`, () => {
    createSamlSessionManager(
      { ...echConfig, customSamlProviderName: 'qaf' },
      log,
      'custom_role_worker_1'
    );

    expect(SamlSessionManagerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        customSamlRealm: { providerName: 'qaf', roles: ['custom_role_worker_1'] },
        cloudLoginRetryBudgetMs: 120_000,
        onCloudLoginStart: expect.any(Function),
      })
    );
  });

  it(`doesn't set a custom SAML realm when the config has no provider`, () => {
    createSamlSessionManager(echConfig, log, 'custom_role_worker_1');

    expect(SamlSessionManagerMock.mock.calls[0][0].customSamlRealm).toBeUndefined();
  });

  it(`doesn't set a custom SAML realm without a custom role name`, () => {
    createSamlSessionManager({ ...echConfig, customSamlProviderName: 'qaf' }, log);

    expect(SamlSessionManagerMock.mock.calls[0][0].customSamlRealm).toBeUndefined();
  });
});

describe('beginCloudLogin', () => {
  afterEach(() => jest.restoreAllMocks());

  it('adds only the time spent logging in to the test budget', () => {
    const testInfo = {
      timeout: 90_000,
      setTimeout(timeout: number) {
        this.timeout = timeout;
      },
    };
    (test.info as jest.Mock).mockReturnValue(testInfo);
    jest.spyOn(Date, 'now').mockReturnValueOnce(10_000).mockReturnValueOnce(52_000);

    const finish = beginCloudLogin();
    expect(testInfo.timeout).toBe(210_000);
    finish();
    expect(testInfo.timeout).toBe(132_000);
  });

  it('keeps a positive beforeAll timeout across repeated Cloud logins', () => {
    let hookTimeout = 90_000;
    const testInfo = {
      get timeout() {
        return 90_000;
      },
      setTimeout(timeout: number) {
        hookTimeout = timeout;
      },
    };
    (test.info as jest.Mock).mockReturnValue(testInfo);
    jest
      .spyOn(Date, 'now')
      .mockReturnValueOnce(10_000)
      .mockReturnValueOnce(40_000)
      .mockReturnValueOnce(40_000)
      .mockReturnValueOnce(55_000);

    beginCloudLogin()();
    expect(hookTimeout).toBe(120_000);
    beginCloudLogin()();
    expect(hookTimeout).toBe(135_000);
  });

  it('keeps a timeout extension while another Cloud login is still active', () => {
    let hookTimeout = 90_000;
    const testInfo = {
      get timeout() {
        return 90_000;
      },
      setTimeout(timeout: number) {
        hookTimeout = timeout;
      },
    };
    (test.info as jest.Mock).mockReturnValue(testInfo);
    jest
      .spyOn(Date, 'now')
      .mockReturnValueOnce(10_000)
      .mockReturnValueOnce(10_000)
      .mockReturnValueOnce(20_000)
      .mockReturnValueOnce(30_000);

    const finishFirst = beginCloudLogin();
    const finishSecond = beginCloudLogin();
    finishFirst();
    expect(hookTimeout).toBe(220_000);
    finishSecond();
    expect(hookTimeout).toBe(120_000);
  });

  it('does not carry a beforeAll login extension into the test body', () => {
    let currentTimeout = 90_000;
    let inHook = true;
    const testInfo = {
      get timeout() {
        return inHook ? 90_000 : currentTimeout;
      },
      setTimeout(timeout: number) {
        currentTimeout = timeout;
      },
    };
    (test.info as jest.Mock).mockReturnValue(testInfo);
    jest
      .spyOn(Date, 'now')
      .mockReturnValueOnce(10_000)
      .mockReturnValueOnce(40_000)
      .mockReturnValueOnce(50_000)
      .mockReturnValueOnce(60_000);

    beginCloudLogin()();
    inHook = false;
    currentTimeout = 90_000;
    beginCloudLogin()();
    expect(testInfo.timeout).toBe(100_000);
  });

  it('leaves non-Playwright callers alone', () => {
    (test.info as jest.Mock).mockImplementation(() => {
      throw new Error('no active test');
    });
    expect(beginCloudLogin()).not.toThrow();
  });

  it('leaves an unlimited Playwright timeout unchanged', () => {
    const setTimeout = jest.fn();
    (test.info as jest.Mock).mockReturnValue({ timeout: 0, setTimeout });

    beginCloudLogin()();

    expect(setTimeout).not.toHaveBeenCalled();
  });
});
