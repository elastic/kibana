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

/**
 * Automations run as the space's automations service account, and writing a workflow bound to a
 * service account requires manage_security. Until the status is known, nothing is offered for
 * editing, so no action flickers in and out. A manager who only misses manage_security sees the
 * edit actions disabled, with that reason, rather than not at all.
 */
export const useAutomationPermissions = (): {
  canManage: boolean;
  editDisabledReason?: string;
} => {
  const { application } = useKibana().services;
  const hasManagePrivilege = getNightshiftCapabilities(
    application.capabilities.nightshift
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
