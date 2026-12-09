/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useRef, useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import { investigationTeams } from '../../../../../common';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import {
  getTeamProvider,
  type OwnershipSuggestion,
} from '../../../../investigations/team_provider';

const VISIBLE_COUNT = 3;
const URL_PATTERN = /https?:\/\/\S+/;

const queryKey = (conversationId: string, teams: string[], services: string[]) =>
  ['agenticInvestigations', 'ownershipSuggestions', conversationId, teams, services] as const;

type Answer = 'accepted' | 'kept';

/** The evidence is free text that may carry a link: split it so the URL is never printed. */
const splitEvidence = (evidence?: string): { label: string; url?: string } => {
  if (!evidence) {
    return { label: '' };
  }
  const url = evidence.match(URL_PATTERN)?.[0].replace(/[).,;]+$/, '');
  const label = evidence
    .replace(URL_PATTERN, '')
    .replace(/[\s·:\-–—]+$/, '')
    .trim();
  return { label, url };
};

const labelFromUrl = (url: string): string => {
  try {
    const { hostname, pathname } = new URL(url);
    const github = pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/[^/]+\/(.+)$/);
    if (hostname.endsWith('github.com') && github) {
      const file = github[3].split('/').pop();
      return i18n.translate('xpack.agenticInvestigations.ownershipSuggestions.githubLabel', {
        defaultMessage: 'GitHub repo {repo} · {file}',
        values: { repo: `${github[1]}/${github[2]}`, file },
      });
    }
    return hostname;
  } catch {
    return url;
  }
};

const isGithub = (url?: string, source?: string) =>
  /github/i.test(url ?? '') || /github/i.test(source ?? '');

