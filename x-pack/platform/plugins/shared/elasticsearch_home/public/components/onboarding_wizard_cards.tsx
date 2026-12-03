/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCard, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { useHomeServices, useTelemetryId } from '../context';
import { useHomeAppHref } from '../hooks/use_home_app_href';
import { WIZARDS } from '../wizards/registry';

export const OnboardingWizardCards = () => {
  const { cloud } = useHomeServices();
  const getAppHref = useHomeAppHref();
  const getTelemetryId = useTelemetryId();
  const isServerless = cloud?.isServerlessEnabled === true;

  return (
    <EuiFlexGroup gutterSize="m" data-test-subj="elasticsearchHomeWizardCards">
      {WIZARDS.map(({ card }) => (
        <EuiFlexItem key={card.key}>
          <EuiCard
            title={card.title}
            titleElement="h3"
            titleSize="xs"
            description={card.getDescription(isServerless)}
            textAlign="left"
            display="subdued"
            hasBorder={false}
            href={getAppHref(card.path)}
            data-test-subj={`elasticsearchHomeWizardCard-${card.key}`}
            data-telemetry-id={getTelemetryId(`wizardCard-${card.key}`)}
          />
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
};
