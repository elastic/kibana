/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import React, { useMemo } from 'react';
import { SecurityPageName } from '@kbn/security-solution-navigation';
import { getHostDetailsUrl } from '../../../../common/components/link_to';
import { SecuritySolutionLinkAnchor } from '../../../../common/components/links';
import { PreferenceFormattedDate } from '../../../../common/components/formatted_date';
import { FlyoutTitle } from '../../../shared/components/flyout_title';
import { FlyoutHeaderActions } from '../../../shared/components/flyout_header_actions';
import type { FirstLastSeenData } from '../../shared/components/observed_entity/types';
import type { IdentityFields } from '../../../shared/utils/document_utils';
import type { RiskSeverity } from '../../../../../common/search_strategy';
import { EntitySourceBadge } from '../../shared/components/entity_source_badge';
import { getResolvedFromRecordCount } from '../../shared/utils/entity_store_group_utils';
import type { EntityStoreRecord } from '../../../shared/hooks/use_entity_from_store';
import { RiskLevelBadge } from '../../shared/components/risk_level_badge';
import { EntityAnalyticsFlyoutCopyLink } from '../../shared/components/entity_analytics_flyout_copy_link';
import { toEntityDescriptorMode } from '../../../shared/url_state/flyout_v2_url_param';
import type { EntityViewMode } from '../../../../../common/entity_analytics/entity_store/resolution_group';
export interface HeaderProps {
  /** Host name displayed as the flyout title. */
  hostName: string;
  /** First/last seen timestamps for the host. */
  lastSeen: FirstLastSeenData;
  /** Entity store entity ID, used for the entity source badge. */
  entityId?: string;
  /** Records resolving to `entityId` (aliases); when known, the "Resolved from N" badge counts them. */
  aliasRecords?: readonly EntityStoreRecord[];
  /** Total number of aliases in the store, so the badge is right when `aliasRecords` is capped. */
  aliasCount?: number;
  /** Key-value map of identity fields used to resolve the host. */
  identityFields?: IdentityFields;
  /** Whether the host exists in the entity store. */
  isEntityInStore?: boolean;
  /** Risk severity level for the host. */
  riskLevel?: RiskSeverity;
  /** Scope id included in the copied Entity Analytics flyout link. */
  scopeId?: string;
  /** Entity-store lookup mode included in the copied Entity Analytics flyout link. */
  mode?: EntityViewMode;
  /** Shows the copy-link button. Set only by the new flyout; the button still hides when the feature flag is off. */
  showEntityAnalyticsCopyLink?: boolean;
}

const linkTitleCSS = { width: 'fit-content' };
const urlParamOverride = { timeline: { isOpen: false } };

/**
 * Header component for the host details flyout.
 */
export const Header = ({
  hostName,
  lastSeen,
  entityId,
  aliasRecords,
  aliasCount,
  identityFields,
  isEntityInStore,
  riskLevel,
  scopeId,
  mode,
  showEntityAnalyticsCopyLink,
}: HeaderProps) => {
  const lastSeenDate = lastSeen?.date;
  const isLoading = lastSeen?.isLoading ?? false;
  const lastSeenDateFormatted = useMemo(
    () => lastSeenDate && new Date(lastSeenDate),
    [lastSeenDate]
  );
  const resolvedFromCount = getResolvedFromRecordCount(aliasRecords, aliasCount);
  return (
    <>
      <FlyoutHeaderActions>
        {showEntityAnalyticsCopyLink && (
          <EntityAnalyticsFlyoutCopyLink
            target={{
              kind: 'host',
              hostName,
              entityId,
              scopeId,
              mode: toEntityDescriptorMode(mode),
            }}
          />
        )}
      </FlyoutHeaderActions>
      <div data-test-subj="host-panel-header">
        <EuiFlexGroup gutterSize="s" responsive={false} direction="column">
          {!isEntityInStore && (
            <EuiFlexItem grow={false}>
              <EuiText size="xs" data-test-subj={'host-panel-header-lastSeen'}>
                {isLoading ? (
                  <EuiSkeletonText
                    lines={1}
                    size="xs"
                    data-test-subj="host-panel-header-lastSeen-loading"
                  />
                ) : (
                  lastSeenDateFormatted && <PreferenceFormattedDate value={lastSeenDateFormatted} />
                )}
                <EuiSpacer size="xs" />
              </EuiText>
            </EuiFlexItem>
          )}
          <EuiFlexItem grow={false}>
            <EuiFlexGroup
              gutterSize="xs"
              responsive={false}
              direction="column"
              alignItems="flexStart"
            >
              <EuiFlexItem grow={false}>
                {isEntityInStore ? (
                  <FlyoutTitle title={hostName} />
                ) : (
                  <SecuritySolutionLinkAnchor
                    deepLinkId={SecurityPageName.hosts}
                    path={getHostDetailsUrl(
                      hostName,
                      undefined,
                      entityId,
                      identityFields && Object.keys(identityFields).length > 0
                        ? identityFields
                        : undefined
                    )}
                    target={'_blank'}
                    external={false}
                    css={linkTitleCSS}
                    override={urlParamOverride}
                  >
                    <FlyoutTitle title={hostName} isLink />
                  </SecuritySolutionLinkAnchor>
                )}
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
          {isLoading ? (
            <EuiFlexItem grow={true}>
              <EuiSkeletonText
                lines={1}
                size="xs"
                data-test-subj="host-panel-header-observed-badge-loading"
              />
            </EuiFlexItem>
          ) : (
            <EuiFlexItem grow={false}>
              <EuiFlexGroup
                gutterSize="xs"
                alignItems="center"
                responsive={false}
                data-test-subj="host-panel-header-badges"
              >
                <EuiFlexItem grow={false}>
                  <EuiBadge
                    data-test-subj="host-panel-header-entity-type-badge"
                    color="hollow"
                    iconType="storage"
                  >
                    <FormattedMessage
                      id="xpack.securitySolution.flyout.entityDetails.host.entityTypeBadge"
                      defaultMessage="Host"
                    />
                  </EuiBadge>
                </EuiFlexItem>
                {isEntityInStore && riskLevel && (
                  <EuiFlexItem grow={false}>
                    <RiskLevelBadge riskLevel={riskLevel} />
                  </EuiFlexItem>
                )}
                <EuiFlexItem grow={false}>
                  <EntitySourceBadge
                    isEntityInStore={!!isEntityInStore}
                    hasLastSeenDate={!!lastSeenDateFormatted}
                    resolvedFromCount={resolvedFromCount}
                    data-test-subj="host-panel-header-observed-badge"
                  />
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      </div>
    </>
  );
};
