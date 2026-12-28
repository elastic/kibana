/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import { useHistory } from 'react-router-dom';
import type { IndexManagementLocatorParams } from '@kbn/index-management-shared-types';
import { reactRouterNavigate } from '@kbn/kibana-react-plugin/public';
import { getRouterLinkProps } from '@kbn/router-utils';
import { isDefaultRule } from '../../../../common/rules';
import type { BoostLists } from '../../../api';
import { useBoostSimulation } from '../../../api';
import { useSearchBoostServices } from '../../../services_context';
import { withStorageSizes } from '../../usage';
import { RULES_PATH, getProfilePath, getRulePath } from '../../../links';
import type { IndexManagementServices, LinkProps } from '../../../types';
import { DEFAULT_RULE_BADGE, EDIT_RULE_LABEL, RULES_TAB_LABEL } from '../../../translations';
import type { DeleteTarget } from '../../delete/delete_confirmation';
import { DeleteConfirmation } from '../../delete/delete_confirmation';
import type { SaveTarget } from '../../save/save_flyout';
import { SaveFlyout, getRuleEditTarget } from '../../save/save_flyout';
import {
  DetailsLayout,
  getDeleteHeaderAction,
  getDuplicateHeaderAction,
  getEditHeaderAction,
} from '../details_layout';
import { useLeaveAfterAction } from '../use_leave_after_action';
import { RuleDetailsPage } from './rule_details_page';

const PARENT = { label: RULES_TAB_LABEL, path: RULES_PATH };

const toLinkProps = (href: string, onClick: () => void): LinkProps => ({
  href,
  onClick: getRouterLinkProps({ href, onClick }).onClick,
});

export interface RuleDetailsRouteProps {
  ruleName: string;
  /** Left out while loading. */
  lists?: BoostLists;
  onReload: () => void;
  /** Whether the user can create, edit, and delete profiles and rules. */
  canEdit: boolean;
  indexManagement?: IndexManagementServices;
}

export const RuleDetailsRoute = ({
  ruleName,
  lists,
  onReload,
  canEdit,
  indexManagement,
}: RuleDetailsRouteProps) => {
  const history = useHistory();
  const [flyoutDataStreamName, setFlyoutDataStreamName] = useState<string>();
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget>();
  const [saveTarget, setSaveTarget] = useState<SaveTarget>();
  const goToRules = useLeaveAfterAction(RULES_PATH);

  const { http } = useSearchBoostServices();
  const listedRule = lists?.rules.find(({ name }) => name === ruleName);
  const { data: simulation, refetch: refetchSimulation } = useBoostSimulation(
    http,
    listedRule && {
      rule: {
        name: listedRule.name,
        index_pattern: listedRule.index_pattern,
        boost_profile: listedRule.boost_profile,
        priority: listedRule.priority,
      },
    }
  );
  const rule = useMemo(
    () =>
      listedRule && {
        ...listedRule,
        matches: withStorageSizes(listedRule.matches, simulation?.storageSizes),
      },
    [listedRule, simulation]
  );
  const customRule = canEdit && rule && !isDefaultRule(rule) ? rule : undefined;
  // Default rules can't be duplicated: a second one would match everything, as the first does.
  const headerActions = useMemo(
    () =>
      customRule
        ? [
            getDuplicateHeaderAction({
              run: () => setSaveTarget({ kind: 'rule', duplicateOf: customRule }),
              testId: 'searchBoostDetailsDuplicateRule',
            }),
            getDeleteHeaderAction({
              run: () => setDeleteTarget({ kind: 'rule', rule: customRule }),
              testId: 'searchBoostDetailsDeleteRule',
            }),
          ]
        : undefined,
    [customRule]
  );
  const editAction = useMemo(() => {
    if (!canEdit || !rule) {
      return undefined;
    }
    const target = getRuleEditTarget(rule);
    return getEditHeaderAction({
      label: EDIT_RULE_LABEL,
      run: () => setSaveTarget(target),
      testId: 'searchBoostDetailsEditRule',
    });
  }, [canEdit, rule]);
  const profile = rule && lists?.profiles.find(({ name }) => name === rule.boost_profile);

  const getMatchLinkProps = (name: string): LinkProps | undefined => {
    if (!indexManagement) {
      return undefined;
    }
    const { locator } = indexManagement;
    if (rule?.type === 'data_streams') {
      const params: IndexManagementLocatorParams = {
        page: 'data_streams_details',
        dataStreamName: name,
      };
      return toLinkProps(locator.getRedirectUrl(params), () => setFlyoutDataStreamName(name));
    }
    const params: IndexManagementLocatorParams = { page: 'index_details', indexName: name };
    return toLinkProps(locator.getRedirectUrl(params), () => locator.navigateSync(params));
  };

  return (
    <>
      <DetailsLayout
        title={ruleName}
        parent={PARENT}
        showsHeader={Boolean(rule) || !lists}
        type={rule?.type}
        statusBadge={rule && isDefaultRule(rule) ? DEFAULT_RULE_BADGE : undefined}
        actions={headerActions}
        primaryAction={editAction}
      >
        <RuleDetailsPage
          rule={rule}
          profile={profile}
          periodSizes={simulation?.periodSizes}
          isLoading={!lists}
          backLinkProps={reactRouterNavigate(history, RULES_PATH)}
          getProfileLinkProps={(name) => reactRouterNavigate(history, getProfilePath(name))}
          getRuleLinkProps={(name) => reactRouterNavigate(history, getRulePath(name))}
          getMatchLinkProps={getMatchLinkProps}
          isOutrankingComputed
        />
      </DetailsLayout>
      {indexManagement && flyoutDataStreamName && (
        <indexManagement.DataStreamFlyout
          datastreamName={flyoutDataStreamName}
          onClose={(shouldReload) => {
            setFlyoutDataStreamName(undefined);
            if (shouldReload) {
              onReload();
              refetchSimulation();
            }
          }}
        />
      )}
      {deleteTarget && (
        <DeleteConfirmation
          target={deleteTarget}
          onClose={() => setDeleteTarget(undefined)}
          onDone={goToRules}
        />
      )}
      {saveTarget && (
        <SaveFlyout
          target={saveTarget}
          onOpen={setSaveTarget}
          onClose={() => setSaveTarget(undefined)}
        />
      )}
    </>
  );
};
