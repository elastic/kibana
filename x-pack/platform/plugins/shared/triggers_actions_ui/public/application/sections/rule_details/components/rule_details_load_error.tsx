/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiEmptyPrompt } from '@elastic/eui';
import { isHttpFetchError } from '@kbn/core-http-browser';
import { FormattedMessage } from '@kbn/i18n-react';

/** Returns the HTTP status code of a failed request, if any. */
export const getErrorStatusCode = (error: Error): number | undefined =>
  isHttpFetchError(error) ? error.response?.status : undefined;

export interface RuleDetailsLoadErrorProps {
  error: Error;
}

export const RuleDetailsLoadError = ({ error }: RuleDetailsLoadErrorProps) => {
  const statusCode = getErrorStatusCode(error);

  if (statusCode === 403) {
    return (
      <EuiEmptyPrompt
        data-test-subj="ruleDetailsForbiddenPrompt"
        iconType="lock"
        title={
          <h2>
            <FormattedMessage
              id="xpack.triggersActionsUI.sections.ruleDetails.forbiddenTitle"
              defaultMessage="You don't have permission to view this rule"
            />
          </h2>
        }
        body={
          <p>
            <FormattedMessage
              id="xpack.triggersActionsUI.sections.ruleDetails.forbiddenBody"
              defaultMessage="Contact your administrator to get access to this rule type."
            />
          </p>
        }
      />
    );
  }

  if (statusCode === 404) {
    return (
      <EuiEmptyPrompt
        data-test-subj="ruleDetailsNotFoundPrompt"
        iconType="magnify"
        title={
          <h2>
            <FormattedMessage
              id="xpack.triggersActionsUI.sections.ruleDetails.notFoundTitle"
              defaultMessage="Rule not found"
            />
          </h2>
        }
        body={
          <p>
            <FormattedMessage
              id="xpack.triggersActionsUI.sections.ruleDetails.notFoundBody"
              defaultMessage="The rule may have been deleted, or it may belong to a different space."
            />
          </p>
        }
      />
    );
  }

  return (
    <EuiEmptyPrompt
      data-test-subj="ruleDetailsErrorPrompt"
      iconType="error"
      color="danger"
      title={
        <h2>
          <FormattedMessage
            id="xpack.triggersActionsUI.sections.ruleDetails.loadErrorTitle"
            defaultMessage="Unable to load rule"
          />
        </h2>
      }
      body={<p>{error.message}</p>}
    />
  );
};
