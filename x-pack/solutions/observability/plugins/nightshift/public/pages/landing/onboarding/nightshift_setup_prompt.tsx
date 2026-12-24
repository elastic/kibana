/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiButton, EuiCode, EuiLink, EuiText, EuiTitle, useEuiTheme } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type { InvestigatorServiceAccountStatus } from '@kbn/nightshift-investigations-plugin/common';
import { getNightshiftCapabilities, getNightshiftServiceAccountName } from '@kbn/nightshift-shared';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { useKibana } from '../../../hooks/use_kibana';
import { useEnableNightshift } from '../../../data/setup/use_nightshift_setup';
import { IntroBannerVideo } from './intro_banner_video';

/** The accounts, roles and privileges `_enable` grants, until product docs exist. */
export const NIGHTSHIFT_SERVICE_ACCOUNT_PRIVILEGES_HREF =
  'https://github.com/elastic/kibana/blob/main/x-pack/solutions/observability/plugins/nightshift_investigations/README.md#accounts-and-roles';

/**
 * The "Enable Elastic nightshift" step content, shown until the space is set up: the intro video
 * pitches Nightshift above the setup copy, so it goes away with the first step. A single click binds
 * the space to its service accounts and installs the investigation agent, then starts the automatic
 * setup; `onEnabled` runs once the space is enabled. Nightshift runs as its
 * service account, so nothing else works before an admin does it. Enabling requires Nightshift
 * manage, the Manage engines sub-privilege and `manage_security`; everyone else sees why the
 * button is disabled.
 */
export const NightshiftSetupPrompt = ({
  status,
  onEnabled,
}: {
  status: InvestigatorServiceAccountStatus | undefined;
  onEnabled?: () => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const { application } = useKibana().services;
  const { canManage, canManageAndConfigure } = getNightshiftCapabilities(
    application.capabilities.nightshift
  );
  const { enable, isEnabling } = useEnableNightshift();
  // The account is found or created by name; the backend assigns its id on setup.
  const account = getNightshiftServiceAccountName('agent');
  const serviceAccountsOff = status?.serviceAccountsEnabled === false;
  const hasManageSecurity = status?.canModifyBoundWorkflows === true;
  const canEnable = canManageAndConfigure && !serviceAccountsOff && hasManageSecurity;

  const body = serviceAccountsOff ? (
    <p data-test-subj="nightshiftSetupServiceAccountsOff">
      <FormattedMessage
        id="xpack.nightshift.setup.serviceAccountsOffBody"
        defaultMessage="Service accounts are turned off in this deployment. Set {setting} in kibana.yml, then come back to enable Elastic nightshift."
        values={{ setting: <EuiCode>xpack.security.serviceAccounts.enabled: true</EuiCode> }}
      />
    </p>
  ) : canEnable ? (
    <p>
      <FormattedMessage
        id="xpack.nightshift.setup.adminDescription"
        defaultMessage="Grant a {account} account with {privilegesLink}. It investigates and acts on behalf of users in this space — revoke anytime in settings."
        values={{
          account: <EuiCode>{account}</EuiCode>,
          privilegesLink: (
            <EuiLink
              href={NIGHTSHIFT_SERVICE_ACCOUNT_PRIVILEGES_HREF}
              target="_blank"
              external
              css={css`
                white-space: nowrap;
              `}
              data-test-subj="nightshiftSetupPrivilegesLink"
            >
              {i18n.translate('xpack.nightshift.setup.privilegesLink', {
                defaultMessage: 'these privileges',
              })}
            </EuiLink>
          ),
        }}
      />
    </p>
  ) : canManageAndConfigure ? (
    <p data-test-subj="nightshiftSetupAskAdmin">
      <FormattedMessage
        id="xpack.nightshift.setup.askAdminBody"
        defaultMessage="A space administrator with the {privilege} privilege has to enable Elastic nightshift once for this space. Ask them to turn it on."
        values={{ privilege: <EuiCode>manage_security</EuiCode> }}
      />
    </p>
  ) : canManage && hasManageSecurity ? (
    <p data-test-subj="nightshiftSetupAskAdmin">
      {i18n.translate('xpack.nightshift.setup.askEnginesAdminBody', {
        defaultMessage:
          'A space administrator with the nightshift Manage engines privilege has to enable Elastic nightshift once for this space. Ask them to turn it on.',
      })}
    </p>
  ) : canManage ? (
    <p data-test-subj="nightshiftSetupAskAdmin">
      <FormattedMessage
        id="xpack.nightshift.setup.askEnginesAndSecurityAdminBody"
        defaultMessage="A space administrator with the nightshift Manage engines privilege and the {privilege} privilege has to enable Elastic nightshift once for this space. Ask them to turn it on."
        values={{ privilege: <EuiCode>manage_security</EuiCode> }}
      />
    </p>
  ) : (
    <p data-test-subj="nightshiftSetupAskAdmin">
      {i18n.translate('xpack.nightshift.setup.askNightshiftAdminBody', {
        defaultMessage:
          'A nightshift administrator has to enable Elastic nightshift once for this space. Ask them to turn it on.',
      })}
    </p>
  );

  return (
    <div data-test-subj="nightshiftSetupPrompt">
      <div
        css={css`
          position: relative;
          aspect-ratio: 16 / 9;
        `}
      >
        <IntroBannerVideo />
      </div>
      <div
        css={css`
          padding: ${euiTheme.size.xl};
        `}
      >
        <EuiTitle size="s">
          <h2>
            {i18n.translate('xpack.nightshift.setup.introTitle', {
              defaultMessage:
                'Elastic nightshift AI SRE co-worker helps you detect, investigate and resolve problems faster',
            })}
          </h2>
        </EuiTitle>
        <EuiText
          size="s"
          color="subdued"
          css={css`
            margin-top: ${euiTheme.size.s};
          `}
        >
          {body}
        </EuiText>
        <EuiButton
          fill
          iconType={canEnable ? undefined : 'lock'}
          isDisabled={!canEnable}
          isLoading={isEnabling}
          onClick={() => void enable({ onEnabled })}
          css={css`
            margin-top: ${euiTheme.size.l};
          `}
          data-test-subj="nightshiftSetUpServiceAccount"
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.ENABLE_NIGHTSHIFT,
            element: NIGHTSHIFT_EBT_ELEMENTS.ONBOARDING_SETUP_PROMPT,
          })}
        >
          {i18n.translate('xpack.nightshift.setup.enableButton', {
            defaultMessage: 'Enable Elastic nightshift',
          })}
        </EuiButton>
      </div>
    </div>
  );
};
