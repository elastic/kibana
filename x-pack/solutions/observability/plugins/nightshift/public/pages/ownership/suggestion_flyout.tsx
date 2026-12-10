/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiListGroup,
  EuiListGroupItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  type IconType,
} from '@elastic/eui';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { i18n } from '@kbn/i18n';
import React, { useEffect, useState } from 'react';
import {
  useOwnershipApiActions,
  useOwnershipService,
  useOwnershipTeam,
  useOwnershipTeams,
} from '../../data/ownership/use_ownership_api';
import { useKibana } from '../../hooks/use_kibana';
import { useConnectedSources } from './connected_sources';
import { ago } from './freshness';
import { AGENT_ID, resolveObservationSource } from './observation_source';
import { ObjectFlyoutLayout } from './object_flyout';
import { RelatedLink, type ObjectRef } from './object_navigation';
import { asyncAnswersFor, FIELD_LABELS } from './to_confirm';
import {
  clampReason,
  findSuggestion,
  linkInEvidence,
  serviceSuggestions,
  suggestionsForField,
  teamSuggestions,
  type SuggestionView,
} from './suggestions';

const NOT_SET = i18n.translate('xpack.nightshift.suggestionFlyout.notSet', {
  defaultMessage: 'Not set',
});

/** What this flyout calls a field: "kind", "Slack", "services". */
const fieldName = (field: string) =>
  field === 'services'
    ? i18n.translate('xpack.nightshift.suggestionFlyout.services', { defaultMessage: 'service' })
    : (FIELD_LABELS[field] ?? field).toLowerCase();

interface SuggestionSource {
  label: string;
  logo: IconType;
  /** "Nightshift agent", when an agent only relayed it: shown muted. */
  viaAgent?: string;
}

/**
 * Where it was really found (GitHub, Elasticsearch ...), as a logo and a name, with the reporter
 * shown only as "via Nightshift agent". The worked-out source is the shared helper's.
 */
export const suggestionSource = (
  view: Pick<SuggestionView, 'source' | 'evidence' | 'evidenceSource' | 'url'>,
  resolve: (id: string) => { id: string; name: string; icon: IconType },
  toConnector: (source: string) => string | undefined
): SuggestionSource => {
  const found = resolveObservationSource({
    source: view.source ?? 'unknown',
    evidence_source: view.evidenceSource,
    evidence: view.evidence,
    url: view.url,
  });
  // An agent that names no system is the reporter, not a source.
  if (found.id === AGENT_ID) {
    return {
      label: i18n.translate('xpack.nightshift.suggestionFlyout.unknownSource', {
        defaultMessage: 'Not recorded',
      }),
      logo: 'question',
      viaAgent: found.viaAgent,
    };
  }
  const connected = toConnector(found.label) ?? toConnector(found.id);
  const resolved = resolve(connected ?? found.id);
  return {
    label: connected ? resolved.name : found.label,
    logo: found.icon ?? resolved.icon,
    viaAgent: found.viaAgent,
  };
};

const Reason = ({ text }: { text: string }) => {
  const [open, setOpen] = useState(false);
  const { text: shown, isLong } = clampReason(text, !open);
  return (
    <div data-test-subj="nightshiftSuggestionReason">
      <EuiText size="s" css={{ overflowWrap: 'anywhere' }}>
        <p>{shown}</p>
      </EuiText>
      {isLong ? (
        <EuiText size="xs">
          <EuiLink onClick={() => setOpen(!open)} data-test-subj="nightshiftSuggestionReasonToggle">
            {open
              ? i18n.translate('xpack.nightshift.suggestionFlyout.showLess', {
                  defaultMessage: 'Show less',
                })
              : i18n.translate('xpack.nightshift.suggestionFlyout.showMore', {
                  defaultMessage: 'Show more',
                })}
          </EuiLink>
        </EuiText>
      ) : null}
    </div>
  );
};

const ValueBox = ({
  title,
  testSubject,
  children,
}: {
  title: string;
  testSubject: string;
  children: React.ReactNode;
}) => (
  <EuiPanel hasBorder paddingSize="s" grow data-test-subj={testSubject}>
    <EuiText size="xs" color="subdued">
      {title}
    </EuiText>
    <EuiSpacer size="xs" />
    {children}
  </EuiPanel>
);

