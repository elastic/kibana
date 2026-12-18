/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SECRETS_CAPABILITIES_ID } from '../../../../common';
import { useKibana } from '../../../hooks/use_kibana';

/** Whether the secrets plugin is enabled, for every user: it is not a privilege. */
export const useSecretsEnabled = (): boolean => {
  const { application } = useKibana().services;
  return application.capabilities[SECRETS_CAPABILITIES_ID]?.enabled === true;
};
