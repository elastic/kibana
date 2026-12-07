/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen, render } from '@testing-library/react';
import React from 'react';

import { isSuppressionRuleInGA } from '@kbn/security-solution-detection-common';
import { AlertSuppressionLabel } from './alert_suppression_label';

jest.mock('../../../../common/hooks/use_upselling');
jest.mock('@kbn/security-solution-detection-common', () => ({
  ...jest.requireActual('@kbn/security-solution-detection-common'),
  isSuppressionRuleInGA: jest.fn(),
}));

const isSuppressionRuleInGAMock = isSuppressionRuleInGA as jest.Mock;

describe('component: AlertSuppressionLabel', () => {
  it('should render technical preview when rule type suppression is not in GA', () => {
    isSuppressionRuleInGAMock.mockReturnValue(false);
    render(<AlertSuppressionLabel label="Test label" ruleType="query" />);

    expect(screen.getByText('Technical Preview')).toBeInTheDocument();
  });
  it('should not render technical preview when rule type suppression is in GA', () => {
    isSuppressionRuleInGAMock.mockReturnValue(true);

    render(<AlertSuppressionLabel label="Test label" ruleType="eql" />);

    expect(screen.queryByText('Technical Preview')).not.toBeInTheDocument();
  });
});
