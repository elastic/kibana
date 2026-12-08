/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { ExceptionListTypeEnum } from '@kbn/securitysolution-io-ts-list-types';
import { isNotFoundError } from '@kbn/securitysolution-t-grid';

import { useEndpointExceptionsCapability } from '../../../../exceptions/hooks/use_endpoint_exceptions_capability';
import { ACTION_ADD_ENDPOINT_EXCEPTION, ACTION_ADD_EXCEPTION } from '../translations';
import type { AlertTableContextMenuItem } from '../types';
import { useUserPrivileges } from '../../../../common/components/user_privileges';
import { useAlertsPrivileges } from '../../../containers/detection_engine/alerts/use_alerts_privileges';
import { ALERT_EXCEPTION_ACTION_IDS } from '../../../../common/constants/action_ids';
import { useRule } from '../../../../detection_engine/rule_management/logic/use_rule';
import { retryUnlessNotFound } from '../../../../detection_engine/rule_management/logic/use_rule_with_fallback';

export interface UseExceptionActionProps {
  isEndpointAlert: boolean;
  /** Saved object id of the rule that generated the alert */
  ruleId?: string;
  onAddExceptionTypeClick: (type?: ExceptionListTypeEnum) => void;
}

export const useAlertExceptionActions = ({
  isEndpointAlert,
  ruleId,
  onAddExceptionTypeClick,
}: UseExceptionActionProps) => {
  const canEditExceptions = useUserPrivileges().rulesPrivileges.exceptions.edit;
  const { hasIndexWrite } = useAlertsPrivileges();
  const canWriteEndpointExceptions = useEndpointExceptionsCapability('crudEndpointExceptions');

  // Same query (and cache entry) the exception flyout uses to load the rule. If the rule was deleted, the
  // flyout only has the rule data copied into the alert, which has no id to add the exception to.
  const { error: ruleError } = useRule(ruleId ?? '', false, {
    refetchOnWindowFocus: false,
    retry: retryUnlessNotFound,
  });
  const isRuleDeleted = isNotFoundError(ruleError);

  const handleDetectionExceptionModal = useCallback(() => {
    onAddExceptionTypeClick();
  }, [onAddExceptionTypeClick]);

  const handleEndpointExceptionModal = useCallback(() => {
    onAddExceptionTypeClick(ExceptionListTypeEnum.ENDPOINT);
  }, [onAddExceptionTypeClick]);

  const disabledAddEndpointException = !canWriteEndpointExceptions || !isEndpointAlert;
  const disabledAddException = !canEditExceptions || !hasIndexWrite || isRuleDeleted;

  const exceptionActionItems: AlertTableContextMenuItem[] = useMemo(
    () =>
      disabledAddException && disabledAddEndpointException
        ? []
        : [
            {
              key: ALERT_EXCEPTION_ACTION_IDS.addEndpointException,
              'data-test-subj': 'add-endpoint-exception-menu-item',
              disabled: disabledAddEndpointException,
              onClick: handleEndpointExceptionModal,
              name: ACTION_ADD_ENDPOINT_EXCEPTION,
            },
            {
              key: ALERT_EXCEPTION_ACTION_IDS.addRuleException,
              'data-test-subj': 'add-exception-menu-item',
              disabled: disabledAddException,
              onClick: handleDetectionExceptionModal,
              name: ACTION_ADD_EXCEPTION,
            },
          ],
    [
      disabledAddEndpointException,
      disabledAddException,
      handleDetectionExceptionModal,
      handleEndpointExceptionModal,
    ]
  );

  return { exceptionActionItems };
};
