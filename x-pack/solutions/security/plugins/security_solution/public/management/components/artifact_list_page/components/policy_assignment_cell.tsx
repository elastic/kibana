/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo } from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import type { ExceptionListItemSchema } from '@kbn/securitysolution-io-ts-list-types';
import {
  getPolicyIdsFromArtifact,
  isArtifactGlobal,
} from '../../../../../common/endpoint/service/artifacts';
import { useUserPrivileges } from '../../../../common/components/user_privileges';
import { WithContextMenu } from '../../artifact_entry_card/components/effect_scope';
import {
  GLOBAL_EFFECT_SCOPE,
  POLICY_DETAILS_NOT_ACCESSIBLE_IN_ACTIVE_SPACE,
  POLICY_EFFECT_SCOPE,
} from '../../artifact_entry_card/components/translations';
import type { MenuItemPropsByPolicyId } from '../../artifact_entry_card';
import type { ContextMenuItemNavByRouterProps } from '../../context_menu_with_router_support';
import { useTestIdGenerator } from '../../../hooks/use_test_id_generator';
import type { artifactListPageLabels } from '../translations';

export interface PolicyAssignmentCellProps {
  item: ExceptionListItemSchema;
  policies?: MenuItemPropsByPolicyId;
  loadingPoliciesList?: boolean;
  labels: typeof artifactListPageLabels;
  'data-test-subj'?: string;
}

export const PolicyAssignmentCell = memo<PolicyAssignmentCellProps>(
  ({ item, policies, loadingPoliciesList = false, labels, 'data-test-subj': dataTestSubj }) => {
    const getTestId = useTestIdGenerator(dataTestSubj);

    if (isArtifactGlobal(item)) {
      return (
        <EuiText size="s" data-test-subj={getTestId('global')}>
          {GLOBAL_EFFECT_SCOPE}
        </EuiText>
      );
    }

    return (
      <PolicyAssignmentCellWithAssignedPolicies
        item={item}
        policies={policies}
        loadingPoliciesList={loadingPoliciesList}
        labels={labels}
        data-test-subj={dataTestSubj}
      />
    );
  }
);
PolicyAssignmentCell.displayName = 'PolicyAssignmentCell';

export const PolicyAssignmentCellWithAssignedPolicies = memo<PolicyAssignmentCellProps>(
  ({ item, policies, loadingPoliciesList = false, labels, 'data-test-subj': dataTestSubj }) => {
    const getTestId = useTestIdGenerator(dataTestSubj);
    const { euiTheme } = useEuiTheme();
    const { canReadPolicyManagement } = useUserPrivileges().endpointPrivileges;

    const policyNavLinks = useMemo<ContextMenuItemNavByRouterProps[]>(() => {
      return getPolicyIdsFromArtifact(item).map((id) => {
        return policies?.[id] ?? { children: id };
      });
    }, [item, policies]);

    const firstPolicy = policyNavLinks[0];

    if (firstPolicy === undefined) {
      return (
        <EuiText size="s" data-test-subj={getTestId('none')}>
          {POLICY_EFFECT_SCOPE(0)}
        </EuiText>
      );
    }

    const additionalCount = policyNavLinks.length - 1;
    const isFirstPolicyClickable = Boolean(canReadPolicyManagement && firstPolicy.href);
    const isFirstPolicyAccessible = loadingPoliciesList || Boolean(firstPolicy.href);

    return (
      <EuiFlexGroup
        responsive={false}
        gutterSize="s"
        alignItems="center"
        wrap={false}
        data-test-subj={dataTestSubj}
      >
        <EuiFlexItem grow={false} className="eui-textTruncate">
          <EuiToolTip
            title={isFirstPolicyAccessible ? undefined : firstPolicy.children}
            content={
              isFirstPolicyAccessible
                ? firstPolicy.children
                : POLICY_DETAILS_NOT_ACCESSIBLE_IN_ACTIVE_SPACE
            }
            anchorClassName="eui-textTruncate"
          >
            {isFirstPolicyClickable ? (
              <EuiLink
                href={firstPolicy.href}
                target={firstPolicy.target}
                className="eui-textTruncate"
                data-test-subj={getTestId('firstPolicy')}
              >
                {firstPolicy.children}
              </EuiLink>
            ) : (
              <EuiText
                size="s"
                color={isFirstPolicyAccessible ? undefined : euiTheme.colors.textDisabled}
                className="eui-textTruncate"
                tabIndex={0}
                data-test-subj={getTestId('firstPolicy')}
              >
                {firstPolicy.children}
              </EuiText>
            )}
          </EuiToolTip>
        </EuiFlexItem>

        {additionalCount > 0 && (
          <EuiFlexItem grow={false}>
            <WithContextMenu
              policies={policyNavLinks}
              loadingPoliciesList={loadingPoliciesList}
              canReadPolicies={canReadPolicyManagement}
              data-test-subj={getTestId('popupMenu')}
            >
              <EuiBadge
                color="hollow"
                onClick={() => undefined}
                onClickAriaLabel={labels.getTablePolicyAssignmentAdditionalCountAriaLabel(
                  additionalCount
                )}
                data-test-subj={getTestId('additionalCount')}
              >
                {labels.getTablePolicyAssignmentAdditionalCountLabel(additionalCount)}
              </EuiBadge>
            </WithContextMenu>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    );
  }
);
PolicyAssignmentCellWithAssignedPolicies.displayName = 'PolicyAssignmentCellWithAssignedPolicies';
