/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo } from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
  EuiTextColor,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import type { DescriptionList } from '../../../../../../common/utility_types';
import { EntityType } from '../../../../../../common/entity_analytics/types';
import { EntityIconByType } from '../../../../../entity_analytics/components/entity_store/entity_icon_by_type';
import { useWatchlistLookup } from '../../../../../entity_analytics/components/ai_security/hooks/use_watchlist_lookup';
import { useUsersWithEmail } from '../../../../../entity_analytics/components/ai_security/hooks/use_users_with_email';
import type {
  AgentContext,
  AgentPerson,
  AgentRow,
  AgentStoreContext,
} from '../../../../../entity_analytics/components/ai_security/types';
import { ExpandablePanel } from '../../../../shared/components/expandable_panel';
import { TruncatedBadgeList } from '../../../shared/components/entity_source_value';
import { EntityLink, useOpenRelatedEntity, type OpenRelatedEntity } from './entity_link';
import { formatPersonStatus, getPersonSignals } from './person_signals';
import { RelatedEntityCard } from './related_entity_card';
import { AI_AGENT_TEST_IDS } from '../test_ids';
import {
  AGENT_RISK_LABEL,
  ATTRIBUTION_TITLE,
  AUTHENTICATED_BY_VENDOR,
  LINKED_BY_EMAIL_RULE,
  NO_SIGNED_IN_ACCOUNT,
  NOT_LINKED_TO_PERSON,
  OWNER_LABEL,
  OWNER_NO_SOURCE,
  PERSON_RISK_LABEL,
  REPORTED_BY_DEFEND,
  SHOW_IN_GRAPH,
  SIGNED_IN_AS_LABEL,
  USERS_WITH_EMAIL_FAILED,
  USERS_WITH_EMAIL_NONE,
  USERS_WITH_EMAIL_NOTE,
  USERS_WITH_EMAIL_SEVERAL,
  USERS_WITH_EMAIL_TITLE,
  WATCHLISTS_LABEL,
  WATCHLISTS_OVERFLOW_TITLE,
} from '../translations';

const formatRisk = (score: number | undefined, level: string | undefined): string | undefined =>
  score === undefined ? level : `${Math.round(score)}${level ? ` (${level})` : ''}`;

/** The person's group risk, which the store keeps on the target of the account's resolution group. */
const personRisk = (person: AgentPerson): string | undefined => {
  const row = person.primary;
  if (!row) return undefined;
  return row.groupRiskScore !== undefined
    ? formatRisk(row.groupRiskScore, row.groupRiskLevel)
    : formatRisk(row.riskScore, row.riskLevel);
};

/**
 * How strong the account's links are, worked out from where each came from and not stored. An
 * account row exists because the vendor sent it, so it is authenticated by the vendor. Where the
 * store has no row, the email is what Elastic Defend reported. A person is linked by the email rule,
 * the only built-in rule that links an AI vendor's account.
 */
const LinkLines = ({ person }: { person: AgentPerson }) => (
  <EuiFlexItem data-test-subj={AI_AGENT_TEST_IDS.linkLine}>
    <EuiText size="xs" color="subdued">
      {person.accountRow ? AUTHENTICATED_BY_VENDOR : REPORTED_BY_DEFEND}
      {person.accountRow && (
        <>
          {' \u00b7 '}
          {person.primary ? LINKED_BY_EMAIL_RULE : NOT_LINKED_TO_PERSON}
        </>
      )}
    </EuiText>
  </EuiFlexItem>
);

/**
 * The user rows whose email matches a Defend-only account's, read when the flyout opens. It is
 * display and navigation only: it writes nothing and feeds no risk, count, filter or sort. If more
 * than one person matches it lists them all and picks none.
 */
