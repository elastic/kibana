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
  overrideValue = ['override-*'],
  savedObjectGet = jest.fn().mockResolvedValue({ attributes: { [KEY]: SAVED } }),
}: {
  overridden?: boolean;
  overrideValue?: unknown;
  savedObjectGet?: jest.Mock;
} = {}) => {
  const coreStart = coreMock.createStart();
  const scopedClient = { get: savedObjectGet };
  const settingsClient = {
    get: jest.fn().mockResolvedValue(overrideValue),
    isOverridden: jest.fn().mockReturnValue(overridden),
    getRegistered: jest.fn().mockReturnValue({ [KEY]: { value: DEFAULT } }),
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

  it('returns the saved value as readable', async () => {
    const { coreStart, scopedClient } = setup();

    await expect(read(coreStart)).resolves.toEqual({ value: SAVED, readable: true });
    expect(coreStart.savedObjects.getScopedClient).toHaveBeenCalledWith(request);
    expect(coreStart.uiSettings.asScopedToClient).toHaveBeenCalledWith(scopedClient);
  });

  it('takes the value and the flag from one read of the saved settings', async () => {
    // `uiSettings.get` would answer the defaults after a transient failure while this read succeeds,
    // so it is not consulted: the value is the saved one the flag describes.
    const { coreStart, scopedClient, settingsClient } = setup();

    await read(coreStart);

    expect(scopedClient.get).toHaveBeenCalledTimes(1);
    expect(settingsClient.get).not.toHaveBeenCalled();
  });

  it('reads the settings object by the version without its qualifier, as core names it', async () => {
    const { coreStart, scopedClient } = setup();

    await read(coreStart, '9.7.0-SNAPSHOT');

    expect(scopedClient.get).toHaveBeenCalledWith('config', '9.7.0');
  });

  it('uses the registered default when the saved settings do not hold the key', async () => {
    const { coreStart } = setup({
      savedObjectGet: jest.fn().mockResolvedValue({ attributes: { other: 1 } }),
    });

    await expect(read(coreStart)).resolves.toEqual({ value: DEFAULT, readable: true });
  });

  it('uses the registered default for a reset setting, which is stored as null', async () => {
    const { coreStart } = setup({
      savedObjectGet: jest.fn().mockResolvedValue({ attributes: { [KEY]: null } }),
    });

    await expect(read(coreStart)).resolves.toEqual({ value: DEFAULT, readable: true });
  });

  it('treats a space with no saved settings as readable: the defaults are the answer', async () => {
    const { coreStart } = setup({
      savedObjectGet: jest
        .fn()
        .mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError('config', '9.7.0')),
    });

    await expect(read(coreStart)).resolves.toEqual({ value: DEFAULT, readable: true });
  });

  it('reports unreadable, with the default, when the settings object answers 403', async () => {
    const { coreStart } = setup({
      savedObjectGet: jest
        .fn()
        .mockRejectedValue(SavedObjectsErrorHelpers.decorateForbiddenError(new Error('no'))),
    });

    await expect(read(coreStart)).resolves.toEqual({ value: DEFAULT, readable: false });
  });

  it('reports unreadable when Elasticsearch is unavailable', async () => {
    const { coreStart } = setup({
      savedObjectGet: jest
        .fn()
        .mockRejectedValue(SavedObjectsErrorHelpers.decorateEsUnavailableError(new Error('down'))),
    });

    await expect(read(coreStart)).resolves.toMatchObject({ readable: false });
  });

  it('reports unreadable for any other read error', async () => {
    const { coreStart } = setup({ savedObjectGet: jest.fn().mockRejectedValue(new Error('boom')) });

    await expect(read(coreStart)).resolves.toMatchObject({ readable: false });
  });

  it('needs no saved read for a value set in kibana.yml', async () => {
    const { coreStart, scopedClient } = setup({ overridden: true });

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
