/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createInternalStateAsyncThunk } from '../utils';
import { resetDiscoverSession } from './reset_discover_session';

/**
 * Loads the stored version of the open Discover session, which a restore from the change history
 * has just replaced on the server, and resets every tab to it. The session is handled like one
 * that was just saved, so the previous query, columns and filters don't come back as unsaved
 * changes from the URL or the local tab state. Every tab is invalidated, as the restored version
 * can differ in tabs that aren't selected and hold results cached from the newer version.
 */
export const restoreDiscoverSession = createInternalStateAsyncThunk(
  'internalState/restoreDiscoverSession',
  async (_, { dispatch, getState, extra: { services } }) => {
    const { persistedDiscoverSession } = getState();

    if (!persistedDiscoverSession) {
      return;
    }

    const { session } = await services.discoverSessionService.get(persistedDiscoverSession.id);

    await dispatch(
      resetDiscoverSession({ updatedDiscoverSession: session, invalidateAllTabs: true })
    ).unwrap();
  }
);
