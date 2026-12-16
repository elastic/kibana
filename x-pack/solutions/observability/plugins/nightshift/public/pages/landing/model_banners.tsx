/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { DefaultConnectorOnlyBanner } from './default_connector_only_banner';
import { InvestigationModelBanner } from './investigation_model_banner';

/** Banners about the models Nightshift runs on, shown on every Nightshift entry page. */
export const NightshiftModelBanners = (): React.ReactElement => (
  <>
    <DefaultConnectorOnlyBanner />
    <InvestigationModelBanner />
  </>
);
