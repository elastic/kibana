/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC, PropsWithChildren } from 'react';
import React from 'react';
import { render } from '@testing-library/react';

import {
  type api_detection_engine_rule_monitoring_RuleExecutionStatus as RuleExecutionStatus,
  api_detection_engine_rule_monitoring_RuleExecutionStatusEnum as RuleExecutionStatusEnum,
} from '@kbn/security-solution-detection-common';
import { RuleStatusFailedCallOut } from './rule_status_failed_callout';
import { chromeServiceMock } from '@kbn/core/public/mocks';
import { of } from 'rxjs';
import { TestProviders } from '../../../../common/mock/test_providers';

jest.mock('../../../../common/lib/kibana');

const TEST_ID = 'ruleStatusFailedCallOut';
const DATE = '2022-01-27T15:03:31.176Z';
const MESSAGE = 'This rule is attempting to query data but...';

const ContextWrapper: FC<PropsWithChildren<unknown>> = ({ children }) => {
  const chrome = chromeServiceMock.createStartContract();
  chrome.getChromeStyle$.mockReturnValue(of('classic'));
  return <TestProviders>{children}</TestProviders>;
};

describe('RuleStatusFailedCallOut', () => {
  const renderWithAssistant = (status: RuleExecutionStatus | null | undefined) =>
    render(
      <ContextWrapper>
        <RuleStatusFailedCallOut
          status={status}
          date={DATE}
          message={MESSAGE}
          ruleNameForChat="ruleNameForChat"
        />
      </ContextWrapper>
    );
  it('is hidden if status is undefined', () => {
    const result = renderWithAssistant(undefined);
    expect(result.queryByTestId(TEST_ID)).toBe(null);
  });

  it('is hidden if status is null', () => {
    const result = renderWithAssistant(null);
    expect(result.queryByTestId(TEST_ID)).toBe(null);
  });

  it('is hidden if status is "going to run"', () => {
    const result = renderWithAssistant(RuleExecutionStatusEnum['going to run']);
    expect(result.queryByTestId(TEST_ID)).toBe(null);
  });

  it('is hidden if status is "running"', () => {
    const result = renderWithAssistant(RuleExecutionStatusEnum.running);
    expect(result.queryByTestId(TEST_ID)).toBe(null);
  });

  it('is hidden if status is "succeeded"', () => {
    const result = renderWithAssistant(RuleExecutionStatusEnum.succeeded);
    expect(result.queryByTestId(TEST_ID)).toBe(null);
  });

  it('is visible if status is "partial failure"', () => {
    const result = renderWithAssistant(RuleExecutionStatusEnum['partial failure']);
    result.getByTestId(TEST_ID);
    result.getByText('Warning at');
    result.getByText('Jan 27, 2022 @ 15:03:31.176');
    result.getByText(MESSAGE);
  });

  it('is visible if status is "failed"', () => {
    const result = renderWithAssistant(RuleExecutionStatusEnum.failed);
    result.getByTestId(TEST_ID);
    result.getByText('Rule failure at');
    result.getByText('Jan 27, 2022 @ 15:03:31.176');
    result.getByText(MESSAGE);
  });
});
