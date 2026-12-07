/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { useKibana } from '../../../hooks/use_kibana';

/** Where an investigation opens: the Investigations page with its flyout. */
export const useInvestigationUrl = () => {
  const { application } = useKibana().services;
  return (id: string) =>
    application.getUrlForApp(NIGHTSHIFT_APP_ID, {
      path: `/investigations?investigationId=${encodeURIComponent(id)}&rangeFrom=now-90d`,
    });
};
