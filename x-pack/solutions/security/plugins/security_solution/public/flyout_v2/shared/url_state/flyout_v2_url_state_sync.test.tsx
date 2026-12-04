/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { FlyoutV2UrlStateSync } from './flyout_v2_url_state_sync';
import { useLegacyFlyoutUrlInterop } from './use_expandable_flyout_url_interop';
import { useFlyoutV2RestoreFromUrl } from './use_flyout_v2_restore';
import {
  FLYOUT_V2_TIMELINE_URL_PARAM,
  FLYOUT_V2_URL_PARAM,
  urlParamKeyForHistoryKey,
} from './flyout_v2_url_param';
import { useFlyoutSessionContext } from '../../session_context';
import { documentFlyoutHistoryKey, timelineFlyoutHistoryKey } from '../constants/flyout_history';
import { URL_PARAM_KEY } from '../../../common/hooks/constants';
import { useIsInSecurityApp } from '../../../common/hooks/is_in_security_app';

jest.mock('./use_expandable_flyout_url_interop');
jest.mock('./use_flyout_v2_restore');
jest.mock('../../../common/hooks/is_in_security_app');

interface Call {
  hook: 'interop' | 'restore';
  v2ParamKey: string;
  legacyParamKey?: string;
  historyKey: symbol;
}

/**
 * The mocked hooks record the history key that `useFlyoutApi()` would resolve where they run:
 * that key decides which group the flyouts join and which URL param the writer updates.
 */
const recordCalls = (): Call[] => {
  const calls: Call[] = [];
  (useLegacyFlyoutUrlInterop as jest.Mock).mockImplementation(
    (legacyParamKey: string, v2ParamKey: string) => {
      const { historyKey } = useFlyoutSessionContext();
      calls.push({ hook: 'interop', legacyParamKey, v2ParamKey, historyKey });
    }
  );
  (useFlyoutV2RestoreFromUrl as jest.Mock).mockImplementation((v2ParamKey: string) => {
    const { historyKey } = useFlyoutSessionContext();
    calls.push({ hook: 'restore', v2ParamKey, historyKey });
  });
  return calls;
};

describe('FlyoutV2UrlStateSync', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useIsInSecurityApp as jest.Mock).mockReturnValue(true);
  });

  it('runs the interop and restore hooks for the page and Timeline params, interop first', () => {
    const calls = recordCalls();

    render(<FlyoutV2UrlStateSync />);

    expect(
      calls.map(({ hook, legacyParamKey, v2ParamKey }) => [hook, legacyParamKey, v2ParamKey])
    ).toEqual([
      ['interop', URL_PARAM_KEY.flyout, FLYOUT_V2_URL_PARAM],
      ['restore', undefined, FLYOUT_V2_URL_PARAM],
      ['interop', URL_PARAM_KEY.timelineFlyout, FLYOUT_V2_TIMELINE_URL_PARAM],
      ['restore', undefined, FLYOUT_V2_TIMELINE_URL_PARAM],
    ]);
  });

  it('restores Timeline flyouts under the Timeline history key', () => {
    const calls = recordCalls();

    render(<FlyoutV2UrlStateSync />);

    const timelineCalls = calls.filter((c) => c.v2ParamKey === FLYOUT_V2_TIMELINE_URL_PARAM);
    expect(timelineCalls).toHaveLength(2);
    timelineCalls.forEach(({ historyKey }) => expect(historyKey).toBe(timelineFlyoutHistoryKey));
  });

  it('restores Timeline flyouts under the Timeline history key before the app id is known', () => {
    // On the first render `useIsInSecurityApp` is still false; the Timeline key must not depend on it.
    (useIsInSecurityApp as jest.Mock).mockReturnValue(false);
    const calls = recordCalls();

    render(<FlyoutV2UrlStateSync />);

    calls
      .filter((c) => c.v2ParamKey === FLYOUT_V2_TIMELINE_URL_PARAM)
      .forEach(({ historyKey }) => expect(historyKey).toBe(timelineFlyoutHistoryKey));
  });

  it('restores page flyouts under the document history key', () => {
    const calls = recordCalls();

    render(<FlyoutV2UrlStateSync />);

    const pageCalls = calls.filter((c) => c.v2ParamKey === FLYOUT_V2_URL_PARAM);
    expect(pageCalls).toHaveLength(2);
    pageCalls.forEach(({ historyKey }) => expect(historyKey).toBe(documentFlyoutHistoryKey));
  });

  it('restores page flyouts under the document history key before the app id is known', () => {
    // Without an explicit key, the first render (app id not known yet) resolves Discover's doc
    // viewer key, whose writer never writes the chain to the URL.
    (useIsInSecurityApp as jest.Mock).mockReturnValue(false);
    const calls = recordCalls();

    render(<FlyoutV2UrlStateSync />);

    const pageCalls = calls.filter((c) => c.v2ParamKey === FLYOUT_V2_URL_PARAM);
    expect(pageCalls).toHaveLength(2);
    pageCalls.forEach(({ historyKey }) => expect(historyKey).toBe(documentFlyoutHistoryKey));
  });

  it('opens every flyout under a history key that writes back to the param it was restored from', () => {
    const calls = recordCalls();

    render(<FlyoutV2UrlStateSync />);

    calls.forEach(({ v2ParamKey, historyKey }) =>
      expect(urlParamKeyForHistoryKey(historyKey)).toBe(v2ParamKey)
    );
  });
});
