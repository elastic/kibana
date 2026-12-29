/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { EuiPageTemplate } from '@elastic/eui';
import type { AppHeaderDescription as AppHeaderDescriptionConfig } from './src';
import { AppHeaderView } from './src';

interface AppHeaderDescriptionStoryProps {
  title: string;
  description: AppHeaderDescriptionConfig;
}

const HeaderWithDescription = ({ title, description }: AppHeaderDescriptionStoryProps) => {
  return <AppHeaderView title={title} description={description} sticky={false} />;
};

const meta: Meta<AppHeaderDescriptionStoryProps> = {
  title: 'App Header Description',
  component: HeaderWithDescription,
  decorators: [
    (Story) => (
      <EuiPageTemplate minHeight={0}>
        <Story />
      </EuiPageTemplate>
    ),
  ],
};

export default meta;

type Story = StoryObj<AppHeaderDescriptionStoryProps>;

export const Description: Story = {
  args: {
    title: 'Data federation',
    description: 'Query and analyze data stored across multiple Elasticsearch clusters.',
  },
};

export const DescriptionWithLearnMore: Story = {
  name: 'Description with Learn more',
  tags: ['embeddable'],
  parameters: { embeddable: { height: 88 } },
  args: {
    title: 'Data federation',
    description: {
      text: 'Query and analyze data stored across multiple Elasticsearch clusters.',
      learnMoreUrl: 'https://www.elastic.co/docs',
    },
  },
};
