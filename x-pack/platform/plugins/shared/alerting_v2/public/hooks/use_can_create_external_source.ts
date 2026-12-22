/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CoreStart, useService } from '@kbn/core-di-browser';
import { i18n } from '@kbn/i18n';
import { UserCapabilities } from '../services/user_capabilities';

export const ALERTS_PRIVILEGE_LABEL = i18n.translate(
  'xpack.alertingV2.externalSources.privilege.alerts',
  { defaultMessage: 'Alerts: All' }
);

export const CONNECTORS_PRIVILEGE_LABEL = i18n.translate(
  'xpack.alertingV2.externalSources.privilege.connectors',
  { defaultMessage: 'Actions and Connectors: All' }
);

export interface ExternalSourceCreatePrivileges {
  canWriteAlerts: boolean;
  canCreateConnectors: boolean;
}

/** UI-only gate for creating an external source; the server still enforces both privileges. */
export const useCanCreateExternalSource = (): ExternalSourceCreatePrivileges => {
  const canWriteAlerts = useService(UserCapabilities).canWrite('alerts');
  const { capabilities } = useService(CoreStart('application'));

  return { canWriteAlerts, canCreateConnectors: capabilities.actions?.save === true };
};
