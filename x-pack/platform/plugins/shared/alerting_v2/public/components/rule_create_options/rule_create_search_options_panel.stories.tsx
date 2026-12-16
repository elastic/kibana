/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { action } from '@storybook/addon-actions';
import { RuleCreateSearchOptionsPanel } from './rule_create_search_options_panel';

interface RuleCreateSearchOptionsPanelStoryProps {
  hasThresholdShortcut: boolean;
  hasSequenceShortcut: boolean;
  canWrite: boolean;
}

const RuleCreateSearchOptionsPanelStory = ({
  hasThresholdShortcut,
  hasSequenceShortcut,
  canWrite,
}: RuleCreateSearchOptionsPanelStoryProps) => (
  <div style={{ maxWidth: 600 }}>
    <RuleCreateSearchOptionsPanel
      onCreateEsqlRule={action('create ES|QL rule')}
      onCreateThresholdRule={hasThresholdShortcut ? action('create threshold rule') : undefined}
      onBuildSequence={hasSequenceShortcut ? action('build sequence') : undefined}
      canWrite={canWrite}
    />
  </div>
);

const meta: Meta<typeof RuleCreateSearchOptionsPanelStory> = {
  title: 'Alerting V2/Create Rule/Search Options Panel',
  component: RuleCreateSearchOptionsPanelStory,
  parameters: {
    layout: 'padded',
    docs: {
      description: {
        component:
          'Builder shortcuts and the ES|QL link shown below the create rule search. A shortcut is hidden when its handler is not provided.',
      },
    },
  },
  args: {
    hasThresholdShortcut: true,
    hasSequenceShortcut: true,
    canWrite: true,
  },
};

export default meta;

type Story = StoryObj<typeof RuleCreateSearchOptionsPanelStory>;

export const Default: Story = {};

export const WithoutSequence: Story = {
  args: { hasSequenceShortcut: false },
};

export const WithoutThreshold: Story = {
  args: { hasThresholdShortcut: false },
};

export const OnlyEsql: Story = {
  args: { hasThresholdShortcut: false, hasSequenceShortcut: false },
};

export const WithoutWritePrivilege: Story = {
  args: { canWrite: false },
};
