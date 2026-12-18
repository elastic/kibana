/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import { EuiHorizontalRule, EuiPageTemplate, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { useKibana } from '../../hooks/use_kibana';
import { usePageSectionPaddingSize } from '../../hooks/use_is_mobile';
import { ActiveAlertsSection } from './active_alerts/active_alerts_section';
import { AlwaysOnStatus } from './always_on/always_on_status';
import { DetectionsSection } from './always_on/detections_section';
import { HOME_SECTION_IDS } from './always_on/turn_on_detection_button';
import { useEnableDetection } from './always_on/use_enable_detection';
import { CreateAutomationFlyout } from '../automations/flyouts/create_flyout/create_automation_flyout';
import type { AutomationTemplate } from '../automations/templates/automation_templates';
import { AutomationTemplatesView } from '../automations/templates/automation_templates_view';
import { useCanManageAutomations } from '../automations/templates/use_can_manage_automations';

const NO_MANAGE_PRIVILEGE_REASON = i18n.translate(
  'xpack.nightshift.homepageV2.noManagePrivilegeReason',
  { defaultMessage: 'You need the Nightshift manage privilege to create automations.' }
);

const NO_CONFIGURE_PRIVILEGE_REASON = i18n.translate(
  'xpack.nightshift.homepageV2.noConfigurePrivilegeReason',
  { defaultMessage: 'You need permission to configure Nightshift to turn on detection.' }
);

const automationsLabels = {
  title: i18n.translate('xpack.nightshift.homepageV2.automations.title', {
    defaultMessage: 'Automations',
  }),
  description: i18n.translate('xpack.nightshift.homepageV2.automations.description', {
    defaultMessage:
      'Teach Nightshift once and it follows up on its own. One click adds a template, and you can edit it anytime.',
  }),
};

interface FlyoutState {
  readonly template: AutomationTemplate | undefined;
}

/**
 * Prototype space for the next Nightshift homepage (onboarding that grows into the homepage).
 * Reachable at `/app/nightshift/homepage-v2`; not linked from navigation.
 */
export function HomepageV2Page(): React.ReactElement {
  const sectionPaddingSize = usePageSectionPaddingSize();
  const { application } = useKibana().services;
  const { canManage, editDisabledReason } = useCanManageAutomations();
  const detection = useEnableDetection(NO_CONFIGURE_PRIVILEGE_REASON);
  const [flyout, setFlyout] = useState<FlyoutState | undefined>();
  const template = flyout?.template;
  const initialValues = useMemo(() => template?.toFormValues(), [template]);

  return (
    <EuiPageTemplate.Section
      component="div"
      color="transparent"
      paddingSize={sectionPaddingSize}
      restrictWidth="1200px"
      data-test-subj="nightshiftHomepageV2Page"
    >
      <AlwaysOnStatus detection={detection} />
      <EuiHorizontalRule margin="xl" />
      <div id={HOME_SECTION_IDS.investigations}>
        <ActiveAlertsSection />
      </div>
      <EuiHorizontalRule margin="xl" />
      <DetectionsSection detection={detection} />
      <EuiHorizontalRule margin="xl" />
      <section id={HOME_SECTION_IDS.automations} data-test-subj="nightshiftHomeAutomations">
        <AutomationTemplatesView
          connectionsPlacement="top"
          header={
            <>
              <EuiTitle size="s">
                <h2>{automationsLabels.title}</h2>
              </EuiTitle>
              <EuiText size="s" color="subdued">
                <p>{automationsLabels.description}</p>
              </EuiText>
              <EuiSpacer size="m" />
            </>
          }
          disabledReason={
            editDisabledReason ?? (canManage ? undefined : NO_MANAGE_PRIVILEGE_REASON)
          }
          onUseTemplate={(selected) => setFlyout({ template: selected })}
        />
      </section>
      {flyout && canManage && (
        <CreateAutomationFlyout
          key={template?.id ?? 'custom'}
          initialValues={initialValues}
          template={template && { title: template.title, requirements: template.requirements }}
          onClose={() => setFlyout(undefined)}
          onCreated={(createdId) => {
            setFlyout(undefined);
            application.navigateToApp(NIGHTSHIFT_APP_ID, {
              path: `/automations/${createdId}`,
            });
          }}
        />
      )}
    </EuiPageTemplate.Section>
  );
}