const valueOf = (view: SuggestionView, shown: string | undefined, isTeam: boolean) =>
  shown ? (
    isTeam && view.team ? (
      <RelatedLink to={{ kind: 'team', id: view.team.slug }}>{view.team.name}</RelatedLink>
    ) : (
      <EuiText size="s" css={{ overflowWrap: 'anywhere' }}>
        <strong>{shown}</strong>
      </EuiText>
    )
  ) : (
    <EuiText size="s" color="subdued">
      {NOT_SET}
    </EuiText>
  );

const SUGGESTION = i18n.translate('xpack.nightshift.suggestionFlyout.generic', {
  defaultMessage: 'Suggestion',
});

/**
 * One suggestion, as a child flyout of the object it is about: what the field is now and what is
 * suggested, why, who found it and when, and Accept or Dismiss. EUI's own Back returns to the
 * object.
 */
export const SuggestionFlyout = ({
  target,
  suggestionKey,
  onClose,
  onSelect,
  onDone,
}: {
  /** The team or service the field belongs to. */
  target: ObjectRef;
  suggestionKey: string;
  onClose: () => void;
  /** Another suggestion for the same field. */
  onSelect: (key: string) => void;
  /** Answered, or nothing left to show: Back to the object. */
  onDone: () => void;
}) => {
  const { application, notifications } = useKibana().services;
  const { canManage } = getNightshiftCapabilities(application.capabilities.nightshift);
  const { resolve, toConnector } = useConnectedSources();
  const actions = useOwnershipApiActions();
  const { data: service, isLoading: loadingService } = useOwnershipService(
    target.kind === 'service' ? target.id : undefined
  );
  const { data: team, isLoading: loadingTeam } = useOwnershipTeam(
    target.kind === 'team' ? target.id : ''
  );
  const { data: all } = useOwnershipTeams();
  const [isSaving, setIsSaving] = useState(false);

  const views: SuggestionView[] =
    target.kind === 'service'
      ? service
        ? serviceSuggestions(service)
        : []
      : team
        ? teamSuggestions(team, all?.teams ?? [])
        : [];
  const view = findSuggestion(views, suggestionKey);
  const isLoading = target.kind === 'service' ? loadingService : loadingTeam;
  // A link to a suggestion that is already answered has nothing to show.
  useEffect(() => {
    if (!isLoading && !view && !isSaving) {
      onDone();
    }
  }, [isLoading, view, isSaving, onDone]);

  const loading = (
    <ObjectFlyoutLayout
      onClose={onClose}
      testSubject="nightshiftSuggestionFlyout"
      typeLabel={target.id}
      name={SUGGESTION}
    />
  );
  if (!view) {
    return loading;
  }
  const same = suggestionsForField(views, view.field);
  const name = fieldName(view.field);
  const answers = asyncAnswersFor(view.item, actions);
  const reporter = suggestionSource(view, resolve, toConnector);
  const link = view.url ?? linkInEvidence(view.evidence);
  const reason =
    view.evidence ??
    i18n.translate('xpack.nightshift.suggestionFlyout.noReason', {
      defaultMessage: '{source} reported this value. It sent no further detail.',
      values: { source: reporter.label },
    });

  const answer = async (accept: boolean) => {
    setIsSaving(true);
    try {
      await (accept ? answers.yes : answers.no).run();
      notifications.toasts.addSuccess({
        title: accept
          ? i18n.translate('xpack.nightshift.suggestionFlyout.accepted', {
              defaultMessage: 'Accepted the {field} suggestion',
              values: { field: name },
            })
          : view.differs
            ? i18n.translate('xpack.nightshift.suggestionFlyout.kept', {
                defaultMessage: 'Kept the current {field}',
                values: { field: name },
              })
            : i18n.translate('xpack.nightshift.suggestionFlyout.dismissed', {
                defaultMessage: 'Dismissed the {field} suggestion',
                values: { field: name },
              }),
      });
      onDone();
    } catch {
      // The write's own toast says what failed; the view stays open.
    } finally {
      setIsSaving(false);
    }
  };

  const isOwner = view.field === 'owner';
  return (
    <ObjectFlyoutLayout
      onClose={onClose}
      testSubject="nightshiftSuggestionFlyout"
      typeLabel={target.id}
      name={i18n.translate('xpack.nightshift.suggestionFlyout.title', {
        defaultMessage: 'Suggested {field}',
        values: { field: name },
      })}
      secondaryAction={
        canManage
          ? {
              label: view.differs
                ? i18n.translate('xpack.nightshift.suggestionFlyout.keepCurrent', {
                    defaultMessage: 'Keep current',
                  })
                : i18n.translate('xpack.nightshift.suggestionFlyout.dismiss', {
                    defaultMessage: 'Dismiss',
                  }),
              isDisabled: isSaving,
              onClick: () => void answer(false),
              testSubject: 'nightshiftSuggestionDismiss',
            }
          : undefined
      }
      primaryAction={
        canManage
          ? {
              label: i18n.translate('xpack.nightshift.suggestionFlyout.accept', {
                defaultMessage: 'Accept',
              }),
              iconType: undefined,
              isLoading: isSaving,
              onClick: () => void answer(true),
              testSubject: 'nightshiftSuggestionAccept',
            }
          : undefined
      }
    >
      <div data-test-subj="nightshiftSuggestionView">
        <EuiFlexGroup gutterSize="s" responsive={false} alignItems="stretch">
          <EuiFlexItem>
            <ValueBox
              title={i18n.translate('xpack.nightshift.suggestionFlyout.current', {
                defaultMessage: 'Current',
              })}
              testSubject="nightshiftSuggestionCurrent"
            >
              {valueOf(view, view.current, false)}
            </ValueBox>
          </EuiFlexItem>
          <EuiFlexItem>
            <ValueBox
              title={i18n.translate('xpack.nightshift.suggestionFlyout.suggested', {
                defaultMessage: 'Suggested',
              })}
              testSubject="nightshiftSuggestionSuggested"
            >
              {valueOf(view, view.suggested, isOwner)}
            </ValueBox>
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="m" />
        <EuiTitle size="xxs">
          <h3>
            {i18n.translate('xpack.nightshift.suggestionFlyout.why', {
              defaultMessage: 'Why we suggest this',
            })}
          </h3>
        </EuiTitle>
        <EuiSpacer size="xs" />
        <Reason text={reason} />
        <EuiSpacer size="m" />
        <EuiFlexGroup
          gutterSize="s"
          alignItems="center"
          responsive={false}
          wrap
          data-test-subj="nightshiftSuggestionSource"
        >
          <EuiFlexItem grow={false}>
            <EuiIcon type={reporter.logo} aria-hidden />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText size="s" data-test-subj="nightshiftSuggestionSourceName">
              {reporter.label}
            </EuiText>
          </EuiFlexItem>
          {reporter.viaAgent ? (
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued" data-test-subj="nightshiftSuggestionVia">
                {i18n.translate('xpack.nightshift.suggestionFlyout.via', {
                  defaultMessage: 'via {agent}',
                  values: { agent: reporter.viaAgent },
                })}
              </EuiText>
            </EuiFlexItem>
          ) : null}
          {view.seenAt ? (
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued" data-test-subj="nightshiftSuggestionWhen">
                {ago(view.seenAt)}
              </EuiText>
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
        {link ? (
          <>
            <EuiSpacer size="xs" />
            <EuiText size="xs">
              <EuiLink
                href={link}
                target="_blank"
                external
                data-test-subj="nightshiftSuggestionSourceLink"
              >
                {i18n.translate('xpack.nightshift.suggestionFlyout.view', {
                  defaultMessage: 'Open in {source}',
                  values: { source: reporter.label },
                })}
              </EuiLink>
            </EuiText>
          </>
        ) : null}
        {same.length > 1 ? (
          <>
            <EuiSpacer size="m" />
            <EuiTitle size="xxs">
              <h3>
                {i18n.translate('xpack.nightshift.suggestionFlyout.all', {
                  defaultMessage: 'All suggestions for {field} ({count})',
                  values: { field: name, count: same.length },
                })}
              </h3>
            </EuiTitle>
            <EuiListGroup data-test-subj="nightshiftSuggestionList">
              {same.map((other) => (
                <EuiListGroupItem
                  key={other.key}
                  label={`${other.suggested}${other.source ? ` · ${other.source}` : ''}`}
                  isActive={other.key === view.key}
                  onClick={() => onSelect(other.key)}
                  data-test-subj={`nightshiftSuggestionListItem-${other.key}`}
                />
              ))}
            </EuiListGroup>
          </>
        ) : null}
      </div>
    </ObjectFlyoutLayout>
  );
};
