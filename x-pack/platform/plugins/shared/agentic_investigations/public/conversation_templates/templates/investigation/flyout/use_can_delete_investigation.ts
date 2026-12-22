/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';

/**
 * Whether the signed-in user may delete an investigation. Investigations are public conversations
 * owned by a service account, which Agent Builder lets only its admins delete.
 */
export const useCanDeleteInvestigation = (): boolean => {
  const {
    services: { application },
  } = useKibana<CoreStart>();
  return application.capabilities.agentBuilder?.isAdmin === true;
};
