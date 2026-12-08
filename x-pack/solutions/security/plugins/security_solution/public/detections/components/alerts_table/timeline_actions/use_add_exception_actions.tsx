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
import { useUserData } from '../../user_info';
import { ACTION_ADD_ENDPOINT_EXCEPTION, ACTION_ADD_EXCEPTION } from '../translations';
import type { AlertTableContextMenuItem } from '../types';
import { useRule } from '../../../../detection_engine/rule_management/logic/use_rule';
import { retryUnlessNotFound } from '../../../../detection_engine/rule_management/logic/use_rule_with_fallback';

interface UseExceptionActionProps {
  isEndpointAlert: boolean;
  /** Saved object id of the rule that generated the alert */
  ruleId?: string;
  onAddExceptionTypeClick: (type?: ExceptionListTypeEnum) => void;
}

export const useExceptionActions = ({
  isEndpointAlert,
  ruleId,
  onAddExceptionTypeClick,
}: UseExceptionActionProps) => {
  const [{ canUserCRUD, hasIndexWrite }] = useUserData();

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

  const disabledAddEndpointException = !canUserCRUD || !hasIndexWrite || !isEndpointAlert;
  const disabledAddException = !canUserCRUD || !hasIndexWrite;
  const disabledAddRuleException = disabledAddException || isRuleDeleted;

  const exceptionActionItems: AlertTableContextMenuItem[] = useMemo(
    () =>
      disabledAddException
        ? []
        : [
            {
              key: 'add-endpoint-exception-menu-item',
              'data-test-subj': 'add-endpoint-exception-menu-item',
              disabled: disabledAddEndpointException,
              onClick: handleEndpointExceptionModal,
              name: ACTION_ADD_ENDPOINT_EXCEPTION,
            },
            {
              key: 'add-exception-menu-item',
              'data-test-subj': 'add-exception-menu-item',
              disabled: disabledAddRuleException,
              onClick: handleDetectionExceptionModal,
              name: ACTION_ADD_EXCEPTION,
            },
          ],
    [
      disabledAddEndpointException,
      disabledAddException,
      disabledAddRuleException,
      handleDetectionExceptionModal,
      handleEndpointExceptionModal,
    ]
  );

  return { exceptionActionItems };
};

export const useAlertExceptionActions = ({
  isEndpointAlert,
  ruleId,
  onAddExceptionTypeClick,
}: UseExceptionActionProps) => {
  const { exceptionActionItems } = useExceptionActions({
    isEndpointAlert,
    ruleId,
    onAddExceptionTypeClick,
  });

  const canWriteEndpointExceptions = useEndpointExceptionsCapability('crudEndpointExceptions');
  // Endpoint exceptions are available for:
  // Serverless Endpoint Essentials/Complete PLI and
  // on ESS Security Kibana sub-feature Endpoint Exceptions (enabled when Security feature is enabled)
  if (!canWriteEndpointExceptions) {
    return {
      exceptionActionItems: exceptionActionItems.map((item) => {
        return { ...item, disabled: item.disabled || item.name === ACTION_ADD_ENDPOINT_EXCEPTION };
      }),
    };
  }
  return { exceptionActionItems };
};
