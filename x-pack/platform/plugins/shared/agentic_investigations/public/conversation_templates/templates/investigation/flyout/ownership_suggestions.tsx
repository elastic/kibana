/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCallOut,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import { investigationTeams } from '../../../../../common';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import {
  getTeamProvider,
  type OwnershipSuggestion,
} from '../../../../investigations/team_provider';

const queryKey = (conversationId: string, teams: string[], services: string[]) =>
  ['agenticInvestigations', 'ownershipSuggestions', conversationId, teams, services] as const;

const NONE = i18n.translate('xpack.agenticInvestigations.ownershipSuggestions.none', {
  defaultMessage: 'none',
});

const Suggestion = ({
  suggestion,
  onAnswered,
}: {
  suggestion: OwnershipSuggestion;
  onAnswered: () => Promise<unknown>;
}) => {
  const answer = useMutation({
    mutationFn: (accept: boolean) => (accept ? suggestion.accept() : suggestion.keepCurrent()),
    onSuccess: onAnswered,
  });
  const origin = [suggestion.source, suggestion.evidence].filter(Boolean).join(' · ');
  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      responsive={false}
      wrap
      data-test-subj={`investigationOwnershipSuggestion-${suggestion.key}`}
    >
      <EuiFlexItem>
        <EuiText size="s">
          {i18n.translate('xpack.agenticInvestigations.ownershipSuggestions.sentence', {
            defaultMessage: '{subject}: {field} {current} → {suggested}',
            values: {
              subject: suggestion.subject,
              field: suggestion.field,
              current: suggestion.current || NONE,
              suggested: suggestion.suggested,
            },
          })}
        </EuiText>
        {origin ? (
          <EuiText size="xs" color="subdued">
            {origin}
          </EuiText>
        ) : null}
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButton
          size="s"
          isLoading={answer.isLoading}
          onClick={() => answer.mutate(true)}
          data-test-subj="investigationOwnershipAccept"
        >
          {i18n.translate('xpack.agenticInvestigations.ownershipSuggestions.accept', {
            defaultMessage: 'Accept',
          })}
        </EuiButton>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButtonEmpty
          size="s"
          isDisabled={answer.isLoading}
          onClick={() => answer.mutate(false)}
          data-test-subj="investigationOwnershipKeepCurrent"
        >
          {i18n.translate('xpack.agenticInvestigations.ownershipSuggestions.keepCurrent', {
            defaultMessage: 'Keep current',
          })}
        </EuiButtonEmpty>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

/**
 * What the agent (or an import) found about this investigation's teams and services that differs
 * from what is recorded, with Accept and Keep current. Agent Builder cannot put buttons on an agent
 * message, so the agent says it in the chat and the same question is answered here. Left out when
 * there is no provider or nothing is waiting.
 */
export const OwnershipSuggestionsSection: React.FC<{ conversationId: string }> = ({
  conversationId,
}) => {
  const queryClient = useQueryClient();
  const provider = getTeamProvider();
  const { data } = useInvestigation(conversationId);
  const teams = data ? [...new Set([...investigationTeams(data.metadata)])] : [];
  const services = data?.metadata.services ?? [];
  const key = queryKey(conversationId, teams, services);
  const { data: suggestions = [] } = useQuery({
    queryKey: key,
    queryFn: () => provider!.listOwnershipSuggestions!({ teams, services }),
    enabled:
      provider?.listOwnershipSuggestions !== undefined && (teams.length > 0 || services.length > 0),
  });
  if (suggestions.length === 0) {
    return null;
  }
  return (
    <>
      <EuiCallOut
        size="s"
        iconType="questionInCircle"
        title={i18n.translate('xpack.agenticInvestigations.ownershipSuggestions.title', {
          defaultMessage: 'Update the team or service records?',
        })}
        data-test-subj="investigationOwnershipSuggestions"
      >
        {suggestions.map((suggestion) => (
          <Suggestion
            key={suggestion.key}
            suggestion={suggestion}
            onAnswered={() => queryClient.invalidateQueries({ queryKey: key })}
          />
        ))}
      </EuiCallOut>
      <EuiSpacer size="m" />
    </>
  );
};
