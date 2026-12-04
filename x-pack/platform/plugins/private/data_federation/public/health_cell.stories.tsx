/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { EuiButton, EuiFlexGroup, EuiFlexItem, EuiSpacer, EuiText } from '@elastic/eui';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';

import { HealthCell } from './health_cell';
import type { DatasetFieldsLoader } from './health_status';
import { MAX_HEALTH_DELAY_MS } from './health_status';

const ROW_NAMES = ['access_logs', 'billing_events', 'clickstream', 'audit_trail', 'metrics'];

// Stands in for `FROM {name} | LIMIT 0`: resolves or fails at random after a short delay.
const storyDatasetsClient: DatasetFieldsLoader = {
  getFields: (name) =>
    new Promise((resolve, reject) =>
      setTimeout(
        () =>
          Math.random() < 0.5
            ? resolve([{ name: '@timestamp', type: 'date' }])
            : reject(new Error(`Unknown index [${name}]`)),
        Math.random() * MAX_HEALTH_DELAY_MS
      )
    ),
};

const meta: Meta<typeof HealthCell> = {
  component: HealthCell,
  title: 'Data Federation/Health cell',
  decorators: [
    (Story) => (
      <KibanaContextProvider services={{ datasetsClient: storyDatasetsClient }}>
        <Story />
      </KibanaContextProvider>
    ),
  ],
  args: {
    name: 'access_logs',
    itemType: 'dataset',
    disabled: false,
  },
  argTypes: {
    itemType: { control: 'radio', options: ['dataset', 'data_source'] },
  },
};

export default meta;

type Story = StoryObj<typeof HealthCell>;

export const Enabled: Story = {};

export const Disabled: Story = {
  args: { disabled: true },
};

export const MultipleRows: Story = {
  render: function Render({ itemType }) {
    const [reloadKey, setReloadKey] = useState(0);

    return (
      <>
        <EuiButton size="s" iconType="refresh" onClick={() => setReloadKey((key) => key + 1)}>
          Reload
        </EuiButton>
        <EuiSpacer size="m" />
        <EuiFlexGroup key={reloadKey} direction="column" gutterSize="s">
          {ROW_NAMES.map((name, index) => {
            const disabled = index === ROW_NAMES.length - 1;
            return (
              <EuiFlexItem key={name} grow={false}>
                <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
                  <EuiFlexItem grow={false} css={{ width: 140 }}>
                    <EuiText size="s">{name}</EuiText>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <HealthCell name={name} itemType={itemType} disabled={disabled} />
                  </EuiFlexItem>
                </EuiFlexGroup>
              </EuiFlexItem>
            );
          })}
        </EuiFlexGroup>
      </>
    );
  },
};
