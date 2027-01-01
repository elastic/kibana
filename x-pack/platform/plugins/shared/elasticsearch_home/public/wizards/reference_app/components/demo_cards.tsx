/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCard, EuiFlexGroup, EuiFlexItem, EuiListGroup } from '@elastic/eui';
import { REFERENCE_APP_DEMOS } from '../reference_app_demos';
import type { ReferenceAppDemo } from '../reference_app_demos';

interface DemoCardsProps {
  selectedId: ReferenceAppDemo['id'];
  onSelect: (demo: ReferenceAppDemo) => void;
  telemetryPrefix: string;
}

export const DemoCards = ({ selectedId, onSelect, telemetryPrefix }: DemoCardsProps) => {
  return (
    <EuiFlexGroup gutterSize="m" alignItems="stretch">
      {REFERENCE_APP_DEMOS.map((demo) => {
        const isSelected = demo.id === selectedId;
        return (
          <EuiFlexItem key={demo.id}>
            <EuiCard
              title={demo.title}
              titleElement="h3"
              titleSize="xs"
              description={demo.description}
              textAlign="left"
              display={isSelected ? 'plain' : 'subdued'}
              hasBorder={isSelected}
              data-telemetry-id={`${telemetryPrefix}-demo-${demo.id}`}
              selectable={{
                onClick: () => onSelect(demo),
                isSelected,
                'data-test-subj': `elasticsearchHomeReferenceAppDemo-${demo.id}`,
              }}
            >
              <EuiListGroup
                maxWidth={false}
                wrapText
                color="text"
                listItems={demo.features.map((label) => ({ label, iconType: 'check' }))}
              />
            </EuiCard>
          </EuiFlexItem>
        );
      })}
    </EuiFlexGroup>
  );
};
