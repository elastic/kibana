/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useState } from 'react';
import type { EuiFlyoutMenuProps } from '@elastic/eui';
import { css } from '@emotion/react';
import type { BoostProfileInput } from '../../../common/types';
import { useProfileSave } from './use_save';

interface ProfileForm<Context> {
  context: Context;
  /** Answers the form behind with the name of the profile created, if any. */
  resolve: (profileName: string | undefined) => void;
}

// The form behind stays mounted, so it keeps what was entered. Without a box of its own while
// shown, its header, body, and footer lay out in the flyout as usual.
export const getFormBehindStyles = (isShown: boolean) => css`
  display: ${isShown ? 'contents' : 'none'};
`;

/**
 * Shows the profile form in place of another form of the flyout, which then gets the name of the
 * profile created.
 */
export const useProfileForm = <Context = undefined>() => {
  const { isSaving, isNameTaken, save, resetNameTaken } = useProfileSave();
  const [profileForm, setProfileForm] = useState<ProfileForm<Context>>();

  const openProfileForm = (context: Context) => {
    // The form starts empty, so it shouldn't show that the name of the last one was taken.
    resetNameTaken();
    return new Promise<string | undefined>((resolve) => setProfileForm({ context, resolve }));
  };

  const closeProfileForm = (profileName?: string) => {
    profileForm?.resolve(profileName);
    setProfileForm(undefined);
  };

  const saveProfile = async (input: BoostProfileInput) => {
    if (await save(input, { isNew: true })) {
      closeProfileForm(input.name);
    }
  };

  // The flyout menu shows the back button while the profile form is open.
  const flyoutMenuProps: EuiFlyoutMenuProps | undefined = profileForm && {
    showBackButton: true,
    backButtonProps: {
      onClick: () => {
        if (!isSaving) {
          closeProfileForm();
        }
      },
      'data-test-subj': 'searchBoostProfileFlyoutBack',
    },
  };

  return {
    profileForm,
    openProfileForm,
    saveProfile,
    isSaving,
    isNameTaken,
    flyoutMenuProps,
  };
};
