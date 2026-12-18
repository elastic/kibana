/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ModelAvailability, ModelSession } from './on_device_model';
import { createModelSession, createSerialQueue, getModelAvailability } from './on_device_model';

export interface OnDeviceModel {
  readonly availability: ModelAvailability | 'checking';
  /** The model could not start, although the browser says it can: the graph runs on rules. */
  readonly startFailed: boolean;
  /** Download progress from 0 to 1, while the model downloads. */
  readonly progress: number | undefined;
  readonly session: ModelSession | undefined;
  /** Runs a model call after the ones already queued. */
  readonly enqueue: <T>(task: () => Promise<T>) => Promise<T>;
  /** Starts the model, downloading it if needed. Call it from a click. */
  readonly enable: () => void;
}

export const useOnDeviceModel = (active: boolean): OnDeviceModel => {
  const [availability, setAvailability] = useState<OnDeviceModel['availability']>('checking');
  const [progress, setProgress] = useState<number | undefined>(undefined);
  const [session, setSession] = useState<ModelSession | undefined>(undefined);
  const [startFailed, setStartFailed] = useState(false);
  const [enqueue] = useState(createSerialQueue);
  const sessionRef = useRef<ModelSession | undefined>(undefined);
  const disposedRef = useRef(false);

  const adopt = useCallback((created: ModelSession) => {
    if (disposedRef.current) {
      created.destroy();
      return;
    }
    sessionRef.current?.destroy();
    sessionRef.current = created;
    setSession(created);
    setProgress(undefined);
    setStartFailed(false);
    setAvailability('available');
  }, []);

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      sessionRef.current?.destroy();
      sessionRef.current = undefined;
    };
  }, []);

  // A model that is already on the device starts without asking: only a download needs a click.
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    (async () => {
      const status = await getModelAvailability();
      if (cancelled || disposedRef.current) return;
      setAvailability(status);
      if (status !== 'available' || sessionRef.current) return;
      try {
        adopt(await createModelSession({}));
      } catch {
        if (!cancelled) setStartFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [active, adopt]);

  const enable = useCallback(() => {
    setAvailability('downloading');
    setProgress(0);
    setStartFailed(false);
    createModelSession({ onProgress: setProgress }).then(adopt, () => {
      if (disposedRef.current) return;
      setProgress(undefined);
      setStartFailed(true);
      // Back to where it was, so the button offers another try.
      setAvailability('downloadable');
    });
  }, [adopt]);

  return { availability, startFailed, progress, session, enqueue, enable };
};