const UsersWithEmail = ({ email, onOpen }: { email: string; onOpen: OpenRelatedEntity }) => {
  const { data, isLoading, isError } = useUsersWithEmail(email, true);
  const watchlistLookup = useWatchlistLookup();
  return (
    <EuiFlexItem data-test-subj={AI_AGENT_TEST_IDS.usersWithEmail}>
      <EuiText size="xs">
        <strong>{USERS_WITH_EMAIL_TITLE}</strong>
      </EuiText>
      <EuiText size="xs" color="subdued">
        {USERS_WITH_EMAIL_NOTE}
      </EuiText>
      <EuiSpacer size="xs" />
      {isLoading && <EuiLoadingSpinner size="s" />}
      {isError && (
        <EuiText size="xs" color="subdued">
          {USERS_WITH_EMAIL_FAILED}
        </EuiText>
      )}
      {data?.length === 0 && (
        <EuiText size="xs" color="subdued">
          {USERS_WITH_EMAIL_NONE}
        </EuiText>
      )}
      {data && data.length > 1 && (
        <>
          <EuiText size="xs" color="subdued">
            {USERS_WITH_EMAIL_SEVERAL}
          </EuiText>
          <EuiSpacer size="xs" />
        </>
      )}
      {data?.map(({ target }) => {
        const watchlists = watchlistLookup(target.watchlistIds).map(({ name }) => name);
        const risk =
          target.groupRiskScore !== undefined
            ? formatRisk(target.groupRiskScore, target.groupRiskLevel)
            : formatRisk(target.riskScore, target.riskLevel);
        return (
          <EuiText
            size="xs"
            key={target.entityId}
            data-test-subj={AI_AGENT_TEST_IDS.usersWithEmailRow}
          >
            <EntityLink
              row={target}
              label={target.fullName ?? target.name ?? email}
              onOpen={onOpen}
            />
            {` \u00b7 ${target.namespace ?? target.source ?? ''}`}
            {data.length > 1 && target.email && ` \u00b7 ${target.email}`}
            {watchlists.length > 0 && ` \u00b7 ${watchlists.join(', ')}`}
            {risk && ` \u00b7 ${risk}`}
          </EuiText>
        );
      })}
    </EuiFlexItem>
  );
};

const PersonName = ({ person, onOpen }: { person: AgentPerson; onOpen: OpenRelatedEntity }) => {
  const { primary, email } = person;
  if (!primary) return <>{email}</>;
  return (
    <EntityLink row={primary} label={primary.fullName ?? primary.name ?? email} onOpen={onOpen} />
  );
};

const PersonCard = ({
  people,
  signedInAs,
  agent,
  rowFacts,
  sharedAccount,
  onOpen,
}: {
  people: readonly AgentPerson[];
  signedInAs?: string;
  agent?: AgentRow;
  rowFacts?: AgentStoreContext;
  sharedAccount?: React.ReactNode;
  onOpen: OpenRelatedEntity;
}) => {
  const watchlistLookup = useWatchlistLookup();
  const [current] = useMemo(
    () =>
      [...people].sort((a, b) => Number(b.email === signedInAs) - Number(a.email === signedInAs)),
    [people, signedInAs]
  );
  if (!current) {
    return (
      <RelatedEntityCard
        caption={SIGNED_IN_AS_LABEL}
        iconType={EntityIconByType[EntityType.user]}
        name={
          <EuiTextColor color="subdued" data-test-subj={AI_AGENT_TEST_IDS.noSignedInAccount}>
            {NO_SIGNED_IN_ACCOUNT}
          </EuiTextColor>
        }
        data-test-subj={AI_AGENT_TEST_IDS.person}
      />
    );
  }
  const signals = getPersonSignals(current, rowFacts);
  const watchlistNames = watchlistLookup(
    signals.flatMap((signal) => (signal.kind === 'watchlist' ? [signal.watchlistId] : []))
  ).map(({ name }) => name);
  const personRiskText = personRisk(current);
  const agentRiskText = formatRisk(agent?.riskScore, agent?.riskLevel);
  const items: DescriptionList[] = [
    // No source records an owner yet, so the field says so.
    { title: OWNER_LABEL, description: OWNER_NO_SOURCE },
    ...(personRiskText
      ? [
          {
            title: PERSON_RISK_LABEL,
            description: (
              <span data-test-subj={AI_AGENT_TEST_IDS.personRisk}>{personRiskText}</span>
            ),
          },
          ...(agentRiskText
            ? [
                {
                  title: AGENT_RISK_LABEL,
                  description: (
                    <span data-test-subj={AI_AGENT_TEST_IDS.agentRisk}>{agentRiskText}</span>
                  ),
                },
              ]
            : []),
        ]
      : []),
    ...(watchlistNames.length > 0
      ? [
          {
            title: WATCHLISTS_LABEL,
            description: (
              <TruncatedBadgeList
                values={watchlistNames}
                overflowTooltipTitle={WATCHLISTS_OVERFLOW_TITLE}
                data-test-subj={AI_AGENT_TEST_IDS.personWatchlists}
              />
            ),
          },
        ]
      : []),
  ];

  return (
    <RelatedEntityCard
      caption={SIGNED_IN_AS_LABEL}
      iconType={EntityIconByType[EntityType.user]}
      name={<PersonName person={current} onOpen={onOpen} />}
      subtitle={current.primary ? current.email : undefined}
      items={items}
      status={formatPersonStatus(signals)}
      data-test-subj={AI_AGENT_TEST_IDS.person}
    >
      <LinkLines person={current} />
      {!current.accountRow && <UsersWithEmail email={current.email} onOpen={onOpen} />}
      {sharedAccount}
    </RelatedEntityCard>
  );
};

