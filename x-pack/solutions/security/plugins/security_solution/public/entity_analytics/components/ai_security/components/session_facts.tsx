/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { EuiFlexGroup, EuiFlexItem, EuiText, EuiTextColor } from '@elastic/eui';
import { ACCOUNT_NOT_REPORTED, NO_TELEMETRY_FOR_PROMPT, PROMPT_NOT_SENT } from '../translations';

/** What a session summary holds for a row or a header, which is everything on this component. */
export interface SessionFactsInput {
  readonly sources: readonly string[];
  readonly requesterEmail?: string;
  readonly firstPrompt?: string;
  readonly models?: readonly string[];
  readonly requests?: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly filesOutside?: number;
  readonly networkDestinations?: number;
}

export const SESSION_FACTS_TEST_IDS = {
  root: 'aiSessionFacts',
  prompt: 'aiSessionFactsPrompt',
  noPrompt: 'aiSessionFactsNoPrompt',
  requester: 'aiSessionFactsRequester',
  model: 'aiSessionFactsModel',
  reach: 'aiSessionFactsReach',
} as const;

const REQUESTS_LABEL = (requests: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessionFacts.requests', {
    defaultMessage: '{requests, plural, one {# request} other {# requests}}',
    values: { requests },
  });
const TOKENS_LABEL = (tokens: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessionFacts.tokens', {
    defaultMessage: '{tokens, number} tokens',
    values: { tokens },
  });
const REACH_LABEL = (files?: number, destinations?: number) =>
  [
    files !== undefined &&
      i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessionFacts.files', {
        defaultMessage:
          '{files, plural, one {# file} other {# files}} outside the working directory',
        values: { files },
      }),
    destinations !== undefined &&
      i18n.translate(
        'xpack.securitySolution.entityAnalytics.aiSecurity.sessionFacts.destinations',
        {
          defaultMessage:
            '{destinations, plural, one {# network destination} other {# network destinations}}',
          values: { destinations },
        }
      ),
  ]
    .filter(Boolean)
    .join(' \u00b7 ');
const ASKED_BY = (email: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessionFacts.askedBy', {
    defaultMessage: 'Asked by {email}',
    values: { email },
  });

/**
 * The session's header, read from its summary alone: who asked, the first prompt, the model use and
 * how far the session reached. A line shows only when the summary holds it, and a prompt the vendor
 * didn't send says so.
 */
export const SessionFacts = ({ facts }: { facts: SessionFactsInput }) => {
  const sawByVendor = facts.sources.some((source) => source !== 'endpoint');
  const tokens =
    facts.inputTokens !== undefined || facts.outputTokens !== undefined
      ? (facts.inputTokens ?? 0) + (facts.outputTokens ?? 0)
      : undefined;
  const model = [
    facts.requests !== undefined && facts.requests > 0 && REQUESTS_LABEL(facts.requests),
    facts.models?.join(', '),
    tokens !== undefined && TOKENS_LABEL(tokens),
  ]
    .filter(Boolean)
    .join(' \u00b7 ');
  const reach = REACH_LABEL(facts.filesOutside, facts.networkDestinations);
  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="xs"
      responsive={false}
      data-test-subj={SESSION_FACTS_TEST_IDS.root}
    >
      <EuiFlexItem grow={false}>
        {facts.firstPrompt ? (
          <EuiText size="xs" data-test-subj={SESSION_FACTS_TEST_IDS.prompt}>
            <EuiTextColor color="subdued">{'\u201C'}</EuiTextColor>
            {facts.firstPrompt}
            <EuiTextColor color="subdued">{'\u201D'}</EuiTextColor>
          </EuiText>
        ) : (
          <EuiText size="xs" color="subdued" data-test-subj={SESSION_FACTS_TEST_IDS.noPrompt}>
            {sawByVendor ? PROMPT_NOT_SENT : NO_TELEMETRY_FOR_PROMPT}
          </EuiText>
        )}
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="xs" color="subdued" data-test-subj={SESSION_FACTS_TEST_IDS.requester}>
          {facts.requesterEmail ? ASKED_BY(facts.requesterEmail) : ACCOUNT_NOT_REPORTED}
        </EuiText>
      </EuiFlexItem>
      {model && (
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued" data-test-subj={SESSION_FACTS_TEST_IDS.model}>
            {model}
          </EuiText>
        </EuiFlexItem>
      )}
      {reach && (
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued" data-test-subj={SESSION_FACTS_TEST_IDS.reach}>
            {reach}
          </EuiText>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};
