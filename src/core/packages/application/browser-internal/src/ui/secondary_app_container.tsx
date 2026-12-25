/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FC } from 'react';
import React, { useLayoutEffect, useRef } from 'react';
import type { History } from 'history';
import type { BehaviorSubject } from 'rxjs';
import useObservable from 'react-use/lib/useObservable';
import type { AppSecondaryMount, AppUnmount, ScopedHistory } from '@kbn/core-application-browser';

export interface SecondaryHostServices {
  chrome: unknown;
  rendering: unknown;
}

export interface SecondarySession {
  appId: string;
  appRoute: string;
  mount: AppSecondaryMount<any, any, any>;
  memoryHistory: History<any>;
  scopedHistory: ScopedHistory<any>;
  unlisten: () => void;
}

interface SecondaryAppContainerProps {
  session$: BehaviorSubject<SecondarySession | null>;
  getHostServices: () => SecondaryHostServices | undefined;
}

export const SecondaryAppContainer: FC<SecondaryAppContainerProps> = ({
  session$,
  getHostServices,
}) => {
  const session = useObservable(session$, session$.getValue());
  const elementRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!session || !element) {
      return;
    }

    const hostServices = getHostServices();
    if (!hostServices) {
      return;
    }

    let cancelled = false;
    let unmount: AppUnmount | undefined;

    const mount = async () => {
      const unmountFn = await session.mount({
        element,
        history: session.scopedHistory,
        chrome: hostServices.chrome,
        rendering: hostServices.rendering,
      });
      if (cancelled) {
        unmountFn?.();
      } else {
        unmount = unmountFn;
      }
    };

    void mount();

    return () => {
      cancelled = true;
      unmount?.();
    };
  }, [session, getHostServices]);

  if (!session) {
    return null;
  }

  return (
    <div
      key={session.appId}
      ref={elementRef}
      style={{
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
        minHeight: 0,
        position: 'relative',
      }}
    />
  );
};
