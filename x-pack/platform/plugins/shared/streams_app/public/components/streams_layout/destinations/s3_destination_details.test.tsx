/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { S3DestinationDetails } from './s3_destination_details';
import type { S3DestinationViewModel } from './types';

const destination: S3DestinationViewModel = {
  id: 's3-archive',
  name: 'S3 archive',
  type: 's3',
  signals: ['logs'],
  bucket: 'demo-bucket',
  region: 'us-east-1',
};

const renderDetails = (viewModel: S3DestinationViewModel) =>
  render(
    <I18nProvider>
      <S3DestinationDetails destination={viewModel} />
    </I18nProvider>
  );

describe('S3DestinationDetails', () => {
  it('shows the role ARN instead of the key rows for a role destination', () => {
    const roleArn = 'arn:aws:iam::627286350134:role/streams-onweek-s3-writer';
    renderDetails({ ...destination, roleArn });

    expect(screen.getByText('Role ARN')).toBeInTheDocument();
    expect(screen.getByText(roleArn)).toBeInTheDocument();
    expect(screen.queryByText('Configured')).not.toBeInTheDocument();
    expect(screen.queryByText('Access key ID')).not.toBeInTheDocument();
  });

  it('shows both keys as configured for a keys destination', () => {
    renderDetails(destination);

    expect(screen.getByText('Access key ID')).toBeInTheDocument();
    expect(screen.getByText('Secret access key')).toBeInTheDocument();
    expect(screen.getAllByText('Configured')).toHaveLength(2);
    expect(screen.queryByText('Role ARN')).not.toBeInTheDocument();
  });
});
