/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCard, EuiFlexGroup, EuiFlexItem, EuiListGroup } from '@elastic/eui';
import { useTelemetryId } from '../../../context';
import { DEMO_ORDER, SAMPLE_DEMOS, type DemoId } from '../sample_app_content';

export const DemoCards = ({
  selectedId,
  onSelect,
}: {
  selectedId: DemoId;
  onSelect: (id: DemoId) => void;
}) => {
  const getTelemetryId = useTelemetryId();

  return (
    <EuiFlexGroup gutterSize="m" alignItems="stretch">
      {DEMO_ORDER.map((id) => {
        const demo = SAMPLE_DEMOS[id];
        return (
          <EuiFlexItem key={demo.id}>
            <EuiCard
              title={demo.title}
              titleElement="h3"
              titleSize="xs"
              description={demo.description}
              textAlign="left"
              display="subdued"
              data-telemetry-id={getTelemetryId(`sampleApp-demo-${demo.id}`)}
              selectable={{
                onClick: () => onSelect(demo.id),
                isSelected: demo.id === selectedId,
                'data-test-subj': `elasticsearchHomeSampleAppDemo-${demo.id}`,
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
