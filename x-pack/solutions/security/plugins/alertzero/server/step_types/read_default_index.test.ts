/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import { SECURITY_SOLUTION_DEFAULT_INDEX_ID as KEY } from '@kbn/management-settings-ids';
import { makeReadDefaultIndex } from './read_default_index';

const SAVED = ['logs-*', 'remote_a:logs-*'];
const DEFAULT = ['logs-*', 'filebeat-*'];

const setup = ({
  overridden = false,
  clientValue = SAVED as unknown,
  savedObjectGet = jest.fn().mockResolvedValue({ attributes: { [KEY]: SAVED } }),
  validate = jest.fn().mockResolvedValue({ valid: true }),
}: {
  overridden?: boolean;
  clientValue?: unknown;
  savedObjectGet?: jest.Mock;
  validate?: jest.Mock;
} = {}) => {
  const coreStart = coreMock.createStart();
  const scopedClient = { get: savedObjectGet };
  const settingsClient = {
    get: jest.fn().mockResolvedValue(clientValue),
    isOverridden: jest.fn().mockReturnValue(overridden),
    getRegistered: jest.fn().mockReturnValue({ [KEY]: { value: DEFAULT } }),
    validate,
  };
  coreStart.savedObjects.getScopedClient.mockReturnValue(
    scopedClient as unknown as ReturnType<CoreStart['savedObjects']['getScopedClient']>
  );
  coreStart.uiSettings.asScopedToClient.mockReturnValue(
    settingsClient as unknown as ReturnType<CoreStart['uiSettings']['asScopedToClient']>
  );
  return { coreStart, scopedClient, settingsClient };
};

