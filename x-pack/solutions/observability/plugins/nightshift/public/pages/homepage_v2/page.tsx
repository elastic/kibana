/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiPageTemplate, EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { usePageSectionPaddingSize } from '../../hooks/use_is_mobile';
import { ActiveAlertsSection } from './active_alerts/active_alerts_section';

/**
 * Prototype space for the next Nightshift homepage (onboarding that grows into the homepage).
 * Reachable at `/app/nightshift/homepage-v2`; not linked from navigation.
 */
export function HomepageV2Page(): React.ReactElement {
  const sectionPaddingSize = usePageSectionPaddingSize();

  return (
    <EuiPageTemplate.Section
      component="div"
      color="transparent"
      paddingSize={sectionPaddingSize}
      restrictWidth="1200px"
      data-test-subj="nightshiftHomepageV2Page"
    >
      <EuiText>
        <h1>
          {i18n.translate('xpack.nightshift.homepageV2.title', {
            defaultMessage: 'Homepage v2',
          })}
        </h1>
      </EuiText>
      <EuiSpacer size="l" />
      <ActiveAlertsSection />
    </EuiPageTemplate.Section>
  );
}
