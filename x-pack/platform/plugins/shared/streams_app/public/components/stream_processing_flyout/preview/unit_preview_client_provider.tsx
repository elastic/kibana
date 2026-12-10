/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsRepositoryClient } from '@kbn/streams-plugin/public/api';
import React, { createContext, useContext, useMemo } from 'react';
import { useKibana } from '../../../hooks/use_kibana';
import { useUnitId } from '../../../hooks/use_unit_id';
import type { SampleFailure } from '../../../services/unit_preview_client/sample_failure';
import type { UnitPreviewClient } from '../../../services/unit_preview_client/types';
import { createUnitPreviewClient } from '../../../services/unit_preview_client/unit_preview_client';
import type { UnitPreviewSession } from './state_management/unit_sample_machine';

interface UnitPreview {
  client: UnitPreviewClient;
  session: UnitPreviewSession;
}

const createSession = (): UnitPreviewSession => {
  let stopped: SampleFailure | undefined;
  return {
    getStopped: () => stopped,
    stop: (failure) => {
      stopped = failure;
    },
  };
};

// One session per unit of a repository client, which lives as long as the page. So a flyout that
// opens after a 501 or 503 does not ask again, and Kibana does not log one error per flyout. A
// reload of the page starts over.
const sessions = new WeakMap<StreamsRepositoryClient, Map<string, UnitPreviewSession>>();

const getSession = (
  streamsRepositoryClient: StreamsRepositoryClient,
  unitId: string
): UnitPreviewSession => {
  const ofClient = sessions.get(streamsRepositoryClient) ?? new Map<string, UnitPreviewSession>();
  sessions.set(streamsRepositoryClient, ofClient);
  const session = ofClient.get(unitId) ?? createSession();
  ofClient.set(unitId, session);
  return session;
};

const UnitPreviewContext = createContext<UnitPreview | undefined>(undefined);

/**
 * Gives the preview pane another client than the one of the page: the fixture client, in a story
 * or a test. Each provider starts a session of its own.
 */
export function UnitPreviewClientProvider({
  client,
  children,
}: React.PropsWithChildren<{ client: UnitPreviewClient }>) {
  const value = useMemo(() => ({ client, session: createSession() }), [client]);
  return <UnitPreviewContext.Provider value={value}>{children}</UnitPreviewContext.Provider>;
}

/** The client of a provider when there is one, and of the page otherwise. */
function PageUnitPreview({ children }: { children: (preview: UnitPreview) => React.ReactNode }) {
  const {
    dependencies: {
      start: {
        streams: { streamsRepositoryClient },
      },
    },
  } = useKibana();
  const unitId = useUnitId();
  const preview = useMemo(
    () => ({
      client: createUnitPreviewClient({ streamsRepositoryClient, unitId }),
      session: getSession(streamsRepositoryClient, unitId),
    }),
    [streamsRepositoryClient, unitId]
  );
  return <>{children(preview)}</>;
}

/**
 * Renders with the preview client and its session. The client of the page is only built when no
 * provider gives one, so a story or a test needs neither the route of the unit nor Kibana.
 */
export function WithUnitPreview({
  children,
}: {
  children: (preview: UnitPreview) => React.ReactNode;
}) {
  const provided = useContext(UnitPreviewContext);
  return provided ? <>{children(provided)}</> : <PageUnitPreview>{children}</PageUnitPreview>;
}
