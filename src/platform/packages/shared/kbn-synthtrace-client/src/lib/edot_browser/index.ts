/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { pickWeighted } from '../edot_shared/random';
import {
  BOT_PROFILES,
  BROWSER_PROFILES,
  pickBrowserProfile,
  withoutBrowserDetails,
} from './browser_profiles';
import { EdotBrowserApp, type EdotBrowserAppOptions } from './edot_browser_app';
import { idleTab, readPropertyErrors, session, sessionWithDocuments } from './edot_browser_session';
import {
  assertGeoAudience,
  diurnalShare,
  geoBrowserWeights,
  GEO_PROFILES,
  pickGeoProfile,
  audienceSpeedMeans,
  regionalSlowdownsBetween,
  REGIONAL_SLOWDOWN,
  withBrowserLanguage,
  withGeoPerformance,
} from './geo_profiles';
import { HEALTH_PROFILES } from './health_profiles';
import { replaySession, REPLAY_SIZES } from './replay/edot_browser_replay';

export type { BotProfile, BotProfileId, BrowserProfileId } from './browser_profiles';
export type { EdotBrowserGeo, GeoAudience, GeoProfile } from './geo_profiles';
export type { HealthProfileName } from './health_profiles';
export type {
  EdotBrowserClientOptions,
  EdotBrowserCustomAttributes,
  EdotBrowserUser,
} from './edot_browser_client';
export type { EdotBackendSpanDocument } from './edot_backend_span';
export type { EdotBrowserSpanDocument } from './edot_browser_span';
export type {
  EdotBrowserClickTarget,
  EdotBrowserDocument,
  EdotBrowserEvent,
  EdotBrowserExceptionTemplate,
  EdotBrowserLcpElement,
  EdotBrowserNetworkSlowdown,
  EdotBrowserOutage,
  EdotBrowserPage,
  EdotBrowserRatedException,
  EdotBrowserRequest,
  EdotBrowserResource,
  EdotBrowserSite,
  EdotBrowserSessionDocument,
  EdotBrowserStackFrame,
} from './edot_browser_session';
export type {
  EdotBrowserReplayOptions,
  EdotBrowserReplayVisit,
  ReplaySize,
} from './replay/edot_browser_replay';

export const edotBrowser = {
  app: (options: EdotBrowserAppOptions): EdotBrowserApp => new EdotBrowserApp(options),
  session,
  sessionWithDocuments,
  replaySession,
  replaySizes: REPLAY_SIZES,
  idleTab,
  readPropertyErrors,
  pickWeighted,
  browserProfiles: BROWSER_PROFILES,
  botProfiles: BOT_PROFILES,
  pickBrowserProfile,
  withoutBrowserDetails,
  geoProfiles: GEO_PROFILES,
  assertGeoAudience,
  diurnalShare,
  geoBrowserWeights,
  pickGeoProfile,
  audienceSpeedMeans,
  regionalSlowdownsBetween,
  regionalSlowdown: REGIONAL_SLOWDOWN,
  withBrowserLanguage,
  withGeoPerformance,
  healthProfiles: HEALTH_PROFILES,
};
