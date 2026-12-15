/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Component } from 'react';
import { EuiEmptyPrompt } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { Redirect, useLocation } from 'react-router-dom';
import { Route, Routes } from '@kbn/shared-ux-router';

import { HostedAppRoute } from './hosted_app_route';
import { ShellLayout } from './shell_layout';
import { ShellSidebar } from './shell_sidebar';
import { useAvailableHostedApps, useHostedApps } from './use_hosted_apps';
import type { ArcResidentAppComponents } from '../types';

interface ResidentBoundaryProps {
  /** Shown in place of the children once one of them has thrown. */
  fallback: React.ReactNode;
  children: React.ReactNode;
}

/** Keeps a fault in the resident app's code from taking Arc's frame down. */
class ResidentBoundary extends Component<ResidentBoundaryProps, { hasFailed: boolean }> {
  state = { hasFailed: false };

  static getDerivedStateFromError(): { hasFailed: boolean } {
    return { hasFailed: true };
  }

  render(): React.ReactNode {
    return this.state.hasFailed ? this.props.fallback : this.props.children;
  }
}

const PageUnavailable: React.FC = () => (
  <EuiEmptyPrompt
    iconType="warning"
    data-test-subj="arcPageUnavailable"
    title={
      <h2>
        {i18n.translate('xpack.arc.shell.pageUnavailableTitle', {
          defaultMessage: 'This page is not available',
        })}
      </h2>
    }
  />
);

/** With no resident app, the root path opens the first hosted app the user can use. */
const NoResidentPage: React.FC = () => {
  const { pathname } = useLocation();
  const [firstHostedApp] = useAvailableHostedApps();

  if (firstHostedApp && (pathname === '/' || pathname === '')) {
    return <Redirect to={`/${firstHostedApp.id}`} />;
  }

  return <PageUnavailable />;
};

const ShellPages: React.FC<{ resident?: ArcResidentAppComponents }> = ({ resident }) => {
  const hostedApps = useHostedApps();

  return (
    <Routes>
      {/* Apps hosted inside Arc - each owns every path below its own segment */}
      {hostedApps.map((app) => (
        <Route key={app.id} path={`/${app.id}`}>
          <HostedAppRoute app={app} />
        </Route>
      ))}

      {/* Every other path, the root included, belongs to the resident app */}
      <Route>
        {resident ? (
          <ResidentBoundary fallback={<PageUnavailable />}>
            <resident.Routes />
          </ResidentBoundary>
        ) : (
          <NoResidentPage />
        )}
      </Route>
    </Routes>
  );
};

const ShellFrame: React.FC<{ resident?: ArcResidentAppComponents }> = ({ resident }) => (
  <ShellLayout
    renderSidebar={(state) => (
      // A fault in the resident app's parts leaves the frame and the nav list in place.
      <ResidentBoundary fallback={<ShellSidebar {...state} />}>
        <ShellSidebar {...state} resident={resident} />
      </ResidentBoundary>
    )}
  >
    <ShellPages resident={resident} />
  </ShellLayout>
);

/** Arc's frame, with the resident app's provider around it when there is one. */
export const ArcShell: React.FC<{ resident?: ArcResidentAppComponents }> = ({ resident }) => {
  if (!resident) {
    return <ShellFrame />;
  }

  return (
    <ResidentBoundary fallback={<ShellFrame />}>
      <resident.Provider>
        <ShellFrame resident={resident} />
      </resident.Provider>
    </ResidentBoundary>
  );
};
