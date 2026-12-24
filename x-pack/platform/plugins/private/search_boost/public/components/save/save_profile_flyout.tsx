/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import { EuiFlyout, useGeneratedHtmlId } from '@elastic/eui';
import { isEqual } from 'lodash';
import type {
  IndicesFieldDefaults,
  ProfileFieldAccess,
} from '../../../common/profile_restrictions';
import { getIndicesFieldDefaults } from '../../../common/profile_restrictions';
import type {
  BoostLimitsByType,
  BoostProfile,
  BoostProfileInput,
  BoostRuleListItem,
  BoostRuleMatch,
  ProfileTarget,
} from '../../../common/types';
import {
  useBoostLimits,
  useBoostLists,
  useBoostSimulation,
  useProfileFieldAccess,
} from '../../api';
import { useSearchBoostServices } from '../../services_context';
import { SAVED_AS_NEW_TOAST_TEXT, SAVE_CHANGES_BUTTON_LABEL } from '../../translations';
import { UpdateProfileModal } from '../modals/update_profile_modal';
import { FLYOUT_PADDING_SIZE } from '../profile_flyout/form_layout';
import type { ProfileSaveButton } from '../profile_flyout/profile_flyout';
import { ProfileFlyoutContent } from '../profile_flyout/profile_flyout';
import { toProfileFormValues, toProfileInput } from '../profile_flyout/profile_form_values';
import {
  NAME_TAKEN_ERROR,
  SAVE_AND_CREATE_RULE_BUTTON_LABEL,
  SAVE_BUTTON_LABEL,
  getTitle,
} from '../profile_flyout/translations';
import { getCopyName } from '../copy_name';
import { getUsage, isApplied, withStorageSizes } from '../usage';
import { FlyoutLoadState } from './flyout_load_state';
import { useProfileSave } from './use_save';

interface AppliesTo {
  matches: BoostRuleMatch[];
  storageSizeInBytes?: number;
  targets: ProfileTarget[];
}

