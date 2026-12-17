/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import { useHistory } from 'react-router-dom';
import { reactRouterNavigate } from '@kbn/kibana-react-plugin/public';
import { getIndicesFieldDefaults } from '../../../../common/profile_restrictions';
import { isManagedProfile } from '../../../../common/profiles';
import { isDefaultRule } from '../../../../common/rules';
import type { BoostRuleListItem } from '../../../../common/types';
import type { BoostLists } from '../../../api';
import { useBoostSimulation, useProfileFieldAccess } from '../../../api';
import { useSearchBoostServices } from '../../../services_context';
import { LoadErrorState } from '../../page_states';
import { withStorageSizes } from '../../usage';
import { PROFILES_PATH, getRulePath, getRulesListLocation } from '../../../links';
import {
  EDIT_PROFILE_LABEL,
  MANAGED_PROFILE_BADGE,
  PROFILES_TAB_LABEL,
  USED_BY_DEFAULT_RULE_REASONS,
} from '../../../translations';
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
import { ProfileDetailsPage } from './profile_details_page';

const PARENT = { label: PROFILES_TAB_LABEL, path: PROFILES_PATH };

const NO_RULES: BoostRuleListItem[] = [];

export interface ProfileDetailsRouteProps {
  profileName: string;
  /** Left out while loading. */
  lists?: BoostLists;
  canEdit: boolean;
}

export const ProfileDetailsRoute = ({ profileName, lists, canEdit }: ProfileDetailsRouteProps) => {
  const history = useHistory();
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget>();
  const [saveTarget, setSaveTarget] = useState<SaveTarget>();
  const goToProfiles = useLeaveAfterAction(PROFILES_PATH);

  const { http } = useSearchBoostServices();
  const profile = lists?.profiles.find(({ name }) => name === profileName);
  const {
    data: fieldAccess,
    error: fieldAccessError,
    isFetching: isFetchingFieldAccess,
    refetch: refetchFieldAccess,
  } = useProfileFieldAccess(http);
  const indicesDefaults = fieldAccess
    ? getIndicesFieldDefaults(lists?.profiles ?? [], fieldAccess.indices)
    : {};
  const { data: simulation } = useBoostSimulation(http, profile && { profile });
  const rules = useMemo(
    () =>
      lists?.rules
        .filter(({ boost_profile: name }) => name === profileName)
        .map((rule) => ({
          ...rule,
          matches: withStorageSizes(rule.matches, simulation?.storageSizes),
        })) ?? NO_RULES,
    [lists, profileName, simulation]
  );
  const isUsedByDefaultRule = rules.some(isDefaultRule);
  const { headerActions, editAction } = useMemo(() => {
    if (!canEdit || !profile) {
      return {};
    }
    // Elastic-managed profiles can only be duplicated.
    const editableProfile = isManagedProfile(profile) ? undefined : profile;
    const duplicateAction = getDuplicateHeaderAction({
      run: () => setSaveTarget({ kind: 'profile', duplicateOf: profile }),
      testId: 'searchBoostDetailsDuplicateProfile',
    });
    if (!editableProfile) {
      return { headerActions: [duplicateAction] };
    }
    return {
      headerActions: [
        duplicateAction,
        getDeleteHeaderAction({
          run: () => setDeleteTarget({ kind: 'profile', profile: editableProfile }),
          disabledReason: isUsedByDefaultRule
            ? USED_BY_DEFAULT_RULE_REASONS[editableProfile.type]
            : undefined,
          testId: 'searchBoostDetailsDeleteProfile',
        }),
      ],
      editAction: getEditHeaderAction({
        label: EDIT_PROFILE_LABEL,
        run: () => setSaveTarget({ kind: 'profile', profile: editableProfile }),
        testId: 'searchBoostDetailsEditProfile',
      }),
    };
  }, [canEdit, profile, isUsedByDefaultRule]);
  return (
    <>
      <DetailsLayout
        title={profileName}
        parent={PARENT}
        showsHeader={Boolean(profile) || !lists}
        type={profile?.type}
        statusBadge={profile && isManagedProfile(profile) ? MANAGED_PROFILE_BADGE : undefined}
        actions={headerActions}
        primaryAction={editAction}
      >
        {fieldAccessError && !isFetchingFieldAccess ? (
          <LoadErrorState
            message={fieldAccessError.body?.message ?? fieldAccessError.message}
            onRetry={() => refetchFieldAccess()}
          />
        ) : (
          <ProfileDetailsPage
            profile={profile}
            fieldAccess={fieldAccess}
            indicesDefaults={indicesDefaults}
            rules={rules}
            periodSizes={simulation?.periodSizes}
            isLoading={!lists}
            backLinkProps={reactRouterNavigate(history, PROFILES_PATH)}
            getRuleLinkProps={(name) => reactRouterNavigate(history, getRulePath(name))}
            getRulesListLinkProps={(name) =>
              reactRouterNavigate(history, getRulesListLocation(name))
            }
            canEdit={canEdit}
            onCreateRule={() => setSaveTarget({ kind: 'rule', profileName })}
            onEditRule={(rule) => setSaveTarget(getRuleEditTarget(rule))}
            onDuplicateRule={(rule) => setSaveTarget({ kind: 'rule', duplicateOf: rule })}
            onDeleteRule={(rule) => setDeleteTarget({ kind: 'rule', rule })}
          />
        )}
      </DetailsLayout>
      {saveTarget && (
        <SaveFlyout
          target={saveTarget}
          onOpen={setSaveTarget}
          onClose={() => setSaveTarget(undefined)}
        />
      )}
      {deleteTarget && (
        <DeleteConfirmation
          target={deleteTarget}
          onClose={() => setDeleteTarget(undefined)}
          // Deleting one of its rules keeps the profile, so only deleting the profile leaves.
          onDone={deleteTarget.kind === 'profile' ? goToProfiles : undefined}
        />
      )}
    </>
  );
};
