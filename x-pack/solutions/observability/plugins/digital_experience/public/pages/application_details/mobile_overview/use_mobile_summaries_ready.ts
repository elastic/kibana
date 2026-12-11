/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef, useState } from 'react';
import type { SessionsStatus } from '../../../../common/sessions';
import { useSessionsStatus } from '../../../application/sessions_status_provider';

/**
 * The mobile summaries status, watched and set up by itself, a key that changes each time the
 * summaries become ready after not being, so the page can read them again, and a way to check the
 * status again with the page's refresh.
 */
export const useMobileSummariesReady = (): {
  status: SessionsStatus | undefined;
  readyKey: number;
  refresh: () => void;
} => {
  const { status, refresh } = useSessionsStatus();
  const mobile = status?.mobile;
  const isReady = mobile ? mobile.installed && !mobile.rebuilding : undefined;
  const wasReady = useRef(isReady);
  const [readyKey, setReadyKey] = useState(0);

  useEffect(() => {
    if (wasReady.current === false && isReady) {
      setReadyKey((key) => key + 1);
    }
    wasReady.current = isReady;
  }, [isReady]);

  return { status: mobile, readyKey, refresh };
};