/** What the rules using the profile apply to, once they apply to anything. */
const getAppliesTo = (
  profileName: string,
  rules: readonly BoostRuleListItem[],
  storageSizes?: Record<string, number>
): AppliesTo | undefined => {
  const profileRules = rules.filter(({ boost_profile: name }) => name === profileName);
  const matches = withStorageSizes(
    profileRules.flatMap((rule) => rule.matches),
    storageSizes
  );
  const { appliesTo, storageSizeInBytes } = getUsage(matches);
  if (appliesTo === 0) {
    return undefined;
  }
  const targets = profileRules
    .flatMap(({ name: ruleName, matches: ruleMatches }) =>
      ruleMatches.filter(isApplied).map(({ name }) => ({ name, ruleName }))
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  return { matches, storageSizeInBytes, targets };
};

const hasChanges = (
  input: BoostProfileInput,
  profile: BoostProfile,
  limits: BoostLimitsByType,
  fieldAccess: ProfileFieldAccess,
  indicesDefaults: IndicesFieldDefaults
): boolean =>
  !isEqual(
    input,
    toProfileInput(toProfileFormValues(profile, limits, indicesDefaults), fieldAccess)
  );

export interface SaveProfileFlyoutProps {
  /** The profile to edit. Without one, the flyout creates a profile. */
  profile?: BoostProfile;
  /** A profile to copy into a new one, under a suggested name. */
  duplicateOf?: BoostProfile;
  /**
   * Adds "Save and create rule" when creating a profile. Called with the profile's name once it's
   * saved, instead of `onClose`.
   */
  onCreateRule?: (profileName: string) => void;
  onClose: () => void;
}

/** Creates or edits a boost profile, loading what the form needs and saving on its own. */
export const SaveProfileFlyout = ({
  profile,
  duplicateOf,
  onCreateRule,
  onClose,
}: SaveProfileFlyoutProps) => {
  const { http } = useSearchBoostServices();
  const titleId = useGeneratedHtmlId({ prefix: 'searchBoostProfileFlyoutTitle' });
  const limitsQuery = useBoostLimits(http);
  const fieldAccessQuery = useProfileFieldAccess(http);
  const listsQuery = useBoostLists(http);
  const { data: lists } = listsQuery;
  const { data: simulation } = useBoostSimulation(http, profile && { profile });
  const { isSaving, isNameTaken, save } = useProfileSave();
  const isNew = profile === undefined;
  const title = getTitle(profile, duplicateOf);
  const [pendingInput, setPendingInput] = useState<BoostProfileInput>();
  const [newProfileName, setNewProfileName] = useState<string>();
  const indicesDefaults =
    lists && fieldAccessQuery.data
      ? getIndicesFieldDefaults(lists.profiles, fieldAccessQuery.data.indices)
      : undefined;

  const appliesTo = useMemo(
    () =>
      profile && lists
        ? getAppliesTo(profile.name, lists.rules, simulation?.storageSizes)
        : undefined,
    [profile, lists, simulation]
  );

  const saveThen =
    (next: (profileName: string) => void) =>
    async (input: BoostProfileInput): Promise<void> => {
      if (await save(input, { isNew })) {
        next(input.name);
      }
    };

  const saveChanges = async (input: BoostProfileInput): Promise<void> => {
    const { data: limits } = limitsQuery;
    const { data: fieldAccess } = fieldAccessQuery;
    if (
      profile &&
      limits &&
      fieldAccess &&
      indicesDefaults &&
      appliesTo &&
      hasChanges(input, profile, limits, fieldAccess, indicesDefaults)
    ) {
      setPendingInput(input);
      return;
    }
    await saveThen(onClose)(input);
  };

  const saveAsNew = async (input: BoostProfileInput, name: string): Promise<void> => {
    setNewProfileName(name);
    if (await save({ ...input, name }, { isNew: true, successText: SAVED_AS_NEW_TOAST_TEXT })) {
      onClose();
    }
  };

  const saveButtons: ProfileSaveButton[] = isNew
    ? [
        { id: 'save', label: SAVE_BUTTON_LABEL, onSave: saveThen(onClose) },
        ...(onCreateRule
          ? [
              {
                id: 'saveAndCreateRule',
                label: SAVE_AND_CREATE_RULE_BUTTON_LABEL,
                onSave: saveThen(onCreateRule),
              },
            ]
          : []),
      ]
    : [{ id: 'saveChanges', label: SAVE_CHANGES_BUTTON_LABEL, onSave: saveChanges }];

  return (
    <EuiFlyout
      size="m"
      paddingSize={FLYOUT_PADDING_SIZE}
      aria-labelledby={titleId}
      onClose={onClose}
      data-test-subj="searchBoostProfileFlyout"
    >
      {lists && limitsQuery.data && fieldAccessQuery.data && indicesDefaults ? (
        <ProfileFlyoutContent
          title={title}
          titleId={titleId}
          profile={profile}
          duplicateOf={duplicateOf}
          initialName={duplicateOf && getCopyName(duplicateOf.name, lists.profiles)}
          limits={limitsQuery.data}
          fieldAccess={fieldAccessQuery.data}
          indicesDefaults={indicesDefaults}
          matches={appliesTo?.matches}
          storageSizeInBytes={appliesTo?.storageSizeInBytes}
          saveButtons={saveButtons}
          isSaving={isSaving}
          isNameTaken={isNameTaken}
          onClose={onClose}
        />
      ) : (
        <FlyoutLoadState
          title={title}
          titleId={titleId}
          queries={[listsQuery, limitsQuery, fieldAccessQuery]}
        />
      )}
      {profile && lists && appliesTo && pendingInput ? (
        <UpdateProfileModal
          profileName={profile.name}
          type={profile.type}
          targets={appliesTo.targets}
          isSaving={isSaving}
          onCancel={() => setPendingInput(undefined)}
          onSave={() => saveThen(onClose)(pendingInput)}
          saveAsNew={{
            suggestedName: newProfileName ?? getCopyName(profile.name, lists.profiles),
            nameError:
              isNameTaken && newProfileName
                ? { name: newProfileName, message: NAME_TAKEN_ERROR }
                : undefined,
            onSave: (name) => saveAsNew(pendingInput, name),
          }}
        />
      ) : null}
    </EuiFlyout>
  );
};
