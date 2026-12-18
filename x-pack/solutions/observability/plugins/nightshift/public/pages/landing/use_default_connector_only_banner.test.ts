/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import { GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY } from '@kbn/management-settings-ids';
import { useKibana } from '../../hooks/use_kibana';
import { useDefaultConnectorOnlyBanner } from './use_default_connector_only_banner';

jest.mock('../../hooks/use_kibana');

const mockUseKibana = useKibana as jest.Mock;

const mockSettings = ({
  defaultConnectorOnly,
  basePath = '/s/team-a',
}: {
  defaultConnectorOnly: boolean;
  basePath?: string;
}) => {
  const setting$ = new BehaviorSubject(defaultConnectorOnly);
  const get = jest.fn((key: string) =>
    key === GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY ? setting$.getValue() : undefined
  );
  const get$ = jest.fn(() => setting$);
  mockUseKibana.mockReturnValue({
    services: {
      http: { basePath: { get: () => basePath } },
      settings: { client: { get, get$ } },
    },
  });
  return { setting$, get$ };
};

describe('useDefaultConnectorOnlyBanner', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('is hidden while "Default connector only" is off', () => {
    mockSettings({ defaultConnectorOnly: false });

    const { result } = renderHook(() => useDefaultConnectorOnlyBanner());

    expect(result.current.isVisible).toBe(false);
  });

  it('is visible while "Default connector only" is on', () => {
    const { get$ } = mockSettings({ defaultConnectorOnly: true });

    const { result } = renderHook(() => useDefaultConnectorOnlyBanner());

    expect(result.current.isVisible).toBe(true);
    expect(get$).toHaveBeenCalledWith(GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY, false);
  });

  it('follows live changes to the setting', () => {
    const { setting$ } = mockSettings({ defaultConnectorOnly: false });

    const { result } = renderHook(() => useDefaultConnectorOnlyBanner());
    act(() => setting$.next(true));

    expect(result.current.isVisible).toBe(true);
  });

  it('stays hidden after it is dismissed in the same space', () => {
    mockSettings({ defaultConnectorOnly: true });

    const { result } = renderHook(() => useDefaultConnectorOnlyBanner());
    act(() => result.current.dismiss());

    expect(result.current.isVisible).toBe(false);
    expect(
      window.localStorage.getItem('nightshift.defaultConnectorOnlyBanner.dismissed:/s/team-a')
    ).toBe('true');
  });

  it('keeps the dismissal per space', () => {
    window.localStorage.setItem(
      'nightshift.defaultConnectorOnlyBanner.dismissed:/s/team-a',
      'true'
    );
    mockSettings({ defaultConnectorOnly: true, basePath: '/s/team-b' });

    const { result } = renderHook(() => useDefaultConnectorOnlyBanner());

    expect(result.current.isVisible).toBe(true);
  });
});
