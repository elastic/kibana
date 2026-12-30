/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { rawConfigService, configService, logger, mockServer } from './index.test.mocks';

import { BehaviorSubject } from 'rxjs';
import { filter, first } from 'rxjs';
import { CriticalError } from '@kbn/core-base-server-internal';
import { REPO_ROOT } from '@kbn/repo-info';
import { Env } from '@kbn/config';
import { getEnvOptions } from '@kbn/config-mocks';
import { Root } from '.';

const env = Env.createDefault(REPO_ROOT, getEnvOptions());

let mockConsoleError: jest.SpyInstance;

beforeEach(() => {
  jest.spyOn(global.process, 'exit').mockReturnValue(undefined as never);
  mockConsoleError = jest.spyOn(console, 'error').mockReturnValue(undefined);
  logger.upgrade.mockResolvedValue(undefined);
  rawConfigService.getConfig$.mockReturnValue(new BehaviorSubject({ someValue: 'foo' }));
  configService.atPath.mockReturnValue(new BehaviorSubject({ someValue: 'foo' }));
});

afterEach(() => {
  jest.clearAllMocks();
  logger.asLoggerFactory.mockClear();
  logger.stop.mockClear();
  rawConfigService.getConfig$.mockClear();

  logger.upgrade.mockReset();
  configService.atPath.mockReset();
  mockServer.preboot.mockReset();
  mockServer.setup.mockReset();
  mockServer.stop.mockReset();
});

test('preboot services on "preboot"', async () => {
  const root = new Root(rawConfigService, env);

  expect(logger.upgrade).not.toHaveBeenCalled();
  expect(mockServer.preboot).not.toHaveBeenCalled();

  await root.preboot();

  expect(logger.upgrade).toHaveBeenCalledTimes(1);
  expect(logger.upgrade).toHaveBeenLastCalledWith({ someValue: 'foo' });
  expect(mockServer.preboot).toHaveBeenCalledTimes(1);
});

test('sets up services on "setup"', async () => {
  const root = new Root(rawConfigService, env);

  expect(mockServer.setup).not.toHaveBeenCalled();

  await root.preboot();
  await root.setup();

  expect(mockServer.setup).toHaveBeenCalledTimes(1);
});

test('upgrades logging configuration after preboot', async () => {
  const mockLoggingConfig$ = new BehaviorSubject({ someValue: 'foo' });
  configService.atPath.mockReturnValue(mockLoggingConfig$);

  const root = new Root(rawConfigService, env);
  await root.preboot();

  expect(logger.upgrade).toHaveBeenCalledTimes(1);
  expect(logger.upgrade).toHaveBeenLastCalledWith({ someValue: 'foo' });
  logger.upgrade.mockClear();

  mockLoggingConfig$.next({ someValue: 'bar' });

  expect(logger.upgrade).toHaveBeenCalledTimes(1);
  expect(logger.upgrade).toHaveBeenLastCalledWith({ someValue: 'bar' });
});

test('upgrades logging configuration after setup', async () => {
  const mockLoggingConfig$ = new BehaviorSubject({ someValue: 'foo' });
  configService.atPath.mockReturnValue(mockLoggingConfig$);

  const root = new Root(rawConfigService, env);
  await root.preboot();
  await root.setup();

  expect(logger.upgrade).toHaveBeenCalledTimes(1);
  expect(logger.upgrade).toHaveBeenLastCalledWith({ someValue: 'foo' });
  logger.upgrade.mockClear();

  mockLoggingConfig$.next({ someValue: 'bar' });

  expect(logger.upgrade).toHaveBeenCalledTimes(1);
  expect(logger.upgrade).toHaveBeenLastCalledWith({ someValue: 'bar' });
});

