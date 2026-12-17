/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiIllustration,
  EuiPageTemplate,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { detection } from '@elastic/eui-illustrations';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { useKibana } from '../../hooks/use_kibana';
import { useIsMobile, usePageSectionPaddingSize } from '../../hooks/use_is_mobile';
import { ActiveAlertsSection } from './active_alerts/active_alerts_section';
import { CreateAutomationFlyout } from '../automations/flyouts/create_flyout/create_automation_flyout';
import type { AutomationTemplate } from '../automations/templates/automation_templates';
import { AutomationTemplatesView } from '../automations/templates/automation_templates_view';
import { useCanManageAutomations } from '../automations/templates/use_can_manage_automations';

const NO_MANAGE_PRIVILEGE_REASON = i18n.translate(
  'xpack.nightshift.homepageV2.noManagePrivilegeReason',
  { defaultMessage: 'You need the Nightshift manage privilege to create automations.' }
);

interface FlyoutState {
  readonly template: AutomationTemplate | undefined;
}

/**
 * Prototype space for the next Nightshift homepage (onboarding that grows into the homepage).
 * Reachable at `/app/nightshift/homepage-v2`; not linked from navigation.
 */
export function HomepageV2Page(): React.ReactElement {
  const sectionPaddingSize = usePageSectionPaddingSize();
  const isMobile = useIsMobile();
  const { euiTheme } = useEuiTheme();
  const { application } = useKibana().services;
  const { canManage, editDisabledReason } = useCanManageAutomations();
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
      <EuiFlexGroup
        alignItems="center"
        justifyContent="spaceBetween"
        gutterSize="xl"
        responsive={false}
        css={css`
          margin-block-end: ${euiTheme.size.xl};
        `}
      >
        <EuiFlexItem grow>
          <EuiTitle size="l">
            <h1>
              {i18n.translate('xpack.nightshift.homepageV2.title', {
                defaultMessage: 'Automate your investigations',
              })}
            </h1>
          </EuiTitle>
          <EuiSpacer size="s" />
          <EuiText color="subdued">
            <p>
              {i18n.translate('xpack.nightshift.homepageV2.subtitle', {
                defaultMessage:
                  'Teach Nightshift once and let it run for you, so you never do the same job twice.',
              })}
            </p>
          </EuiText>
        </EuiFlexItem>
        {!isMobile && (
          <EuiFlexItem
            grow={false}
            css={css`
              width: 160px;
            `}
          >
            <EuiIllustration type={detection} alt="" />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <AutomationTemplatesView
        disabledReason={editDisabledReason ?? (canManage ? undefined : NO_MANAGE_PRIVILEGE_REASON)}
        onUseTemplate={(selected) => setFlyout({ template: selected })}
      />
      <EuiSpacer size="xl" />
      <ActiveAlertsSection />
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
