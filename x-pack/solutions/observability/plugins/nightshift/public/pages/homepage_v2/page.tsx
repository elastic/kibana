/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiHorizontalRule, EuiPageTemplate } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { usePageSectionPaddingSize } from '../../hooks/use_is_mobile';
import { ActiveAlertsSection } from './active_alerts/active_alerts_section';
import { AlwaysOnStatus } from './always_on/always_on_status';
import { HOME_SECTION_IDS } from './always_on/turn_on_detection_button';
import { RecentInvestigationsSection } from './recent_investigations/recent_investigations_section';
import { SignificantEventsSection } from './significant_events/significant_events_section';
import { NightshiftSetupChecklist } from './setup/setup_checklist';
import { useEnableDetection } from './always_on/use_enable_detection';

const NO_CONFIGURE_PRIVILEGE_REASON = i18n.translate(
  'xpack.nightshift.homepageV2.noConfigurePrivilegeReason',
  { defaultMessage: 'You need permission to configure nightshift to turn on detection.' }
);

/**
 * The Nightshift homepage (onboarding that grows into the homepage).
 * Served at `/app/nightshift` and `/app/nightshift/homepage-v2`.
 */
export function HomepageV2Page(): React.ReactElement {
  const sectionPaddingSize = usePageSectionPaddingSize();
  const detection = useEnableDetection(NO_CONFIGURE_PRIVILEGE_REASON);

  return (
    <EuiPageTemplate.Section
      component="div"
      color="transparent"
      paddingSize={sectionPaddingSize}
      restrictWidth="1200px"
      data-test-subj="nightshiftHomepageV2Page"
    >
      <AlwaysOnStatus detection={detection} setup={<NightshiftSetupChecklist />} />
      <EuiHorizontalRule margin="xl" />
      <div id={HOME_SECTION_IDS.investigations}>
        <ActiveAlertsSection />
      </div>
      <EuiHorizontalRule margin="xl" />
      <SignificantEventsSection />
      <EuiHorizontalRule margin="xl" />
      <RecentInvestigationsSection />
    </EuiPageTemplate.Section>
  );
}
