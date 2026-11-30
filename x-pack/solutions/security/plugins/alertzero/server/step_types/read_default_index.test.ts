/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import { SECURITY_SOLUTION_DEFAULT_INDEX_ID } from '@kbn/management-settings-ids';
import { makeReadDefaultIndex } from './read_default_index';

const SETTING = ['logs-*', 'remote_a:logs-*'];

const setup = ({
  overridden = false,
  savedObjectGet = jest.fn().mockResolvedValue({}),
}: {
  overridden?: boolean;
  savedObjectGet?: jest.Mock;
} = {}) => {
  const coreStart = coreMock.createStart();
  const scopedClient = { get: savedObjectGet };
  const settingsClient = {
    get: jest.fn().mockResolvedValue(SETTING),
    isOverridden: jest.fn().mockReturnValue(overridden),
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

  it('returns the setting as readable when the saved settings could be read', async () => {
    const { coreStart, scopedClient, settingsClient } = setup();

    await expect(makeReadDefaultIndex(() => coreStart, '9.7.0')(request)).resolves.toEqual({
      value: SETTING,
      readable: true,
    });
    expect(coreStart.savedObjects.getScopedClient).toHaveBeenCalledWith(request);
    expect(coreStart.uiSettings.asScopedToClient).toHaveBeenCalledWith(scopedClient);
    expect(settingsClient.get).toHaveBeenCalledWith(SECURITY_SOLUTION_DEFAULT_INDEX_ID);
  });

  it('reads the settings object by the version without its qualifier, as core names it', async () => {
    const { coreStart, scopedClient } = setup();

    await makeReadDefaultIndex(() => coreStart, '9.7.0-SNAPSHOT')(request);

    expect(scopedClient.get).toHaveBeenCalledWith('config', '9.7.0');
  });

  it('treats a space with no saved settings as readable: the defaults are the answer', async () => {
    const { coreStart } = setup({
      savedObjectGet: jest
        .fn()
        .mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError('config', '9.7.0')),
    });

    await expect(makeReadDefaultIndex(() => coreStart, '9.7.0')(request)).resolves.toEqual({
      value: SETTING,
      readable: true,
    });
  });

  it('reports unreadable when the settings object answers 403', async () => {
    const { coreStart } = setup({
      savedObjectGet: jest
        .fn()
        .mockRejectedValue(SavedObjectsErrorHelpers.decorateForbiddenError(new Error('no'))),
    });

    await expect(makeReadDefaultIndex(() => coreStart, '9.7.0')(request)).resolves.toEqual({
      value: SETTING,
      readable: false,
    });
  });

  it('reports unreadable when Elasticsearch is unavailable', async () => {
    const { coreStart } = setup({
      savedObjectGet: jest
        .fn()
        .mockRejectedValue(SavedObjectsErrorHelpers.decorateEsUnavailableError(new Error('down'))),
    });

    await expect(makeReadDefaultIndex(() => coreStart, '9.7.0')(request)).resolves.toMatchObject({
      readable: false,
    });
  });

  it('reports unreadable for any other read error', async () => {
    const { coreStart } = setup({ savedObjectGet: jest.fn().mockRejectedValue(new Error('boom')) });

    await expect(makeReadDefaultIndex(() => coreStart, '9.7.0')(request)).resolves.toMatchObject({
      readable: false,
    });
  });

  it('needs no saved read for a value set in kibana.yml', async () => {
    const { coreStart, scopedClient } = setup({ overridden: true });

    await expect(makeReadDefaultIndex(() => coreStart, '9.7.0')(request)).resolves.toEqual({
      value: SETTING,
      readable: true,
    });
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
