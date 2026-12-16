/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isHttpFetchError } from '@kbn/core-http-browser';
import type { DeleteProfileErrorAttributes } from '../../../common/types';
import { deleteProfile, deleteRule } from '../../api';
import type { ActionContext } from '../actions/run_with_toasts';
import { runWithToasts } from '../actions/run_with_toasts';
import { describeRequestError } from '../error_details/describe_request_error';
import type { ErrorToastInput } from '../error_details/show_error_toast';
import {
  BOOST_RULE_COLUMN,
  DELETE_PROFILE_ERROR_TOAST,
  DELETE_RULE_ERROR_TOAST,
  getDeleteProfileAfterRulesErrorDescription,
  getDeleteProfileAfterRulesErrorText,
  getDeleteProfileErrorDescription,
  getDeleteProfileRulesErrorDescription,
  getDeleteProfileRulesErrorText,
  getDeleteProfileUnconfirmedRulesDescription,
  getDeleteProfileUnconfirmedRulesText,
  getDeleteRuleErrorDescription,
  getProfileDeletedToast,
  getRuleDeletedToast,
  UNCONFIRMED_RULE_REASON,
} from '../../translations';

const isDeleteProfileErrorAttributes = (value: unknown): value is DeleteProfileErrorAttributes =>
  typeof value === 'object' &&
  value !== null &&
  'ruleCount' in value &&
  typeof value.ruleCount === 'number' &&
  'failures' in value &&
  Array.isArray(value.failures);

/** How far deleting a profile got before failing, which the server says in the error. */
const getDeleteProfileErrorAttributes = (
  error: Error
): DeleteProfileErrorAttributes | undefined => {
  if (!isHttpFetchError(error)) {
    return undefined;
  }
  const { body } = error;
  if (typeof body !== 'object' || body === null || !('attributes' in body)) {
    return undefined;
  }
  const { attributes } = body;
  return isDeleteProfileErrorAttributes(attributes) ? attributes : undefined;
};

/** Deletes a rule, reporting the result in a toast whose details can try again. */
export const deleteRuleWithToasts = (context: ActionContext, name: string): Promise<void> =>
  runWithToasts(context, {
    run: () => deleteRule(context.services.http, name),
    // What the remaining rules apply to follows once the lists load again.
    updateLists: (lists) => ({
      ...lists,
      rules: lists.rules.filter((rule) => rule.name !== name),
    }),
    successToast: getRuleDeletedToast(name),
    getErrorToast: (error) => ({
      title: DELETE_RULE_ERROR_TOAST,
      details: {
        description: getDeleteRuleErrorDescription(name),
        failures: [describeRequestError(error)],
      },
    }),
  });

const getDeleteProfileErrorToast = (
  name: string,
  error: Error
): Pick<ErrorToastInput, 'text' | 'details'> & { canRetry?: boolean } => {
  const attributes = getDeleteProfileErrorAttributes(error);
  const unconfirmedRuleNames = attributes?.unconfirmedRuleNames ?? [];
  if (unconfirmedRuleNames.length > 0) {
    // Trying again would stop at the same rules; deleting again shows them for confirmation.
    return {
      text: getDeleteProfileUnconfirmedRulesText(name, unconfirmedRuleNames.length),
      details: {
        description: getDeleteProfileUnconfirmedRulesDescription(name, unconfirmedRuleNames.length),
        nameColumn: BOOST_RULE_COLUMN,
        failures: unconfirmedRuleNames.map((ruleName) => ({
          name: ruleName,
          reason: UNCONFIRMED_RULE_REASON,
        })),
      },
      canRetry: false,
    };
  }
  const ruleCount = attributes?.ruleCount ?? 0;
  const failures = attributes?.failures ?? [];
  if (failures.length > 0) {
    const values = { name, ruleCount, failedRuleCount: failures.length };
    return {
      text: getDeleteProfileRulesErrorText(values),
      details: {
        description: getDeleteProfileRulesErrorDescription(values),
        nameColumn: BOOST_RULE_COLUMN,
        failures,
      },
    };
  }
  const profileFailure = [describeRequestError(error)];
  // Only the profile failed, after any rules that used it were deleted.
  return ruleCount > 0
    ? {
        text: getDeleteProfileAfterRulesErrorText(name, ruleCount),
        details: {
          description: getDeleteProfileAfterRulesErrorDescription(name, ruleCount),
          failures: profileFailure,
        },
      }
    : {
        details: { description: getDeleteProfileErrorDescription(name), failures: profileFailure },
      };
};

/**
 * Deletes a profile and the custom rules that use it, reporting the result in a toast. When rules
 * fail to delete, the profile is kept, and the toast's details list the rules.
 */
export const deleteProfileWithToasts = (
  context: ActionContext,
  name: string,
  /** The rules that use the profile, as confirmed. */
  ruleNames: string[]
): Promise<void> =>
  runWithToasts(context, {
    run: () => deleteProfile(context.services.http, name, ruleNames),
    updateLists: ({ profiles, rules }) => ({
      profiles: profiles.filter((profile) => profile.name !== name),
      rules: rules.filter((rule) => rule.boost_profile !== name),
    }),
    successToast: getProfileDeletedToast(name),
    getErrorToast: (error) => ({
      title: DELETE_PROFILE_ERROR_TOAST,
      ...getDeleteProfileErrorToast(name, error),
    }),
  });
