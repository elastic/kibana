/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiFlyout, useGeneratedHtmlId } from '@elastic/eui';
import type {
  BoostProfile,
  BoostProfileInput,
  BoostRuleListItem,
  BoostRuleMatch,
} from '../../../common/types';
import { useBoostLimits, useBoostLists, useBoostSimulation } from '../../api';
import { useSearchBoostServices } from '../../services_context';
import { SAVE_CHANGES_BUTTON_LABEL } from '../../translations';
import { FLYOUT_PADDING_SIZE } from '../profile_flyout/form_layout';
import type { ProfileSaveButton } from '../profile_flyout/profile_flyout';
import { ProfileFlyoutContent } from '../profile_flyout/profile_flyout';
import {
  SAVE_AND_CREATE_RULE_BUTTON_LABEL,
  SAVE_BUTTON_LABEL,
  getTitle,
} from '../profile_flyout/translations';
import { getCopyName } from '../copy_name';
import { getUsage, withStorageSizes } from '../usage';
import { FlyoutLoadState } from './flyout_load_state';
import { useProfileSave } from './use_save';

interface AppliesTo {
  matches: BoostRuleMatch[];
  storageSizeInBytes?: number;
}

/** What the rules using the profile apply to, once they apply to anything. */
const getAppliesTo = (
  profileName: string,
  rules: readonly BoostRuleListItem[],
  storageSizes?: Record<string, number>
): AppliesTo | undefined => {
  const matches = withStorageSizes(
    rules.filter(({ boost_profile: name }) => name === profileName).flatMap((rule) => rule.matches),
    storageSizes
  );
  const { appliesTo, storageSizeInBytes } = getUsage(matches);
  return appliesTo > 0 ? { matches, storageSizeInBytes } : undefined;
};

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
  const listsQuery = useBoostLists(http);
  const { data: lists } = listsQuery;
  const { data: simulation } = useBoostSimulation(http, profile && { profile });
  const { isSaving, isNameTaken, save } = useProfileSave();
  const isNew = profile === undefined;
  const title = getTitle(profile, duplicateOf);
  // A duplicate's suggested name skips the names in use, so it waits for the lists.
  const needsLists = duplicateOf !== undefined;
  const queries = needsLists ? [limitsQuery, listsQuery] : [limitsQuery];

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
      if (await save(input, isNew)) {
        next(input.name);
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
    : [{ id: 'saveChanges', label: SAVE_CHANGES_BUTTON_LABEL, onSave: saveThen(onClose) }];

  return (
    <EuiFlyout
      size="m"
      paddingSize={FLYOUT_PADDING_SIZE}
      aria-labelledby={titleId}
      onClose={onClose}
      data-test-subj="searchBoostProfileFlyout"
    >
      {limitsQuery.data && (!needsLists || lists) ? (
        <ProfileFlyoutContent
          title={title}
          titleId={titleId}
          profile={profile}
          duplicateOf={duplicateOf}
          initialName={duplicateOf && lists && getCopyName(duplicateOf.name, lists.profiles)}
          limits={limitsQuery.data}
          matches={appliesTo?.matches}
          storageSizeInBytes={appliesTo?.storageSizeInBytes}
          saveButtons={saveButtons}
          isSaving={isSaving}
          isNameTaken={isNameTaken}
          onClose={onClose}
        />
      ) : (
        <FlyoutLoadState title={title} titleId={titleId} queries={queries} />
      )}
    </EuiFlyout>
  );
};
