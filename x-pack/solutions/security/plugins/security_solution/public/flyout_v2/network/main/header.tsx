/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React, { memo, useMemo } from 'react';
import { EuiBadge, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { SecurityPageName } from '@kbn/deeplinks-security';
import { getNetworkDetailsUrl } from '../../../common/components/link_to';
import { SecuritySolutionLinkAnchor } from '../../../common/components/links';
import type { FlowTargetSourceDest } from '../../../../common/search_strategy';
import { FlyoutTitle } from '../../shared/components/flyout_title';
import { FlyoutHeaderActions } from '../../shared/components/flyout_header_actions';
import { encodeIpv6 } from '../../../common/lib/helpers';

export interface HeaderProps {
  /**
   * IP value
   */
  ip: string;
  /**
   * Destination or source information
   */
  flowTarget: FlowTargetSourceDest;
}

const urlParamOverride = { timeline: { isOpen: false } };
const linkTitleCSS = { width: 'fit-content' };

/**
 * Header component for the network details flyout.
 */
export const Header: FC<HeaderProps> = memo(({ ip, flowTarget }: HeaderProps) => {
  const href = useMemo(() => getNetworkDetailsUrl(encodeIpv6(ip), flowTarget), [flowTarget, ip]);

  return (
    <>
      <FlyoutHeaderActions />
      <EuiFlexGroup gutterSize="s" responsive={false} direction="column">
        <EuiFlexItem grow={false}>
          <SecuritySolutionLinkAnchor
            deepLinkId={SecurityPageName.network}
            path={href}
            target={'_blank'}
            external={false}
            css={linkTitleCSS}
            override={urlParamOverride}
          >
            <FlyoutTitle title={ip} isLink data-test-subj="network-details-flyout-header" />
          </SecuritySolutionLinkAnchor>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup
            gutterSize="xs"
            alignItems="center"
            responsive={false}
            data-test-subj="network-details-flyout-badges"
          >
            <EuiFlexItem grow={false}>
              <EuiBadge
                data-test-subj="network-details-flyout-entity-type-badge"
                color="hollow"
                iconType="globe"
              >
                <FormattedMessage
                  id="xpack.securitySolution.flyout.networkDetails.entityTypeBadge"
                  defaultMessage="Network"
                />
              </EuiBadge>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
    </>
  );
});

Header.displayName = 'Header';
