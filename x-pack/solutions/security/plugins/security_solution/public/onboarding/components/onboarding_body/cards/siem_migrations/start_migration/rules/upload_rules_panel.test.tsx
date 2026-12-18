/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { TestProviders } from '../../../../../../../common/mock/test_providers';
import { UploadRulesSectionPanel } from './upload_rules_panel';

describe('UploadRulesSectionPanel', () => {
  it('should show the upload button by default', () => {
    const { getByTestId } = render(<UploadRulesSectionPanel />, { wrapper: TestProviders });
    expect(getByTestId('startMigrationUploadRulesButton')).toBeInTheDocument();
  });

  it('should not show the upload button when the host renders its own action', () => {
    const { queryByTestId } = render(<UploadRulesSectionPanel hideButton />, {
      wrapper: TestProviders,
    });
    expect(queryByTestId('startMigrationUploadRulesButton')).not.toBeInTheDocument();
  });

  it('should show the description the host provides', () => {
    const { getByText } = render(
      <UploadRulesSectionPanel hideButton description="Use the card" />,
      { wrapper: TestProviders }
    );
    expect(getByText('Use the card')).toBeInTheDocument();
  });
});
