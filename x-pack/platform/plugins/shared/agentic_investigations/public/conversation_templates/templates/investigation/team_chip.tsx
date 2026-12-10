/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiBadge, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  getTeamProvider,
  useServiceList,
  useTeamList,
  type OwnershipObjectRef,
} from '../../../investigations/team_provider';
import { readOwnership, type RawMetadata } from './flyout/ownership_view';
import { WithDiscoveredMark, tipWithDiscovered } from './discovered_mark';

const MAX_BADGES_PER_KIND = 4;

type BadgeRole = 'responsible' | 'affected' | 'impacted';

interface OwnershipBadge {
  ref: OwnershipObjectRef;
  label: string;
  role: BadgeRole;
  isSuggested: boolean;
  /** The team or service record is only discovered: not known or confirmed. */
  isDiscovered: boolean;
}

const ROLE_LABEL: Record<BadgeRole, string> = {
  responsible: i18n.translate('xpack.agenticInvestigations.cardBadges.responsible', {
    defaultMessage: 'Responsible',
  }),
  affected: i18n.translate('xpack.agenticInvestigations.cardBadges.affected', {
    defaultMessage: 'Impacted',
  }),
  impacted: i18n.translate('xpack.agenticInvestigations.cardBadges.impacted', {
    defaultMessage: 'Impacted',
  }),
};

const stateLabel = (isSuggested: boolean) =>
  isSuggested
    ? i18n.translate('xpack.agenticInvestigations.cardBadges.suggested', {
        defaultMessage: 'Discovered',
      })
    : i18n.translate('xpack.agenticInvestigations.cardBadges.confirmed', {
        defaultMessage: 'Confirmed',
      });

const Badge = ({ badge }: { badge: OwnershipBadge }) => {
  const { euiTheme } = useEuiTheme();
  const provider = getTeamProvider();
  const { ref, label, role, isSuggested, isDiscovered } = badge;
  const isClickable = Boolean(provider?.openObject);
  const isTeam = ref.kind === 'team';
  const ariaLabel = isTeam
    ? i18n.translate('xpack.agenticInvestigations.cardBadges.openTeam', {
        defaultMessage: 'Open team {name}',
        values: { name: label },
      })
    : i18n.translate('xpack.agenticInvestigations.cardBadges.openService', {
        defaultMessage: 'Open service {name}',
        values: { name: label },
      });
  const badgeCss = css`
    max-inline-size: 100%;
    ${
      isSuggested
        ? `border-style: dotted; color: ${euiTheme.colors.textSubdued};`
        : 'border-style: solid;'
    }
  `;
  const testSubj = isTeam ? 'investigationCardTeam' : 'investigationCardService';
  const iconType = isTeam ? 'users' : 'compute';
  const content = isClickable ? (
    <EuiBadge
      color="hollow"
      iconType={iconType}
      data-test-subj={testSubj}
      data-suggested={isSuggested}
      css={badgeCss}
      onClick={() => provider?.openObject?.(ref)}
      onClickAriaLabel={ariaLabel}
    >
      <WithDiscoveredMark isDiscovered={isDiscovered}>{label}</WithDiscoveredMark>
    </EuiBadge>
  ) : (
    <EuiBadge
      color="hollow"
      iconType={iconType}
      data-test-subj={testSubj}
      data-suggested={isSuggested}
      css={badgeCss}
    >
      <WithDiscoveredMark isDiscovered={isDiscovered}>{label}</WithDiscoveredMark>
    </EuiBadge>
  );
  return (
    <EuiToolTip
      content={tipWithDiscovered(
        isDiscovered ? ROLE_LABEL[role] : `${ROLE_LABEL[role]} · ${stateLabel(isSuggested)}`,
        isDiscovered
      )}
      anchorProps={{ css: { display: 'inline-flex', maxInlineSize: '100%' } }}
    >
      {content}
    </EuiToolTip>
  );
};

const OverflowBadge = ({ rest, testSubj }: { rest: string[]; testSubj: string }) => (
  <EuiToolTip content={rest.join(', ')} anchorProps={{ css: { display: 'inline-flex' } }}>
    <EuiBadge color="hollow" tabIndex={0} data-test-subj={testSubj}>
      {`+${rest.length}`}
    </EuiBadge>
  </EuiToolTip>
);

const capped = (badges: OwnershipBadge[], testSubj: string) => {
  const visible = badges.slice(0, MAX_BADGES_PER_KIND);
  const rest = badges.slice(MAX_BADGES_PER_KIND).map(({ label }) => label);
  return (
    <>
      {visible.map((badge) => (
        <Badge key={`${badge.ref.kind}:${badge.ref.id}`} badge={badge} />
      ))}
      {rest.length > 0 && <OverflowBadge rest={rest} testSubj={testSubj} />}
    </>
  );
};

/**
 * One small badge per team (responsible first, then affected; dotted while only suggested) and
 * one per impacted service. Content-width, wrapping; nothing is drawn when there is neither. It
 * reads the investigation's own metadata, plus the teams and services already loaded by the
 * provider for names and state.
 */
export const OwnershipBadges = ({ metadata }: { metadata: object }) => {
  const { teams } = useTeamList();
  const { services } = useServiceList();
  const view = readOwnership(metadata as RawMetadata);

  const teamBadges: OwnershipBadge[] = [];
  // A team a person removed stays hidden, even if the findings still list it as affected.
  const removed = (metadata as RawMetadata).removed_teams;
  const seen = new Set<string>(
    Array.isArray(removed) ? removed.filter((slug): slug is string => typeof slug === 'string') : []
  );
  const addTeam = (slug: string, fallbackName: string, role: BadgeRole, suggested: boolean) => {
    if (seen.has(slug)) {
      return;
    }
    seen.add(slug);
    const record = teams.find((team) => team.slug === slug);
    teamBadges.push({
      ref: { kind: 'team', id: slug },
      label: record?.name ?? fallbackName,
      role,
      isSuggested: suggested || record?.status === 'suggested',
      isDiscovered: record?.status === 'suggested',
    });
  };
  view.responsible.forEach((role) => addTeam(role.team_id, role.name, 'responsible', false));
  view.suggested.forEach(({ team, name }) => addTeam(team, name, 'responsible', true));
  view.affected.forEach((role) => addTeam(role.team_id, role.name, 'affected', false));

  const serviceBadges: OwnershipBadge[] = view.impactedServices.map((name) => ({
    ref: { kind: 'service', id: name },
    label: name,
    role: 'impacted',
    isSuggested:
      services.find((service) => service.name === name.toLowerCase())?.state === 'suggested',
    isDiscovered:
      services.find((service) => service.name === name.toLowerCase())?.state === 'suggested',
  }));

  if (teamBadges.length === 0 && serviceBadges.length === 0) {
    return null;
  }
  return (
    <div
      data-test-subj="investigationCardBadges"
      css={css`
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 4px;
        min-inline-size: 0;
      `}
    >
      {capped(teamBadges, 'investigationCardTeamOverflow')}
      {capped(serviceBadges, 'investigationCardServiceOverflow')}
    </div>
  );
};