export interface AttributionSectionProps {
  readonly context: AgentContext;
  readonly scopeId: string;
  /** Opens and scrolls to the related agents section. */
  readonly onShowRelatedAgents: () => void;
  /** Opens the Graph tab. */
  readonly onShowGraph: () => void;
}

/**
 * Who is behind the agent: the signed-in person, as a card like the alert flyout's entity blocks.
 * The name opens that person's flyout, and the title opens the Graph tab. Where it runs is in the
 * Machines section.
 */
export const AttributionSection = memo(
  ({ context, scopeId, onShowRelatedAgents, onShowGraph }: AttributionSectionProps) => {
    const onOpen = useOpenRelatedEntity(scopeId);
    const { agent, people, signedInAs, otherInstallsOnAccount } = context;
    // The row's person facts are a union over every person, so they only stand in for one person.
    const rowFacts = people.length === 1 ? agent?.storeContext : undefined;
    const link = useMemo(() => ({ callback: onShowGraph, tooltip: SHOW_IN_GRAPH }), [onShowGraph]);

    return (
      <ExpandablePanel
        header={{ title: ATTRIBUTION_TITLE, link }}
        data-test-subj={AI_AGENT_TEST_IDS.attribution}
      >
        <EuiFlexGroup direction="column" gutterSize="m" responsive={false}>
          <EuiFlexItem>
            <PersonCard
              people={people}
              signedInAs={signedInAs}
              agent={agent}
              rowFacts={rowFacts}
              sharedAccount={
                otherInstallsOnAccount.length > 0 && (
                  <EuiFlexItem>
                    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                      <EuiFlexItem grow={false}>
                        <EuiIcon type="users" size="s" aria-hidden={true} />
                      </EuiFlexItem>
                      <EuiFlexItem grow={false}>
                        <EuiText size="xs">
                          <EuiLink
                            onClick={onShowRelatedAgents}
                            data-test-subj={AI_AGENT_TEST_IDS.sharedAccountLink}
                          >
                            <FormattedMessage
                              id="xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.sharedAccount"
                              defaultMessage="Account also signed in on {count, plural, one {# other install} other {# other installs}}"
                              values={{ count: otherInstallsOnAccount.length }}
                            />
                          </EuiLink>
                        </EuiText>
                      </EuiFlexItem>
                    </EuiFlexGroup>
                  </EuiFlexItem>
                )
              }
              onOpen={onOpen}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      </ExpandablePanel>
    );
  }
);
AttributionSection.displayName = 'AttributionSection';
