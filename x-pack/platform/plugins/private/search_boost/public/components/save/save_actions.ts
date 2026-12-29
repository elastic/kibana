/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isHttpFetchError } from '@kbn/core-http-browser';
import type { QueryClient } from '@kbn/react-query';
import type {
  BoostProfile,
  BoostProfileInput,
  BoostProfileType,
  BoostRuleInput,
  SaveErrorAttributes,
  SaveErrorCode,
} from '../../../common/types';
import type { BoostLists } from '../../api';
import { BOOST_QUERY_KEYS, saveDefaultRuleProfile, saveProfile, saveRule } from '../../api';
import type { SearchBoostServices } from '../../types';
import {
  CREATE_PROFILE_ERROR_TOAST,
  CREATE_RULE_ERROR_TOAST,
  PROJECT_DEFAULT_SAVED_TOASTS,
  SAVED_TOAST_TEXT,
  SAVE_PROJECT_DEFAULT_ERROR_DESCRIPTIONS,
  SAVE_PROJECT_DEFAULT_ERROR_TOAST,
  SAVE_PROFILE_ERROR_TOAST,
  SAVE_RULE_ERROR_TOAST,
  getCreateProfileErrorDescription,
  getCreateRuleErrorDescription,
  getProfileSavedToast,
  getRuleCreatedToast,
  getRuleSavedToast,
  getSaveProfileErrorDescription,
  getSaveRuleErrorDescription,
} from '../../translations';
import { describeRequestError } from '../error_details/describe_request_error';
import { showErrorToast } from '../error_details/show_error_toast';

export interface SaveContext {
  services: SearchBoostServices;
  queryClient: QueryClient;
}

/** How a save went. A rejection the flyout shows on a field comes with its attributes. */
export type SaveOutcome =
  | { status: 'saved' }
  | { status: 'rejected'; attributes: SaveErrorAttributes }
  | { status: 'failed' };

interface SaveOptions {
  run: () => Promise<void>;
  /** Shows the change in the lists right away, without waiting for them to load again. */
  updateLists?: (lists: BoostLists) => BoostLists;
  successToast: string;
  successText?: string;
  errorToast: { title: string; description: string };
}

export type SaveProfileOptions = Pick<SaveOptions, 'successText'> & { isNew: boolean };

const SAVE_ERROR_CODES: readonly SaveErrorCode[] = ['name_in_use', 'priority_tie'];

const isSaveErrorAttributes = (value: unknown): value is SaveErrorAttributes =>
  typeof value === 'object' &&
  value !== null &&
  'code' in value &&
  SAVE_ERROR_CODES.some((code) => code === value.code);

/** The attributes of an error the flyouts show on a field, which the server adds to the response. */
export const getSaveErrorAttributes = (error: unknown): SaveErrorAttributes | undefined => {
  if (!isHttpFetchError(error)) {
    return undefined;
  }
  const { body } = error;
  if (typeof body !== 'object' || body === null || !('attributes' in body)) {
    return undefined;
  }
  const { attributes } = body;
  return isSaveErrorAttributes(attributes) ? attributes : undefined;
};

const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

/**
 * Saves, then reloads everything that shows boost data. Errors that belong on a field come back
 * for the flyout to show; others show in a toast whose details say what went wrong.
 */
const runSave = async (
  { services, queryClient }: SaveContext,
  { run, updateLists, successToast, successText = SAVED_TOAST_TEXT, errorToast }: SaveOptions
): Promise<SaveOutcome> => {
  try {
    await run();
  } catch (error) {
    // What failed may have been changed or deleted meanwhile, which the lists then show.
    queryClient.invalidateQueries({ queryKey: BOOST_QUERY_KEYS.lists });
    const attributes = getSaveErrorAttributes(error);
    if (attributes) {
      return { status: 'rejected', attributes };
    }
    showErrorToast(services, {
      title: errorToast.title,
      details: {
        description: errorToast.description,
        failures: [describeRequestError(toError(error))],
      },
    });
    return { status: 'failed' };
  }
  if (updateLists) {
    queryClient.setQueryData<BoostLists>(
      BOOST_QUERY_KEYS.lists,
      (lists) => lists && updateLists(lists)
    );
  }
  services.notifications.toasts.addSuccess({ title: successToast, text: successText });
  queryClient.invalidateQueries({ queryKey: BOOST_QUERY_KEYS.all });
  return { status: 'saved' };
};

const withProfile = (lists: BoostLists, profile: BoostProfile): BoostLists => ({
  ...lists,
  profiles: lists.profiles.some(({ name }) => name === profile.name)
    ? lists.profiles.map((existing) => (existing.name === profile.name ? profile : existing))
    : [...lists.profiles, profile],
});

/** Creates or edits a profile, reporting the result in a toast unless it belongs on a field. */
export const saveProfileWithToasts = (
  context: SaveContext,
  profile: BoostProfileInput,
  { isNew, successText }: SaveProfileOptions
): Promise<SaveOutcome> => {
  const { name } = profile;
  return runSave(context, {
    run: () => saveProfile(context.services.http, profile, isNew),
    // The rule flyout selects a profile it creates right away, so the profile has to be listed.
    updateLists: (lists) => withProfile(lists, { ...profile, is_builtin: false }),
    successToast: getProfileSavedToast(name),
    successText,
    errorToast: isNew
      ? { title: CREATE_PROFILE_ERROR_TOAST, description: getCreateProfileErrorDescription(name) }
      : { title: SAVE_PROFILE_ERROR_TOAST, description: getSaveProfileErrorDescription(name) },
  });
};

/** Creates or edits a rule, reporting the result in a toast unless it belongs on a field. */
export const saveRuleWithToasts = (
  context: SaveContext,
  rule: BoostRuleInput,
  isNew: boolean
): Promise<SaveOutcome> => {
  const { name } = rule;
  // What the rule applies to follows once the lists load again.
  return runSave(context, {
    run: () => saveRule(context.services.http, rule, isNew),
    successToast: isNew ? getRuleCreatedToast(name) : getRuleSavedToast(name),
    errorToast: isNew
      ? { title: CREATE_RULE_ERROR_TOAST, description: getCreateRuleErrorDescription(name) }
      : { title: SAVE_RULE_ERROR_TOAST, description: getSaveRuleErrorDescription(name) },
  });
};

export interface ProjectDefaultChange {
  type: BoostProfileType;
  /** The default rule of `type`. */
  ruleName: string;
  profileName: string;
}

/** Changes the profile of a project default, reporting the result in a toast. */
export const saveProjectDefaultWithToasts = (
  context: SaveContext,
  { type, ruleName, profileName }: ProjectDefaultChange
): Promise<SaveOutcome> =>
  runSave(context, {
    run: () => saveDefaultRuleProfile(context.services.http, ruleName, profileName),
    // The card and the rules table show the new profile while the lists load again.
    updateLists: (lists) => ({
      ...lists,
      rules: lists.rules.map((rule) =>
        rule.name === ruleName ? { ...rule, boost_profile: profileName } : rule
      ),
    }),
    successToast: PROJECT_DEFAULT_SAVED_TOASTS[type],
    errorToast: {
      title: SAVE_PROJECT_DEFAULT_ERROR_TOAST,
      description: SAVE_PROJECT_DEFAULT_ERROR_DESCRIPTIONS[type],
    },
  });
