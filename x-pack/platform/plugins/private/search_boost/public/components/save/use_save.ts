/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useState } from 'react';
import { useQueryClient } from '@kbn/react-query';
import type { BoostProfileInput, BoostRuleInput } from '../../../common/types';
import { useSearchBoostServices } from '../../services_context';
import type { ProjectDefaultChange, SaveOutcome, SaveProfileOptions } from './save_actions';
import {
  saveProfileWithToasts,
  saveProjectDefaultWithToasts,
  saveRuleWithToasts,
} from './save_actions';

const getRejectedCode = (outcome: SaveOutcome) =>
  outcome.status === 'rejected' ? outcome.attributes.code : undefined;

/** Saves a profile from a flyout, keeping what the flyout shows while and after saving. */
export const useProfileSave = () => {
  const services = useSearchBoostServices();
  const queryClient = useQueryClient();
  const [isSaving, setIsSaving] = useState(false);
  const [isNameTaken, setIsNameTaken] = useState(false);

  /** Resolves with whether the profile was saved. */
  const save = async (
    profile: BoostProfileInput,
    options: SaveProfileOptions
  ): Promise<boolean> => {
    setIsSaving(true);
    setIsNameTaken(false);
    const outcome = await saveProfileWithToasts({ services, queryClient }, profile, options);
    setIsSaving(false);
    setIsNameTaken(getRejectedCode(outcome) === 'name_in_use');
    return outcome.status === 'saved';
  };

  /** For a form that starts over, so it doesn't show what the last one's save found. */
  const resetNameTaken = () => setIsNameTaken(false);

  return { isSaving, isNameTaken, save, resetNameTaken };
};

/** Saves a rule from a flyout, keeping what the flyout shows while and after saving. */
export const useRuleSave = () => {
  const services = useSearchBoostServices();
  const queryClient = useQueryClient();
  const [isSaving, setIsSaving] = useState(false);
  const [isNameTaken, setIsNameTaken] = useState(false);
  const [tiedRuleName, setTiedRuleName] = useState<string>();

  /** Resolves with whether the rule was saved. */
  const save = async (rule: BoostRuleInput, isNew: boolean): Promise<boolean> => {
    setIsSaving(true);
    setIsNameTaken(false);
    setTiedRuleName(undefined);
    const outcome = await saveRuleWithToasts({ services, queryClient }, rule, isNew);
    setIsSaving(false);
    setIsNameTaken(getRejectedCode(outcome) === 'name_in_use');
    setTiedRuleName(outcome.status === 'rejected' ? outcome.attributes.tiedRuleName : undefined);
    return outcome.status === 'saved';
  };

  return { isSaving, isNameTaken, tiedRuleName, save };
};

/** Saves the profile of a default rule from a flyout, keeping whether it's saving. */
export const useProjectDefaultSave = () => {
  const services = useSearchBoostServices();
  const queryClient = useQueryClient();
  const [isSaving, setIsSaving] = useState(false);

  /** Resolves with whether the project default was saved. */
  const save = async (change: ProjectDefaultChange): Promise<boolean> => {
    setIsSaving(true);
    const outcome = await saveProjectDefaultWithToasts({ services, queryClient }, change);
    setIsSaving(false);
    return outcome.status === 'saved';
  };

  return { isSaving, save };
};
