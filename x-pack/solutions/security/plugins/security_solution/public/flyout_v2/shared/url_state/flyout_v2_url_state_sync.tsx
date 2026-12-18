/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import { URL_PARAM_KEY } from '../../../common/hooks/constants';
import type { FlyoutSessionContextValue } from '../../session_context';
import { FlyoutSessionContextProvider } from '../../session_context';
import { documentFlyoutHistoryKey, timelineFlyoutHistoryKey } from '../constants/flyout_history';
import { FLYOUT_V2_TIMELINE_URL_PARAM, FLYOUT_V2_URL_PARAM } from './flyout_v2_url_param';
import { useLegacyFlyoutUrlInterop } from './use_expandable_flyout_url_interop';
import { useFlyoutV2RestoreFromUrl } from './use_flyout_v2_restore';

const PAGE_SESSION_CONTEXT: FlyoutSessionContextValue = {
  session: 'start',
  historyKey: documentFlyoutHistoryKey,
};

const TIMELINE_SESSION_CONTEXT: FlyoutSessionContextValue = {
  session: 'start',
  historyKey: timelineFlyoutHistoryKey,
};

interface FlyoutV2UrlParamSyncProps {
  legacyParamKey: string;
  v2ParamKey: string;
}

/**
 * Runs the legacy-URL interop and the restore hook for one URL param. The flyouts they open take
 * their history key from the ambient `FlyoutSessionContext`, and that key decides which URL param
 * the writer keeps in sync (`urlParamKeyForHistoryKey`), so this must render under the session
 * context that matches `v2ParamKey`.
 */
const FlyoutV2UrlParamSync = memo(({ legacyParamKey, v2ParamKey }: FlyoutV2UrlParamSyncProps) => {
  // Interop must run before the restore hook so the legacy param is consumed first.
  useLegacyFlyoutUrlInterop(legacyParamKey, v2ParamKey);
  useFlyoutV2RestoreFromUrl(v2ParamKey);
  return null;
});
FlyoutV2UrlParamSync.displayName = 'FlyoutV2UrlParamSync';

/**
 * Restores the page and Timeline flyouts from the URL (and migrates legacy expandable-flyout
 * links) when the app loads.
 *
 * Each pair runs under an explicit history key. Without one, `useFlyoutSessionContext` falls back
 * to Discover's doc viewer key while `useIsInSecurityApp` is still `false` (the first render, before
 * `currentAppId$` emits): flyouts opened from that render would join the wrong history group and
 * their chain would never be written to the URL.
 *
 * The page flyouts are restored under `documentFlyoutHistoryKey`, the app-wide default inside the
 * Security app. The Timeline flyouts are restored under Timeline's own history key, the same one
 * `TimelineModal` provides to flyouts opened from inside Timeline, so they join Timeline's history
 * group (above Timeline, closed by Timeline's Esc handling) and keep writing to `flyoutV2Timeline`
 * instead of the page's `flyoutV2`.
 *
 * Must render inside the Security Solution app shell (Redux store + router + Kibana services).
 */
export const FlyoutV2UrlStateSync = memo(() => (
  <>
    <FlyoutSessionContextProvider value={PAGE_SESSION_CONTEXT}>
      <FlyoutV2UrlParamSync
        legacyParamKey={URL_PARAM_KEY.flyout}
        v2ParamKey={FLYOUT_V2_URL_PARAM}
      />
    </FlyoutSessionContextProvider>
    <FlyoutSessionContextProvider value={TIMELINE_SESSION_CONTEXT}>
      <FlyoutV2UrlParamSync
        legacyParamKey={URL_PARAM_KEY.timelineFlyout}
        v2ParamKey={FLYOUT_V2_TIMELINE_URL_PARAM}
      />
    </FlyoutSessionContextProvider>
  </>
));
FlyoutV2UrlStateSync.displayName = 'FlyoutV2UrlStateSync';
