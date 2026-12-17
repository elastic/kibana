/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { useKibana } from '../../../hooks/use_kibana';
import { useInvestigatorServiceAccount } from '../../../data/service_accounts/use_investigator_service_account';
import { MANAGE_SECURITY_REQUIRED_REASON } from '../utils/edit_permission';

export interface AutomationManagePermission {
  readonly canManage: boolean;
  /** Set when a Nightshift manager only lacks `manage_security`, so actions show disabled. */
  readonly editDisabledReason: string | undefined;
}

// Writing a workflow bound to the automations service account requires manage_security.
export const useCanManageAutomations = (): AutomationManagePermission => {
  const { services } = useKibana();
  const hasManagePrivilege = getNightshiftCapabilities(
    services.application.capabilities.nightshift
  ).canManage;
  const { data: serviceAccount } = useInvestigatorServiceAccount();
  const needsManageSecurity = serviceAccount?.serviceAccountsEnabled === true;
  const canManage =
    hasManagePrivilege &&
    serviceAccount !== undefined &&
    (!needsManageSecurity || serviceAccount.canModifyBoundWorkflows === true);
  const editDisabledReason =
    hasManagePrivilege && needsManageSecurity && !canManage
      ? MANAGE_SECURITY_REQUIRED_REASON
      : undefined;
  return { canManage, editDisabledReason };
};
