/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiFlyout, useGeneratedHtmlId } from '@elastic/eui';
import { css } from '@emotion/react';
import type { BoostRule } from '../../../common/types';
import { useBoostLimits, useBoostLists, useBoostTargets } from '../../api';
import { useSearchBoostServices } from '../../services_context';
import { FLYOUT_PADDING_SIZE } from '../profile_flyout/form_layout';
import type { BoostProfileInput } from '../profile_flyout/profile_flyout';
import { ProfileFlyoutContent } from '../profile_flyout/profile_flyout';
import {
  SAVE_AND_USE_IN_RULE_BUTTON_LABEL,
  getCreateForRuleTitle,
} from '../profile_flyout/translations';
import type { BoostRuleInput, CreateProfileForRuleContext } from '../rule_flyout/rule_flyout';
import { RuleFlyoutContent } from '../rule_flyout/rule_flyout';
import { CREATE_TITLE, getEditTitle } from '../rule_flyout/translations';
import { FlyoutLoadState } from './flyout_load_state';
import { useProfileSave, useRuleSave } from './use_save';

interface ProfileForm {
  context: CreateProfileForRuleContext;
  /** Answers the rule form with the name of the profile created, if any. */
  resolve: (profileName: string | undefined) => void;
}

// The rule form stays mounted behind the profile form, so it keeps what was entered. Without a
// box of its own while shown, its header, body, and footer lay out in the flyout as usual.
const getRuleFormStyles = (isShown: boolean) => css`
  display: ${isShown ? 'contents' : 'none'};
`;

export interface SaveRuleFlyoutProps {
  /** The rule to edit. Without one, the flyout creates a rule. */
  rule?: BoostRule;
  /** The profile a new rule starts with. */
  initialProfileName?: string;
  onClose: () => void;
}

/**
 * Creates or edits a boost rule, loading what the form needs and saving on its own. "Create
 * profile" shows the profile form in its place, which returns to the rule with the new profile.
 */
export const SaveRuleFlyout = ({ rule, initialProfileName, onClose }: SaveRuleFlyoutProps) => {
  const { http } = useSearchBoostServices();
  const ruleTitleId = useGeneratedHtmlId({ prefix: 'searchBoostRuleFlyoutTitle' });
  const profileTitleId = useGeneratedHtmlId({ prefix: 'searchBoostProfileFlyoutTitle' });
  const listsQuery = useBoostLists(http);
  const targetsQuery = useBoostTargets(http);
  const limitsQuery = useBoostLimits(http);
  const ruleSave = useRuleSave();
  const profileSave = useProfileSave();
  const [profileForm, setProfileForm] = useState<ProfileForm>();

  const { data: lists } = listsQuery;
  const { data: targets } = targetsQuery;
  const { data: limits } = limitsQuery;

  const openProfileForm = (context: CreateProfileForRuleContext) => {
    // The form starts empty, so it shouldn't show that the name of the last one was taken.
    profileSave.resetNameTaken();
    return new Promise<string | undefined>((resolve) => setProfileForm({ context, resolve }));
  };

  const closeProfileForm = (profileName?: string) => {
    profileForm?.resolve(profileName);
    setProfileForm(undefined);
  };

  const saveRule = async (input: BoostRuleInput) => {
    if (await ruleSave.save(input, rule === undefined)) {
      onClose();
    }
  };

  const saveProfile = async (input: BoostProfileInput) => {
    if (await profileSave.save(input, true)) {
      closeProfileForm(input.name);
    }
  };

  return (
    <EuiFlyout
      size="m"
      paddingSize={FLYOUT_PADDING_SIZE}
      aria-labelledby={profileForm ? profileTitleId : ruleTitleId}
      onClose={onClose}
      data-test-subj="searchBoostRuleFlyout"
    >
      {lists && targets && limits ? (
        <>
          <div css={getRuleFormStyles(!profileForm)} data-test-subj="searchBoostRuleFlyoutForm">
            <RuleFlyoutContent
              titleId={ruleTitleId}
              rule={rule}
              initialProfileName={initialProfileName}
              profiles={lists.profiles}
              rules={lists.rules}
              targets={targets}
              isSaving={ruleSave.isSaving}
              isNameTaken={ruleSave.isNameTaken}
              tiedRuleName={ruleSave.tiedRuleName}
              onCreateProfile={openProfileForm}
              onSave={saveRule}
              onClose={onClose}
            />
          </div>
          {profileForm ? (
            <ProfileFlyoutContent
              titleId={profileTitleId}
              title={getCreateForRuleTitle(profileForm.context.ruleName)}
              type={profileForm.context.type}
              isTypeFixed={profileForm.context.isRuleTypeLocked}
              limits={limits}
              saveButtons={[
                {
                  id: 'saveAndUse',
                  label: SAVE_AND_USE_IN_RULE_BUTTON_LABEL,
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
          title={rule ? getEditTitle(rule.name) : CREATE_TITLE}
          titleId={ruleTitleId}
          queries={[listsQuery, targetsQuery, limitsQuery]}
        />
      )}
    </EuiFlyout>
  );
};