test('does not upgrade logging configuration when root config re-emits with unchanged logging config', async () => {
  const mockRootConfig$ = new BehaviorSubject({ logging: { someValue: 'foo' } } as any);
  configService.getConfig$.mockReturnValueOnce(mockRootConfig$);
  configService.atPath.mockReturnValue(new BehaviorSubject({ someValue: 'foo' }));

  const root = new Root(rawConfigService, env);
  await root.preboot();
  await root.setup();

  expect(logger.upgrade).toHaveBeenCalledTimes(1);
  logger.upgrade.mockClear();

  // Simulate an unrelated dynamic config override (e.g. feature_flags.overrides)
  mockRootConfig$.next({
    logging: { someValue: 'foo' },
    feature_flags: { overrides: { a: true } },
  });

  expect(logger.upgrade).not.toHaveBeenCalled();
});

test('upgrades logging configuration when raw config reloads with unchanged logging config (e.g. SIGHUP)', async () => {
  const mockRawConfig$ = new BehaviorSubject({ someValue: 'foo' });
  rawConfigService.getConfig$.mockReturnValue(mockRawConfig$);
  configService.atPath.mockImplementation(() => new BehaviorSubject({ someValue: 'foo' }));

  const root = new Root(rawConfigService, env);
  await root.preboot();
  await root.setup();

  expect(logger.upgrade).toHaveBeenCalledTimes(1);
  logger.upgrade.mockClear();

  mockRawConfig$.next({ someValue: 'foo' });

  expect(logger.upgrade).toHaveBeenCalledTimes(1);
  expect(logger.upgrade).toHaveBeenLastCalledWith({ someValue: 'foo' });
});

test('stops services on "shutdown"', async () => {
  const mockOnShutdown = jest.fn();
  const root = new Root(rawConfigService, env, mockOnShutdown);

  await root.preboot();
  await root.setup();

  expect(mockOnShutdown).not.toHaveBeenCalled();
  expect(logger.stop).not.toHaveBeenCalled();
  expect(mockServer.stop).not.toHaveBeenCalled();

  await root.shutdown();

  expect(mockOnShutdown).toHaveBeenCalledTimes(1);
  expect(mockOnShutdown).toHaveBeenCalledWith(undefined);
  expect(logger.stop).toHaveBeenCalledTimes(1);
  expect(mockServer.stop).toHaveBeenCalledTimes(1);
});

test('stops services on "shutdown" an calls `onShutdown` with error passed to `shutdown`', async () => {
  const mockOnShutdown = jest.fn();
  const root = new Root(rawConfigService, env, mockOnShutdown);

  await root.preboot();
  await root.setup();

  expect(mockOnShutdown).not.toHaveBeenCalled();
  expect(logger.stop).not.toHaveBeenCalled();
  expect(mockServer.stop).not.toHaveBeenCalled();

  const someFatalError = new Error('some fatal error');
  await root.shutdown(someFatalError);

  expect(mockOnShutdown).toHaveBeenCalledTimes(1);
  expect(mockOnShutdown).toHaveBeenCalledWith(someFatalError);
  expect(logger.stop).toHaveBeenCalledTimes(1);
  expect(mockServer.stop).toHaveBeenCalledTimes(1);
});

test('only shutdowns once', async () => {
  const mockOnShutdown = jest.fn();
  const root = new Root(rawConfigService, env, mockOnShutdown);

  await root.preboot();
  await root.setup();
  await root.start();

  await root.shutdown();
  await root.shutdown();

  expect(mockOnShutdown).toHaveBeenCalledTimes(1);
  expect(mockServer.stop).toHaveBeenCalledTimes(1);
});

test('fails and stops services if server preboot fails', async () => {
  const mockOnShutdown = jest.fn();
  const root = new Root(rawConfigService, env, mockOnShutdown);

  const serverError = new Error('server failed');
  mockServer.preboot.mockRejectedValue(serverError);

  expect(mockOnShutdown).not.toHaveBeenCalled();
  expect(logger.stop).not.toHaveBeenCalled();
  expect(mockServer.stop).not.toHaveBeenCalled();

  await expect(root.preboot()).rejects.toThrow('server failed');

  expect(mockOnShutdown).toHaveBeenCalledTimes(1);
  expect(mockOnShutdown).toHaveBeenCalledWith(serverError);
  expect(logger.stop).toHaveBeenCalledTimes(1);
  expect(mockServer.stop).toHaveBeenCalledTimes(1);
});