const SourceLine = ({ suggestion }: { suggestion: OwnershipSuggestion }) => {
  const { label, url } = splitEvidence(suggestion.evidence);
  const text = label || (url ? labelFromUrl(url) : '');
  if (!suggestion.source && !text) {
    return null;
  }
  return (
    <EuiFlexGroup
      gutterSize="xs"
      alignItems="center"
      responsive={false}
      wrap={false}
      data-test-subj="investigationOwnershipSource"
    >
      <EuiFlexItem grow={false}>
        <EuiIcon
          type={isGithub(url, suggestion.source) ? 'logoGithub' : 'link'}
          size="s"
          aria-hidden
        />
      </EuiFlexItem>
      {suggestion.source ? (
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {suggestion.source}
          </EuiText>
        </EuiFlexItem>
      ) : null}
      {text ? (
        <EuiFlexItem grow style={{ minWidth: 0 }}>
          <EuiText size="xs" color="subdued" className="eui-textTruncate">
            {suggestion.source ? '· ' : ''}
            {url ? (
              <EuiToolTip content={url} display="inlineBlock">
                <EuiLink href={url} target="_blank" external>
                  {text}
                </EuiLink>
              </EuiToolTip>
            ) : (
              text
            )}
          </EuiText>
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
};

const Suggestion = ({
  suggestion,
  answered,
  onAnswered,
  onAnswer,
}: {
  suggestion: OwnershipSuggestion;
  answered?: Answer;
  onAnswered: () => Promise<unknown>;
  onAnswer: (answer: Answer) => void;
}) => {
  const answer = useMutation({
    mutationFn: (accept: boolean) => (accept ? suggestion.accept() : suggestion.keepCurrent()),
    onSuccess: async (_data, accept) => {
      onAnswer(accept ? 'accepted' : 'kept');
      await onAnswered();
    },
  });
  const testSubj = `investigationOwnershipSuggestion-${suggestion.key}`;

  if (answered) {
    return (
      <EuiText size="xs" color="subdued" data-test-subj={testSubj}>
        <EuiIcon type="check" size="s" aria-hidden />{' '}
        {answered === 'accepted'
          ? i18n.translate('xpack.agenticInvestigations.ownershipSuggestions.updated', {
              defaultMessage: 'Updated: {subject}',
              values: { subject: suggestion.subject },
            })
          : i18n.translate('xpack.agenticInvestigations.ownershipSuggestions.kept', {
              defaultMessage: 'Kept current: {subject}',
              values: { subject: suggestion.subject },
            })}
      </EuiText>
    );
  }

  const isService = suggestion.subjectKind === 'service';
  return (
    <EuiPanel hasBorder hasShadow={false} paddingSize="s" data-test-subj={testSubj}>
      <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
        <EuiFlexItem style={{ minWidth: 240 }}>
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap={false}>
            <EuiFlexItem grow={false} style={{ minWidth: 0 }}>
              <EuiText size="s" className="eui-textTruncate">
                <strong>{suggestion.subject}</strong>
              </EuiText>
            </EuiFlexItem>
            {suggestion.subjectKind ? (
              <EuiFlexItem grow={false}>
                <EuiBadge
                  color="hollow"
                  iconType={isService ? 'compute' : 'users'}
                  data-test-subj="investigationOwnershipKind"
                >
                  {isService
                    ? i18n.translate('xpack.agenticInvestigations.ownershipSuggestions.service', {
                        defaultMessage: 'Service',
                      })
                    : i18n.translate('xpack.agenticInvestigations.ownershipSuggestions.team', {
                        defaultMessage: 'Team',
                      })}
                </EuiBadge>
              </EuiFlexItem>
            ) : null}
          </EuiFlexGroup>
          <EuiSpacer size="xs" />
          <EuiFlexGroup
            gutterSize="xs"
            alignItems="center"
            responsive={false}
            wrap
            data-test-subj="investigationOwnershipChange"
          >
            {suggestion.current ? (
              <>
                <EuiFlexItem grow={false}>
                  <EuiText size="xs" color="subdued">
                    {suggestion.field}
                  </EuiText>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiBadge color="hollow">{suggestion.current}</EuiBadge>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiText size="xs" color="subdued">
                    →
                  </EuiText>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiBadge color="primary">{suggestion.suggested}</EuiBadge>
                </EuiFlexItem>
              </>
            ) : (
              <>
                <EuiFlexItem grow={false}>
                  <EuiText size="xs" color="subdued">
                    {i18n.translate('xpack.agenticInvestigations.ownershipSuggestions.setField', {
                      defaultMessage: 'Set {field} to',
                      values: { field: suggestion.field.toLowerCase() },
                    })}
                  </EuiText>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiBadge color="primary">{suggestion.suggested}</EuiBadge>
                </EuiFlexItem>
              </>
            )}
          </EuiFlexGroup>
          <EuiSpacer size="xs" />
          <SourceLine suggestion={suggestion} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup
            gutterSize="s"
            alignItems="center"
            responsive={false}
            justifyContent="flexEnd"
          >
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
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                fill
                isLoading={answer.isLoading}
                onClick={() => answer.mutate(true)}
                data-test-subj="investigationOwnershipAccept"
              >
                {i18n.translate('xpack.agenticInvestigations.ownershipSuggestions.accept', {
                  defaultMessage: 'Accept',
                })}
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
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
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [expanded, setExpanded] = useState(false);
  // An answered suggestion leaves the provider's list; keep it so its row can show the outcome.
  const known = useRef(new Map<string, OwnershipSuggestion>());
  suggestions.forEach((suggestion) => known.current.set(suggestion.key, suggestion));
  const rows = [...known.current.values()].filter(
    (suggestion) =>
      answers[suggestion.key] !== undefined ||
      suggestions.some(({ key: k }) => k === suggestion.key)
  );
  if (rows.length === 0) {
    return null;
  }
  const hidden = expanded ? 0 : Math.max(0, rows.length - VISIBLE_COUNT);
  const visible = hidden > 0 ? rows.slice(0, VISIBLE_COUNT) : rows;
  return (
    <>
      <EuiPanel hasBorder hasShadow={false} data-test-subj="investigationOwnershipSuggestions">
        <EuiTitle size="xs">
          <h3>
            {i18n.translate('xpack.agenticInvestigations.ownershipSuggestions.title', {
              defaultMessage: 'Update team or service records?',
            })}
          </h3>
        </EuiTitle>
        <EuiText size="xs" color="subdued">
          {i18n.translate('xpack.agenticInvestigations.ownershipSuggestions.subtitle', {
            defaultMessage: 'Suggested from what Nightshift found',
          })}
        </EuiText>
        <EuiSpacer size="s" />
        <EuiFlexGroup direction="column" gutterSize="s">
          {visible.map((suggestion) => (
            <EuiFlexItem key={suggestion.key}>
              <Suggestion
                suggestion={suggestion}
                answered={answers[suggestion.key]}
                onAnswer={(answer) => setAnswers((prev) => ({ ...prev, [suggestion.key]: answer }))}
                onAnswered={() => queryClient.invalidateQueries({ queryKey: key })}
              />
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
        {rows.length > VISIBLE_COUNT ? (
          <EuiButtonEmpty
            size="xs"
            onClick={() => setExpanded(!expanded)}
            data-test-subj="investigationOwnershipShowMore"
          >
            {expanded
              ? i18n.translate('xpack.agenticInvestigations.ownershipSuggestions.showFewer', {
                  defaultMessage: 'Show fewer',
                })
              : i18n.translate('xpack.agenticInvestigations.ownershipSuggestions.showMore', {
                  defaultMessage: 'Show {count} more',
                  values: { count: hidden },
                })}
          </EuiButtonEmpty>
        ) : null}
      </EuiPanel>
      <EuiSpacer size="m" />
    </>
  );
};
