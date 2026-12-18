/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { useKibana } from '../../../hooks/use_kibana';
import { SlackChannelsSection } from '../../settings/components/apps_section';
import { ConnectorsSection } from '../../settings/components/connectors_section';
import { getRequirementName } from './requirement_meta';
import type { AutomationRequirement } from './types';

/** Shows the Settings controls for one tool without leaving the page. */
export const ManageConnectionFlyout = ({
  id,
  onClose,
}: {
  id: AutomationRequirement;
  onClose: () => void;
}): React.ReactElement => {
  const { application } = useKibana().services;
  const { canManageAndConfigure } = getNightshiftCapabilities(application.capabilities.nightshift);
  const titleId = useGeneratedHtmlId();

  return (
    <EuiFlyout
      size="m"
      ownFocus
      onClose={onClose}
      aria-labelledby={titleId}
      data-test-subj={`nightshiftManageConnectionFlyout-${id}`}
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={titleId}>
            {i18n.translate('xpack.nightshift.automations.connections.manageFlyoutTitle', {
              defaultMessage: 'Manage {name}',
              values: { name: getRequirementName(id) },
            })}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {id === 'slack' ? (
          <SlackChannelsSection canEdit={canManageAndConfigure} />
        ) : (
          <ConnectorsSection />
        )}
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};