test('fails and stops services if server setup fails', async () => {
  const mockOnShutdown = jest.fn();
  const root = new Root(rawConfigService, env, mockOnShutdown);

  const serverError = new Error('server failed');
  mockServer.setup.mockRejectedValue(serverError);

  expect(mockOnShutdown).not.toHaveBeenCalled();
  expect(logger.stop).not.toHaveBeenCalled();
  expect(mockServer.stop).not.toHaveBeenCalled();

  await root.preboot();
  await expect(root.setup()).rejects.toThrow('server failed');

  expect(mockOnShutdown).toHaveBeenCalledTimes(1);
  expect(mockOnShutdown).toHaveBeenCalledWith(serverError);
  expect(logger.stop).toHaveBeenCalledTimes(1);
  expect(mockServer.stop).toHaveBeenCalledTimes(1);
});

test('fails and stops services if initial logger upgrade fails', async () => {
  const mockOnShutdown = jest.fn();
  const root = new Root(rawConfigService, env, mockOnShutdown);

  const loggingUpgradeError = new Error('logging config upgrade failed');
  logger.upgrade.mockImplementation(() => {
    throw loggingUpgradeError;
  });

  expect(mockOnShutdown).not.toHaveBeenCalled();
  expect(logger.stop).not.toHaveBeenCalled();
  expect(mockServer.preboot).not.toHaveBeenCalled();

  await expect(root.preboot()).rejects.toThrow('logging config upgrade failed');

  expect(mockOnShutdown).toHaveBeenCalledTimes(1);
  expect(mockOnShutdown).toHaveBeenCalledWith(loggingUpgradeError);
  expect(mockServer.preboot).not.toHaveBeenCalled();
  expect(logger.stop).toHaveBeenCalledTimes(1);

  expect(mockConsoleError.mock.calls).toMatchSnapshot();
});

test('stops services if consequent logger upgrade fails', async () => {
  const onShutdown = new BehaviorSubject<string | null>(null);
  const mockOnShutdown = jest.fn(() => {
    onShutdown.next('completed');
    onShutdown.complete();
  });

  const mockLoggingConfig$ = new BehaviorSubject({ someValue: 'foo' });
  configService.atPath.mockReturnValue(mockLoggingConfig$);

  const root = new Root(rawConfigService, env, mockOnShutdown);
  await root.preboot();
  await root.setup();

  expect(mockOnShutdown).not.toHaveBeenCalled();
  expect(logger.stop).not.toHaveBeenCalled();
  expect(mockServer.stop).not.toHaveBeenCalled();

  const loggingUpgradeError = new Error('logging config consequent upgrade failed');
  logger.upgrade.mockImplementation(() => {
    throw loggingUpgradeError;
  });
  mockLoggingConfig$.next({ someValue: 'bar' });

  // Wait for shutdown to be called.
  await onShutdown
    .pipe(
      filter((e) => e !== null),
      first()
    )
    .toPromise();

  expect(mockOnShutdown).toHaveBeenCalledTimes(1);
  expect(mockOnShutdown).toHaveBeenCalledWith(loggingUpgradeError);
  expect(logger.stop).toHaveBeenCalledTimes(1);
  expect(mockServer.stop).toHaveBeenCalledTimes(1);

  expect(mockConsoleError.mock.calls).toMatchSnapshot();
});

test('handles migrator-only node exception', async () => {
  const mockOnShutdown = jest.fn();
  const root = new Root(rawConfigService, env, mockOnShutdown);
  mockServer.start.mockImplementation(() => {
    throw new CriticalError('Test', 'MigratioOnlyNode', 0);
  });
  await root.preboot();
  await root.setup();
  await expect(() => root.start()).rejects.toBeInstanceOf(CriticalError);
  expect(mockServer.stop).toHaveBeenCalledTimes(1);
  expect(mockOnShutdown).toHaveBeenCalledTimes(1);
});
