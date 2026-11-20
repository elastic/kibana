/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { SecurityPageName } from '../../app/types';
import { SecurityAppHeader } from '../../common/components/app_header';
import { SpyRoute } from '../../common/utils/route/spy_routes';
import { RISK_LANDSCAPE_PAGE_TITLE } from './translations';

export const EntityAnalyticsRiskLandscapePage = React.memo(() => (
  <>
    <SecurityAppHeader title={RISK_LANDSCAPE_PAGE_TITLE} spacing="standard" />
    <SpyRoute pageName={SecurityPageName.entityAnalyticsRiskLandscape} />
  </>
));

EntityAnalyticsRiskLandscapePage.displayName = 'EntityAnalyticsRiskLandscapePage';
