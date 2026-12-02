/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { DISCOVER_APP_ID } from '@kbn/deeplinks-analytics';
import { createInternalStateAsyncThunk } from '../utils';
import { forgetDiscoverSession } from '../../../../../services/discover_recently_accessed_service';

/**
 * Permanently deletes the currently open Discover session, then starts a new session like the
 * "New session" action does. Unsaved sessions have nothing to delete and are left untouched.
 */
export const deleteDiscoverSession = createInternalStateAsyncThunk(
  'internalState/deleteDiscoverSession',
  async (_, { getState, extra: { services } }) => {
    const { persistedDiscoverSession } = getState();

    if (!persistedDiscoverSession) {
      return;
    }

    const { id } = persistedDiscoverSession;

    await services.discoverSessionService.delete(id);

    forgetDiscoverSession(services.core.http, services.chrome, id);
    // The deleted session must not be restored from the nav link or the tracked URL
    services.urlTracker.setTrackedUrl('/');

    await services.application.navigateToApp(DISCOVER_APP_ID);
  }
);
