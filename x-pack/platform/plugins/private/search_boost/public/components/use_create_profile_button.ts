/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef, useState } from 'react';

/**
 * Opens the profile form from a "Create profile" button, takes the profile it created, and
 * focuses the button again once the form closes.
 */
export const useCreateProfileButton = (
  openProfileForm: () => Promise<string | undefined>,
  onProfileCreated: (profileName: string) => void
) => {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [profileCreationCount, setProfileCreationCount] = useState(0);

  // After the profile form closes, which can hide this content until the next render.
  useEffect(() => {
    if (profileCreationCount > 0) {
      buttonRef.current?.focus();
    }
  }, [profileCreationCount]);

  const createProfile = async () => {
    const createdProfileName = await openProfileForm();
    if (createdProfileName) {
      onProfileCreated(createdProfileName);
    }
    setProfileCreationCount((count) => count + 1);
  };

  return { buttonRef, createProfile };
};
