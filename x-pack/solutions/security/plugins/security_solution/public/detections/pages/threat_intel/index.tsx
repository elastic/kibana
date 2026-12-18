/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Route, Routes } from '@kbn/shared-ux-router';
import { EuiEmptyPrompt } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { SecuritySolutionPageWrapper } from '../../../common/components/page_wrapper';
import { SecurityAppHeader } from '../../../common/components/app_header';
import { SecurityRoutePageWrapper } from '../../../common/components/security_route_page_wrapper';
import { PluginTemplateWrapper } from '../../../common/components/plugin_template_wrapper';
import { NotFoundPage } from '../../../app/404';
import {
  THREAT_COMMANDS_PATH,
  THREAT_HUNTS_PATH,
  SecurityPageName,
} from '../../../../common/constants';

const PlaceholderPage = ({ title }: { title: string }) => (
  <SecuritySolutionPageWrapper data-test-subj="threatIntelPlaceholderPage">
    <SecurityAppHeader title={title} spacing="compact" />
    <EuiEmptyPrompt
      iconType="processor"
      title={<h2>{title}</h2>}
      body={
        <p>
          {i18n.translate('xpack.securitySolution.threatIntelPlaceholder.body', {
            defaultMessage: 'This page is coming soon.',
          })}
        </p>
      }
    />
  </SecuritySolutionPageWrapper>
);

const makeRoute = (pageName: SecurityPageName, title: string) => () =>
  (
    <PluginTemplateWrapper>
      <SecurityRoutePageWrapper pageName={pageName}>
        <PlaceholderPage title={title} />
      </SecurityRoutePageWrapper>
    </PluginTemplateWrapper>
  );

const HUNTS_TITLE = i18n.translate('xpack.securitySolution.threatHunts.title', {
  defaultMessage: 'Threat Intelligence Hunts',
});
const COMMANDS_TITLE = i18n.translate('xpack.securitySolution.threatCommands.title', {
  defaultMessage: 'Threat Commands',
});

const ThreatHuntsRoute = makeRoute(SecurityPageName.threatHunts, HUNTS_TITLE);
const ThreatCommandsRoute = makeRoute(SecurityPageName.threatCommands, COMMANDS_TITLE);

export const ThreatHuntsContainer: React.FC = React.memo(() => (
  <Routes>
    <Route path={THREAT_HUNTS_PATH} exact component={ThreatHuntsRoute} />
    <Route component={NotFoundPage} />
  </Routes>
));
ThreatHuntsContainer.displayName = 'ThreatHuntsContainer';

export const ThreatCommandsContainer: React.FC = React.memo(() => (
  <Routes>
    <Route path={THREAT_COMMANDS_PATH} exact component={ThreatCommandsRoute} />
    <Route component={NotFoundPage} />
  </Routes>
));
ThreatCommandsContainer.displayName = 'ThreatCommandsContainer';
