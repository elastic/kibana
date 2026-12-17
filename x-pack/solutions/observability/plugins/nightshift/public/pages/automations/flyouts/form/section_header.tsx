/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiIcon, EuiTitle, useEuiTheme } from '@elastic/eui';

export interface StepMarker {
  step: number;
  iconType: string;
}

const StepBadge = ({ step, iconType }: StepMarker) => {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
      <EuiFlexItem grow={false}>
        <span
          aria-hidden
          css={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            inlineSize: euiTheme.size.l,
            blockSize: euiTheme.size.l,
            borderRadius: '50%',
            fontSize: euiTheme.size.m,
            fontWeight: euiTheme.font.weight.bold,
            color: euiTheme.colors.textPrimary,
            backgroundColor: euiTheme.colors.backgroundBasePrimary,
          }}
        >
          {step}
        </span>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiIcon type={iconType} color="subdued" aria-hidden={true} />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

export const SectionHeader = ({
  title,
  titleAppend,
  stepMarker,
}: {
  title: string;
  titleAppend?: React.ReactNode;
  stepMarker?: StepMarker;
}) => (
  <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} css={{ minBlockSize: 32 }}>
    {stepMarker && (
      <EuiFlexItem grow={false}>
        <StepBadge {...stepMarker} />
      </EuiFlexItem>
    )}
    <EuiFlexItem grow={false}>
      <EuiTitle size="xs">
        <h3>{title}</h3>
      </EuiTitle>
    </EuiFlexItem>
    {titleAppend && <EuiFlexItem grow={false}>{titleAppend}</EuiFlexItem>}
  </EuiFlexGroup>
);

export const FormSection = ({ children }: { children: React.ReactNode }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <section
      css={{
        paddingBlock: euiTheme.size.s,
        border: `${euiTheme.border.width.thin} solid transparent`,
      }}
    >
      {children}
    </section>
  );
};
