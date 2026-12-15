/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import ReactDOM from 'react-dom';
import { firstValueFrom } from 'rxjs';
import { css } from '@emotion/react';
import type { CoreStart, ScopedHistory } from '@kbn/core/public';
import { RedirectAppLinks } from '@kbn/shared-ux-link-redirect-app';
import { Router } from '@kbn/shared-ux-router';

import { ArcShell } from './arc_shell';
import { ArcShellServicesContext, type ArcShellServices } from './shell_services_context';
import type {
  ArcHostedAppsSource,
  ArcResidentAppComponents,
  ArcResidentAppRegistration,
} from '../types';

const wrapperStyles = css`
  display: inherit;
  height: inherit;
  width: inherit;
  flex: 1 1 0%;
`;

interface MountArcShellParams {
  core: CoreStart;
  element: HTMLElement;
  history: ScopedHistory;
  appId: string;
  appTitle: string;
  hostedApps: ArcHostedAppsSource;
  residentApp?: ArcResidentAppRegistration;
}

const loadResident = async (
  residentApp: ArcResidentAppRegistration | undefined,
  history: ScopedHistory
): Promise<ArcResidentAppComponents | undefined> => {
  if (!residentApp) {
    return undefined;
  }
  try {
    if (!(await firstValueFrom(residentApp.isAvailable$))) {
      return undefined;
    }
    return await residentApp.load({ history });
  } catch {
    // Arc still renders its frame and the hosted apps when the resident app cannot be used.
    return undefined;
  }
};

/** Renders Arc's frame into the Kibana app element. */
export const mountArcShell = async ({
  core,
  element,
  history,
  appId,
  appTitle,
  hostedApps,
  residentApp,
}: MountArcShellParams): Promise<() => void> => {
  const resident = await loadResident(residentApp, history);
  const services: ArcShellServices = {
    application: core.application,
    chrome: core.chrome,
    history,
    hostedApps,
    appId,
    appTitle,
  };

  ReactDOM.render(
    core.rendering.addContext(
      <RedirectAppLinks coreStart={core}>
        <div css={wrapperStyles} data-test-subj="arcShell">
          <Router history={history}>
            <ArcShellServicesContext.Provider value={services}>
              <ArcShell resident={resident} />
            </ArcShellServicesContext.Provider>
          </Router>
        </div>
      </RedirectAppLinks>
    ),
    element
  );

  return () => {
    ReactDOM.unmountComponentAtNode(element);
    resident?.dispose();
  };
};
