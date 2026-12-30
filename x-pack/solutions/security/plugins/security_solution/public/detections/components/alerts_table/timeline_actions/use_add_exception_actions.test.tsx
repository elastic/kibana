/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { TestProviders } from '../../../../common/mock';
import { useAlertExceptionActions } from './use_add_exception_actions';
import { useUserData } from '../../user_info';
import { useEndpointExceptionsCapability } from '../../../../exceptions/hooks/use_endpoint_exceptions_capability';
import { useRule } from '../../../../detection_engine/rule_management/logic/use_rule';
import { retryUnlessNotFound } from '../../../../detection_engine/rule_management/logic/use_rule_with_fallback';

jest.mock('../../user_info');
const mockUseUserData = useUserData as jest.Mock;

jest.mock('../../../../exceptions/hooks/use_endpoint_exceptions_capability');
const mockUseEndpointExceptionsCapability = useEndpointExceptionsCapability as jest.Mock;

jest.mock('../../../../detection_engine/rule_management/logic/use_rule');
const mockUseRule = useRule as jest.Mock;

const httpError = (statusCode: number) => ({
  message: 'error',
  body: { message: 'error', statusCode },
});

const getItems = (ruleId: string) => {
  const { result } = renderHook(
    () =>
      useAlertExceptionActions({
        isEndpointAlert: true,
        ruleId,
        onAddExceptionTypeClick: jest.fn(),
      }),
    { wrapper: TestProviders }
  );
  return result.current.exceptionActionItems.map(({ key, disabled }) => [key, disabled]);
};

describe('useAlertExceptionActions', () => {
  beforeEach(() => {
    mockUseUserData.mockReturnValue([{ canUserCRUD: true, hasIndexWrite: true }]);
    mockUseEndpointExceptionsCapability.mockReturnValue(true);
    mockUseRule.mockReturnValue({ error: null, data: { id: 'rule-id' } });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('enables both exception actions when the rule exists', () => {
    expect(getItems('existing-rule-uuid')).toEqual([
      ['add-endpoint-exception-menu-item', false],
      ['add-exception-menu-item', false],
    ]);
  });

  // The flyout of a deleted rule has no saved object id to attach the exception to, so adding
  // a rule exception fails with "Invalid uuid". Endpoint exceptions are global and unaffected.
  it('disables only the rule exception action when the rule was deleted (404)', () => {
    mockUseRule.mockReturnValue({ error: httpError(404) });

    expect(getItems('deleted-rule-uuid')).toEqual([
      ['add-endpoint-exception-menu-item', false],
      ['add-exception-menu-item', true],
    ]);
  });

  // useRule retries failures three times by default, which would keep the rule exception enabled for
  // several seconds after the first 404 of a deleted rule.
  it('looks up the rule without retrying a 404', () => {
    getItems('rule-uuid');

    expect(mockUseRule).toHaveBeenCalledWith(
      'rule-uuid',
      false,
      expect.objectContaining({ retry: retryUnlessNotFound })
    );
  });

  // Without the endpoint capability the wrapper rewrites each item's `disabled` state; it must not
  // turn a rule exception that is disabled for a deleted rule back on.
  it('keeps the rule exception action disabled for a deleted rule when the user cannot write endpoint exceptions', () => {
    mockUseEndpointExceptionsCapability.mockReturnValue(false);
    mockUseRule.mockReturnValue({ error: httpError(404) });

    expect(getItems('deleted-rule-uuid')).toEqual([
      ['add-endpoint-exception-menu-item', true],
      ['add-exception-menu-item', true],
    ]);
  });

  it('keeps the rule exception action enabled when the rule exists and the user cannot write endpoint exceptions', () => {
    mockUseEndpointExceptionsCapability.mockReturnValue(false);

    expect(getItems('existing-rule-uuid')).toEqual([
      ['add-endpoint-exception-menu-item', true],
      ['add-exception-menu-item', false],
    ]);
  });

  it('keeps the rule exception action enabled when the rule lookup fails for another reason', () => {
    mockUseRule.mockReturnValue({ error: httpError(500) });

    expect(getItems('rule-uuid')).toEqual([
      ['add-endpoint-exception-menu-item', false],
      ['add-exception-menu-item', false],
    ]);
  });
});
