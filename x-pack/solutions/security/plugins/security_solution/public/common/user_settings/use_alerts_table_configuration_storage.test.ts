/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useAlertsTableConfigurationStorage } from './use_alerts_table_configuration_storage';
import { useUserSetting } from './use_user_setting';
import { useKibana } from '../lib/kibana';

jest.mock('../lib/kibana');
jest.mock('./use_user_setting');

const TABLE_ID = 'detection-engine-alert-table-alerts-page-gridView';
const OTHER_ID = 'attack-discovery-table-123';

describe('useAlertsTableConfigurationStorage', () => {
  const setConfigurations = jest.fn();
  let configurations: Record<string, string>;

  const render = (available = true) => {
    jest.mocked(useKibana).mockReturnValue({
      services: { userStorage: { isAvailable: () => available } },
    } as unknown as ReturnType<typeof useKibana>);
    jest.mocked(useUserSetting).mockReturnValue([configurations, setConfigurations] as never);
    return renderHook(() => useAlertsTableConfigurationStorage()).result.current;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    configurations = {};
  });

  it('returns undefined without a user profile, so the table uses localStorage', () => {
    expect(render(false)).toBeUndefined();
  });

  it('reads the saved configuration', () => {
    configurations = { [TABLE_ID]: '{"columns":[]}' };
    expect(render()?.get(TABLE_ID)).toBe('{"columns":[]}');
  });

  it('reads through to the legacy localStorage entry', () => {
    window.localStorage.setItem(TABLE_ID, '{"legacy":true}');
    expect(render()?.get(TABLE_ID)).toBe('{"legacy":true}');
  });

  it('treats a tombstone as a reset and does not resurrect the legacy entry', () => {
    window.localStorage.setItem(TABLE_ID, '{"legacy":true}');
    configurations = { [TABLE_ID]: '' };
    expect(render()?.get(TABLE_ID)).toBeNull();
  });

  it('saves a configuration by merging it into the latest map', () => {
    render()?.set(TABLE_ID, '{"columns":["a"]}');

    const updater = setConfigurations.mock.calls[0][0];
    expect(updater({ other: 'x' })).toEqual({ other: 'x', [TABLE_ID]: '{"columns":["a"]}' });
  });

  it('removes a configuration by writing a tombstone', () => {
    render()?.remove(TABLE_ID);

    const updater = setConfigurations.mock.calls[0][0];
    expect(updater({ [TABLE_ID]: 'x', other: 'y' })).toEqual({ [TABLE_ID]: '', other: 'y' });
  });

  it('keeps the legacy entry when saving, so an unsaved change does not lose it', () => {
    window.localStorage.setItem(TABLE_ID, '{"legacy":true}');
    render()?.set(TABLE_ID, '{"new":true}');

    expect(window.localStorage.getItem(TABLE_ID)).toBe('{"legacy":true}');
  });

  it('keeps ids outside the page tables in localStorage', () => {
    const storage = render();

    storage?.set(OTHER_ID, '{"a":1}');

    expect(setConfigurations).not.toHaveBeenCalled();
    expect(storage?.get(OTHER_ID)).toBe('{"a":1}');
    storage?.remove(OTHER_ID);
    expect(window.localStorage.getItem(OTHER_ID)).toBeNull();
  });

  it('returns the same object across renders', () => {
    jest.mocked(useKibana).mockReturnValue({
      services: { userStorage: { isAvailable: () => true } },
    } as unknown as ReturnType<typeof useKibana>);
    jest.mocked(useUserSetting).mockReturnValue([{}, setConfigurations] as never);

    const { result, rerender } = renderHook(() => useAlertsTableConfigurationStorage());
    const first = result.current;
    rerender();

    expect(result.current).toBe(first);
  });
});
