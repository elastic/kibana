/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef, useState } from 'react';
import type { ChromeBreadcrumb } from '@kbn/core/public';
import { EuiEmptyPrompt, EuiLoadingSpinner } from '@elastic/eui';
import { APP_WRAPPER_CLASS } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import type { HostedAppRegistration, HostedAppUnmount } from '@kbn/agent-builder-browser';

import { AGENT_BUILDER_FULL_TITLE, AGENTBUILDER_APP_ID } from '../../../../common/features';
import { useKibana } from '../../hooks/use_kibana';

type MountStatus = 'loading' | 'mounted' | 'failed';

interface HostedAppHostProps {
  app: HostedAppRegistration;
}

/** Mounts a hosted app into Arc's layout, on a history scoped to the app's path. */
export const HostedAppHost: React.FC<HostedAppHostProps> = ({ app }) => {
  const {
    services: {
      application,
      chrome,
      appParams: { history },
    },
  } = useKibana();
  const elementRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<MountStatus>('loading');

  useEffect(() => {
    const element = elementRef.current;
    if (!element) {
      return;
    }

    let hasLeft = false;
    let unmount: HostedAppUnmount | undefined;
    const basePath = `/${app.id}`;
    const arcRootCrumb: ChromeBreadcrumb = {
      text: AGENT_BUILDER_FULL_TITLE,
      href: application.getUrlForApp(AGENTBUILDER_APP_ID),
    };
    const setBreadcrumbs = (breadcrumbs: ChromeBreadcrumb[]) => {
      const trail = [arcRootCrumb, ...breadcrumbs];
      chrome.setBreadcrumbs(trail, { project: { value: trail, absolute: true } });
    };
    // A sub-history throws once the URL has left its path, so every entry gets a new one.
    const hostedHistory = history.createSubHistory(basePath);

    setStatus('loading');
    chrome.docTitle.change(app.title);
    Promise.resolve()
      .then(() =>
        app.mount({
          element,
          history: hostedHistory,
          appId: AGENTBUILDER_APP_ID,
          basePath,
          setBreadcrumbs,
        })
      )
      .then((unmountHostedApp) => {
        // The user can leave before an async mount resolves. Unmount it then, or it leaks.
        if (hasLeft) {
          unmountHostedApp();
          return;
        }
        unmount = unmountHostedApp;
        setStatus('mounted');
      })
      .catch(() => {
        if (!hasLeft) {
          setStatus('failed');
        }
      });

    return () => {
      hasLeft = true;
      unmount?.();
      chrome.docTitle.change(AGENT_BUILDER_FULL_TITLE);
      chrome.setBreadcrumbs([]);
    };
  }, [app, history, application, chrome]);

  return (
    <>
      {status === 'loading' && <EuiLoadingSpinner size="l" data-test-subj="arcHostedAppLoading" />}
      {status === 'failed' && (
        <EuiEmptyPrompt
          color="danger"
          iconType="error"
          data-test-subj="arcHostedAppFailed"
          title={
            <h2>
              {i18n.translate('xpack.agentBuilder.hostedApp.failedTitle', {
                defaultMessage: 'Unable to load {title}',
                values: { title: app.title },
              })}
            </h2>
          }
        />
      )}
      <div
        ref={elementRef}
        className={APP_WRAPPER_CLASS}
        data-test-subj={`arcHostedApp-${app.id}`}
      />
    </>
  );
};
