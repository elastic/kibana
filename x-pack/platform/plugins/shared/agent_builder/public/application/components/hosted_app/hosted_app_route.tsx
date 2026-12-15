/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import useObservable from 'react-use/lib/useObservable';
import { EuiEmptyPrompt } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { HostedAppRegistration } from '@kbn/agent-builder-browser';

import { HostedAppHost } from './hosted_app_host';

interface HostedAppRouteProps {
  app: HostedAppRegistration;
}

/** Gate for a hosted app's paths. Kibana core does this for an app of its own. */
export const HostedAppRoute: React.FC<HostedAppRouteProps> = ({ app }) => {
  const isAvailable = useObservable(app.isAvailable$);

  if (isAvailable === undefined) {
    return null;
  }

  if (!isAvailable) {
    return (
      <EuiEmptyPrompt
        iconType="lock"
        data-test-subj="arcHostedAppUnavailable"
        title={
          <h2>
            {i18n.translate('xpack.agentBuilder.hostedApp.unavailableTitle', {
              defaultMessage: '{title} is not available',
              values: { title: app.title },
            })}
          </h2>
        }
        body={
          <p>
            {i18n.translate('xpack.agentBuilder.hostedApp.unavailableBody', {
              defaultMessage: 'It is turned off, or you do not have permission to use it.',
            })}
          </p>
        }
      />
    );
  }

  return <HostedAppHost app={app} />;
};
