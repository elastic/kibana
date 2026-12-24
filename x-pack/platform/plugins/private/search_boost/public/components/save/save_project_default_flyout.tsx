/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import { EuiFlyout, useGeneratedHtmlId } from '@elastic/eui';
import { getIndicesFieldDefaults } from '../../../common/profile_restrictions';
import { isDefaultRule } from '../../../common/rules';
import type { BoostProfileType } from '../../../common/types';
import {
  useBoostLimits,
  useBoostLists,
  useBoostSimulation,
  useProfileFieldAccess,
} from '../../api';
import { useSearchBoostServices } from '../../services_context';
import type { AppliesToStatus } from '../applies_to_footer/applies_to_footer';
import { FLYOUT_PADDING_SIZE } from '../profile_flyout/form_layout';
import { ProfileFlyoutContent } from '../profile_flyout/profile_flyout';
import {
  CREATE_FOR_DEFAULT_TITLES,
  SAVE_AND_USE_AS_DEFAULT_BUTTON_LABEL,
} from '../profile_flyout/translations';
import { ProjectDefaultFlyoutContent } from '../project_default_flyout/project_default_flyout';
import { DEFAULT_RULE_NOT_FOUND_MESSAGES, TITLES } from '../project_default_flyout/translations';
import { getUsage, withStorageSizes } from '../usage';
import { FlyoutLoadState } from './flyout_load_state';
import { getFormBehindStyles, useProfileForm } from './use_profile_form';
import { useProjectDefaultSave } from './use_save';

export interface SaveProjectDefaultFlyoutProps {
  type: BoostProfileType;
  onClose: () => void;
}

export const SaveProjectDefaultFlyout = ({ type, onClose }: SaveProjectDefaultFlyoutProps) => {
  const { http } = useSearchBoostServices();
  const defaultTitleId = useGeneratedHtmlId({ prefix: 'searchBoostProjectDefaultFlyoutTitle' });
  const profileTitleId = useGeneratedHtmlId({ prefix: 'searchBoostProfileFlyoutTitle' });
  const listsQuery = useBoostLists(http);
  const limitsQuery = useBoostLimits(http);
  const fieldAccessQuery = useProfileFieldAccess(http);
  const defaultSave = useProjectDefaultSave();
  const { profileForm, openProfileForm, closeProfileForm, saveProfile, ...profileSave } =
    useProfileForm();
  const [selectedProfileName, setSelectedProfileName] = useState<string>();

  const { data: lists } = listsQuery;
  const { data: limits } = limitsQuery;
  const { data: fieldAccess } = fieldAccessQuery;
  const rule = lists?.rules.find((item) => item.type === type && isDefaultRule(item));

  // Simulates the default rule with the profile selected in the flyout.
  const {
    data: simulation,
    isPreviousData,
    isLoading,
    isError,
  } = useBoostSimulation(
    http,
    rule && {
      rule: {
        name: rule.name,
        index_pattern: rule.index_pattern,
        boost_profile: selectedProfileName ?? rule.boost_profile,
        priority: rule.priority,
      },
    },
    { keepPreviousData: true }
  );
  const matches = useMemo(
    () => rule && withStorageSizes(rule.matches, simulation?.storageSizes),
    [rule, simulation]
  );
  const usage = matches && getUsage(matches);
  const getSimulationStatus = (): AppliesToStatus | undefined => {
    if (isPreviousData || isLoading) {
      return 'loading';
    }
    return isError ? 'failed' : undefined;
  };
  const showsAppliesTo = usage !== undefined && usage.appliesTo > 0;

  const saveDefault = async (profileName: string) => {
    if (rule && (await defaultSave.save({ type, ruleName: rule.name, profileName }))) {
      onClose();
    }
  };

  return (
    <EuiFlyout
      size="m"
      paddingSize={FLYOUT_PADDING_SIZE}
      aria-labelledby={profileForm ? profileTitleId : defaultTitleId}
      onClose={onClose}
      data-test-subj={`searchBoostProjectDefaultFlyout-${type}`}
    >
      {lists && limits && fieldAccess && rule ? (
        <>
          <div
            css={getFormBehindStyles(!profileForm)}
            data-test-subj="searchBoostProjectDefaultForm"
          >
            <ProjectDefaultFlyoutContent
              titleId={defaultTitleId}
              type={type}
              ruleName={rule.name}
              profiles={lists.profiles}
              selectedProfileName={rule.boost_profile}
              matches={showsAppliesTo ? matches : undefined}
              storageSizeInBytes={showsAppliesTo ? usage.storageSizeInBytes : undefined}
              periodSizes={simulation?.periodSizes}
              simulationStatus={getSimulationStatus()}
              onSelectProfile={setSelectedProfileName}
              isSaving={defaultSave.isSaving}
              onCreateProfile={() => openProfileForm(undefined)}
              onSave={saveDefault}
              onClose={onClose}
            />
          </div>
          {profileForm ? (
            <ProfileFlyoutContent
              titleId={profileTitleId}
              title={CREATE_FOR_DEFAULT_TITLES[type]}
              type={type}
              isTypeFixed
              isTypeInTitle
              limits={limits}
              fieldAccess={fieldAccess}
              indicesDefaults={getIndicesFieldDefaults(lists.profiles, fieldAccess.indices)}
              saveButtons={[
                {
                  id: 'saveAndUseAsDefault',
                  label: SAVE_AND_USE_AS_DEFAULT_BUTTON_LABEL,
                  onSave: saveProfile,
                },
              ]}
              isSaving={profileSave.isSaving}
              isNameTaken={profileSave.isNameTaken}
              onBack={() => closeProfileForm()}
              onClose={onClose}
            />
          ) : null}
        </>
      ) : (
        <FlyoutLoadState
          title={TITLES[type]}
          titleId={defaultTitleId}
          queries={[listsQuery, limitsQuery, fieldAccessQuery]}
          missingMessage={
            lists && limits && fieldAccess ? DEFAULT_RULE_NOT_FOUND_MESSAGES[type] : undefined
          }
        />
      )}
    </EuiFlyout>
  );
};
