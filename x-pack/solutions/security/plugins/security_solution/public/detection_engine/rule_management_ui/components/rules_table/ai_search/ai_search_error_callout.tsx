/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer } from '@elastic/eui';
import { KbnWarningCallout } from '@kbn/ui-callout';
import type {
  RuleAiSearchErrorReason,
  RuleAiSearchErrorResponse,
} from '../../../../../../common/detection_engine/rule_management/ai_search';
import * as i18n from './translations';

export interface RuleAiSearchErrorInfo {
  reason?: RuleAiSearchErrorReason;
  message: string;
}

const isRuleAiSearchErrorResponse = (body: unknown): body is RuleAiSearchErrorResponse =>
  typeof body === 'object' &&
  body !== null &&
  typeof (body as RuleAiSearchErrorResponse).reason === 'string' &&
  typeof (body as RuleAiSearchErrorResponse).message === 'string';

/** Reads the reason from the error response of an AI search, when the server sent one. */
export const getRuleAiSearchErrorInfo = (error: Error): RuleAiSearchErrorInfo => {
  const body = (error as Error & { body?: unknown }).body;
  return isRuleAiSearchErrorResponse(body)
    ? { reason: body.reason, message: body.message }
    : { message: error.message };
};

interface AiSearchErrorCalloutProps {
  error: RuleAiSearchErrorInfo;
  onSearchWithoutAi: () => void;
}

export const AiSearchErrorCallout = ({ error, onSearchWithoutAi }: AiSearchErrorCalloutProps) => (
  <>
    <EuiSpacer size="m" />
    <KbnWarningCallout
      announceOnMount={false}
      title={i18n.SEARCH_ERROR_TITLE}
      text={
        <p data-test-subj="rulesTableAiSearchErrorReason">
          {error.reason ? i18n.SEARCH_ERROR_REASON(error.reason) : error.message}
        </p>
      }
      actionProps={{
        primary: {
          children: i18n.SEARCH_WITHOUT_AI_BUTTON,
          onClick: onSearchWithoutAi,
          'data-test-subj': 'rulesTableAiSearchErrorSearchWithoutAi',
        },
      }}
      data-test-subj="rulesTableAiSearchError"
    />
    <EuiSpacer size="m" />
  </>
);