describe('makeReadDefaultIndex', () => {
  const request = httpServerMock.createKibanaRequest();
  const read = (coreStart: CoreStart, version = '9.7.0') =>
    makeReadDefaultIndex(() => coreStart, version)(request);

  it("returns the client's value as readable when the saved value is the one it reported", async () => {
    const { coreStart, scopedClient } = setup();

    await expect(read(coreStart)).resolves.toEqual({ value: SAVED, readable: true });
    expect(coreStart.savedObjects.getScopedClient).toHaveBeenCalledWith(request);
    expect(coreStart.uiSettings.asScopedToClient).toHaveBeenCalledWith(scopedClient);
  });

  it('reads through the settings client first, which creates or upgrades a missing object', async () => {
    // After a Kibana upgrade the space has no settings object for the new version until core's client
    // reads it, copying the previous version's. Reading the saved object first would find nothing.
    const { coreStart, scopedClient, settingsClient } = setup();

    await read(coreStart);

    expect(settingsClient.get.mock.invocationCallOrder[0]).toBeLessThan(
      scopedClient.get.mock.invocationCallOrder[0]
    );
  });

  it('reads the settings object by the version without its qualifier, as core names it', async () => {
    const { coreStart, scopedClient } = setup();

    await read(coreStart, '9.7.0-SNAPSHOT');

    expect(scopedClient.get).toHaveBeenCalledWith('config', '9.7.0');
  });

  it("drops the value, and is unreadable, when the client ignored a saved list core's schema rejects", async () => {
    // With validation on, a 51-entry list is ignored by core, which answers the default.
    const tooLong = Array.from({ length: 51 }, (_, i) => `logs-${i}-*`);
    const validate = jest.fn().mockResolvedValue({ valid: false, errorMessage: 'too many' });
    const { coreStart } = setup({
      clientValue: DEFAULT,
      validate,
      savedObjectGet: jest.fn().mockResolvedValue({ attributes: { [KEY]: tooLong } }),
    });

    await expect(read(coreStart)).resolves.toEqual({ value: undefined, readable: false });
    expect(validate).toHaveBeenCalledWith(KEY, tooLong);
  });

  it('uses the fresh saved value when core accepts it and the cached one is stale', async () => {
    // Another Kibana node saved a new exclusion; this node's shared cache still holds the old list.
    const stale = ['logs-*', 'remote_a:logs-*'];
    const fresh = ['logs-*', 'remote_a:logs-*', '-remote_private:*'];
    const validate = jest.fn().mockResolvedValue({ valid: true });
    const { coreStart } = setup({
      clientValue: stale,
      validate,
      savedObjectGet: jest.fn().mockResolvedValue({ attributes: { [KEY]: fresh } }),
    });

    await expect(read(coreStart)).resolves.toEqual({ value: fresh, readable: true });
    expect(validate).toHaveBeenCalledWith(KEY, fresh);
  });

  it('accepts a long fresh list when validations are off, as core does', async () => {
    // The 50-entry limit only exists with the validations flag, so the schema check decides, not a number.
    const long = Array.from({ length: 80 }, (_, i) => `logs-${i}-*`);
    const { coreStart } = setup({
      clientValue: DEFAULT,
      validate: jest.fn().mockResolvedValue({ valid: true }),
      savedObjectGet: jest.fn().mockResolvedValue({ attributes: { [KEY]: long } }),
    });

    await expect(read(coreStart)).resolves.toEqual({ value: long, readable: true });
  });

  it('drops the value when the schema check throws', async () => {
    const { coreStart } = setup({
      clientValue: DEFAULT,
      validate: jest.fn().mockRejectedValue(new Error('setting not registered')),
      savedObjectGet: jest.fn().mockResolvedValue({ attributes: { [KEY]: ['logs-*', 'x:y-*'] } }),
    });

    await expect(read(coreStart)).resolves.toEqual({ value: undefined, readable: false });
  });

  it.each([
    ['a string instead of a list', 'logs-*,remote_a:logs-*'],
    ['a list with a non-string entry', ['logs-*', 42]],
  ])('drops the value when core rejects %s', async (_, bad) => {
    const { coreStart } = setup({
      clientValue: DEFAULT,
      validate: jest.fn().mockResolvedValue({ valid: false, errorMessage: 'bad' }),
      savedObjectGet: jest.fn().mockResolvedValue({ attributes: { [KEY]: bad } }),
    });

    await expect(read(coreStart)).resolves.toEqual({ value: undefined, readable: false });
  });

  it('uses the registered default when the setting was reset and the cache still holds a list', async () => {
    const validate = jest.fn().mockResolvedValue({ valid: true });
    const { coreStart } = setup({
      clientValue: SAVED,
      validate,
      savedObjectGet: jest.fn().mockResolvedValue({ attributes: { [KEY]: null } }),
    });

    await expect(read(coreStart)).resolves.toEqual({ value: DEFAULT, readable: true });
    expect(validate).not.toHaveBeenCalled();
  });

  it('uses the registered default when the key was removed and the cache still holds a list', async () => {
    const { coreStart } = setup({
      clientValue: SAVED,
      savedObjectGet: jest.fn().mockResolvedValue({ attributes: { other: 1 } }),
    });

    await expect(read(coreStart)).resolves.toEqual({ value: DEFAULT, readable: true });
  });

  it('keeps the remote patterns core read from the previous version while the new object is still missing', async () => {
    // After an upgrade a read-only identity gets the previous version's settings from core's client
    // but cannot create the new object, so the follow-up read still finds nothing.
    const { coreStart } = setup({
      clientValue: SAVED,
      savedObjectGet: jest
        .fn()
        .mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError('config', '9.7.0')),
    });

    await expect(read(coreStart)).resolves.toEqual({ value: SAVED, readable: true });
  });

  it('is readable when the saved settings do not hold the key', async () => {
    const { coreStart } = setup({
      clientValue: DEFAULT,
      savedObjectGet: jest.fn().mockResolvedValue({ attributes: { other: 1 } }),
    });

    await expect(read(coreStart)).resolves.toEqual({ value: DEFAULT, readable: true });
  });

  it('is readable for a reset setting, which is stored as null', async () => {
    const { coreStart } = setup({
      clientValue: DEFAULT,
      savedObjectGet: jest.fn().mockResolvedValue({ attributes: { [KEY]: null } }),
    });

    await expect(read(coreStart)).resolves.toEqual({ value: DEFAULT, readable: true });
  });

  it('is readable when there is no saved settings object, the defaults being the answer', async () => {
    const { coreStart } = setup({
      clientValue: DEFAULT,
      savedObjectGet: jest
        .fn()
        .mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError('config', '9.7.0')),
    });

    await expect(read(coreStart)).resolves.toEqual({ value: DEFAULT, readable: true });
  });

  it('is unreadable when the settings object answers 403', async () => {
    const { coreStart } = setup({
      clientValue: DEFAULT,
      savedObjectGet: jest
        .fn()
        .mockRejectedValue(SavedObjectsErrorHelpers.decorateForbiddenError(new Error('no'))),
    });

    await expect(read(coreStart)).resolves.toEqual({ value: DEFAULT, readable: false });
  });

  it('is unreadable when Elasticsearch is unavailable', async () => {
    const { coreStart } = setup({
      clientValue: DEFAULT,
      savedObjectGet: jest
        .fn()
        .mockRejectedValue(SavedObjectsErrorHelpers.decorateEsUnavailableError(new Error('down'))),
    });

    await expect(read(coreStart)).resolves.toMatchObject({ readable: false });
  });

  it('is unreadable for any other read error', async () => {
    const { coreStart } = setup({ savedObjectGet: jest.fn().mockRejectedValue(new Error('boom')) });

    await expect(read(coreStart)).resolves.toMatchObject({ readable: false });
  });

  it('needs no saved read for a value set in kibana.yml', async () => {
    const { coreStart, scopedClient } = setup({ overridden: true, clientValue: ['override-*'] });

    await expect(read(coreStart)).resolves.toEqual({ value: ['override-*'], readable: true });
    expect(scopedClient.get).not.toHaveBeenCalled();
  });

  it('throws before the plugin has started', async () => {
    const getCoreStart = () => {
      throw new Error('not started');
    };

    await expect(makeReadDefaultIndex(getCoreStart, '9.7.0')(request)).rejects.toThrow(
      'not started'
    );
  });
});
