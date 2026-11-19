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
import { css } from '@emotion/react';
import type { Observable } from 'rxjs';
import useObservable from 'react-use/lib/useObservable';
import type { CoreTheme } from '@kbn/core-theme-browser';
import type { SecondaryAppController } from '../secondary/secondary_app_controller';
import { CoreScopedHistory } from '../scoped_history';

interface Props {
  controller: SecondaryAppController;
  theme$: Observable<CoreTheme>;
}

const elementStyles = css({ height: '100%', width: '100%', overflow: 'hidden' });

/** Mounts the secondary app, and keeps it mounted across primary app and secondary path changes. */
export const SecondaryAppContainer: FC<Props> = ({ controller, theme$ }) => {
  const appId = useObservable(controller.currentSecondaryAppId$, controller.currentSecondaryAppId);
  const elementRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const secondary = appId ? controller.getSecondary(appId) : undefined;
    const element = elementRef.current;
    if (!appId || !secondary || !element) return;

    let unmount: (() => void) | undefined;
    let cancelled = false;
    const { primaryApp$, close, promote } = controller;
    const history = new CoreScopedHistory(controller.createSecondaryHistory(), `/app/${appId}`);

    Promise.resolve(
      secondary.mount({
        element,
        theme$,
        history,
        primaryApp$,
        close,
        promote,
      })
    ).then((unmountSecondary) => {
      if (cancelled) {
        unmountSecondary();
      } else {
        unmount = unmountSecondary;
      }
    });

    return () => {
      cancelled = true;
      unmount?.();
    };
  }, [appId, controller, theme$]);

  if (!appId) return null;
  return <div ref={elementRef} css={elementStyles} data-test-subj={`secondaryApp-${appId}`} />;
};
