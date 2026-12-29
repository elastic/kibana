/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { ALERTZERO_ENABLED_SETTING_ID } from '@kbn/alertzero-common';
import { makeIsAlertZeroConfirmedOff } from './is_alertzero_confirmed_off';

const setup = ({
  clientValue,
  saved = {},
  isOverridden = false,
}: {
  clientValue: boolean;
  saved?: Record<string, unknown> | Error;
  isOverridden?: boolean;
}) => {
  const calls: string[] = [];
  const savedObjectsClient = {
    get: jest.fn(async () => {
      calls.push('saved object');
      if (saved instanceof Error) throw saved;
      return { attributes: saved };
    }),
  };
  const asScopedToNamespace = jest.fn().mockReturnValue(savedObjectsClient);
  const isOff = makeIsAlertZeroConfirmedOff(
    {
      savedObjects: { getUnsafeInternalClient: () => ({ asScopedToNamespace }) },
      uiSettings: {
        asScopedToClient: () => ({
          get: async () => {
            calls.push('settings client');
            return clientValue;
          },
          isOverridden: () => isOverridden,
        }),
      },
    } as never,
    '9.7.0-SNAPSHOT'
  );
  return { isOff, asScopedToNamespace, savedObjectsClient, calls };
};

describe('makeIsAlertZeroConfirmedOff', () => {
  it.each([
    ['saved as off', { [ALERTZERO_ENABLED_SETTING_ID]: false }],
    ['reset', { [ALERTZERO_ENABLED_SETTING_ID]: null }],
    ['never set', {}],
  ])('is off when the setting is %s', async (_, saved) => {
    const { isOff, asScopedToNamespace, savedObjectsClient } = setup({ clientValue: false, saved });

    await expect(isOff('space-a')).resolves.toBe(true);
    expect(asScopedToNamespace).toHaveBeenCalledWith('space-a');
    expect(savedObjectsClient.get).toHaveBeenCalledWith('config', '9.7.0');
  });

  it('is not off when the settings client says on', async () => {
    const { isOff } = setup({ clientValue: true });

    await expect(isOff('space-a')).resolves.toBe(false);
  });

  it('is not off when the saved value says on, which means the client answer was stale', async () => {
    const { isOff } = setup({
      clientValue: false,
      saved: { [ALERTZERO_ENABLED_SETTING_ID]: true },
    });

    await expect(isOff('space-a')).resolves.toBe(false);
  });

  it.each([
    ['forbidden', SavedObjectsErrorHelpers.decorateForbiddenError(new Error('forbidden'))],
    ['missing', SavedObjectsErrorHelpers.createGenericNotFoundError('config', '9.7.0')],
    ['unavailable', new Error('no living connections')],
  ])('throws when the saved settings are %s', async (_, error) => {
    const { isOff } = setup({ clientValue: false, saved: error });

    await expect(isOff('space-a')).rejects.toBe(error);
  });

  it('trusts an off value set in kibana.yml without reading the saved settings', async () => {
    const { isOff, savedObjectsClient } = setup({ clientValue: false, isOverridden: true });

    await expect(isOff('space-a')).resolves.toBe(true);
    expect(savedObjectsClient.get).not.toHaveBeenCalled();
  });

  it('reads through the settings client first, which creates the settings after an upgrade', async () => {
    const { isOff, calls } = setup({ clientValue: false });

    await isOff('space-a');

    expect(calls).toEqual(['settings client', 'saved object']);
  });
});
