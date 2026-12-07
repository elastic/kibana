/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiPopover,
  EuiText,
  EuiTitle,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedRelative } from '@kbn/i18n-react';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import React, { useEffect, useRef, useState } from 'react';
import { useFetchInvestigationServices } from '../../data/investigations/use_fetch_investigation_services';
import { useTeams } from '../../data/ownership/use_ownership';

export interface EvidenceItem {
  key: string;
  icon: IconType;
  text: React.ReactNode;
  /** Something that argues against the suggestion, such as another team claiming the service. */
  caution?: boolean;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Builds the reasons to trust (or doubt) that a team owns a service, or is a real team, from the
 * ownership records and the investigations that involve the service.
 */
export const buildOwnershipEvidence = ({
  team,
  service,
  teams,
  investigationCount,
  investigationSource,
}: {
  team: Team;
  service?: string;
  teams: Team[];
  investigationCount?: number;
  investigationSource?: string;
}): EvidenceItem[] => {
  const items: EvidenceItem[] = [];
  const owned = service
    ? (team.services ?? []).find((candidate) => sameName(candidate.name, service))
    : undefined;
  const source = owned?.source ?? team.source;
  if (investigationSource) {
    items.push({ key: 'investigation', icon: 'search', text: investigationSource });
  }
  if (source) {
    items.push({
      key: 'source',
      icon: 'link',
      text: i18n.translate('xpack.nightshift.ownershipEvidence.source', {
        defaultMessage: 'From {source}',
        values: { source },
      }),
    });
  }
  for (const alias of (team.aliases ?? []).slice(0, 3)) {
    items.push({
      key: `alias-${alias}`,
      icon: 'tag',
      text: i18n.translate('xpack.nightshift.ownershipEvidence.alias', {
        defaultMessage: 'Known as {alias}',
        values: { alias },
      }),
    });
  }
  if (team.reached_via) {
    items.push({
      key: 'reached',
      icon: 'bell',
      text: i18n.translate('xpack.nightshift.ownershipEvidence.reachedVia', {
        defaultMessage: 'Reached via {via}',
        values: { via: team.reached_via },
      }),
    });
  }
  if (service && investigationCount) {
    items.push({
      key: 'investigations',
      icon: 'productAgent',
      text: i18n.translate('xpack.nightshift.ownershipEvidence.investigations', {
        defaultMessage:
          '{count, plural, one {# investigation involves} other {# investigations involve}} {service}',
        values: { count: investigationCount, service },
      }),
    });
  }
  if (service) {
    const others = teams.filter(
      (candidate) =>
        candidate.slug !== team.slug &&
        (candidate.services ?? []).some((owned2) => sameName(owned2.name, service))
    );
    if (others.length > 0) {
      items.push({
        key: 'others',
        icon: 'warning',
        caution: true,
        text: i18n.translate('xpack.nightshift.ownershipEvidence.otherOwners', {
          defaultMessage: 'Also linked to {teams}',
          values: { teams: others.map((other) => other.name).join(', ') },
        }),
      });
    }
  }
  const history = (team.history ?? [])
    .filter((entry) => !service || entry.change.toLowerCase().includes(service.toLowerCase()))
    .slice(0, 3);
  for (const entry of history) {
    items.push({
      key: `history-${entry.at}-${entry.change}`,
      icon: 'clock',
      text: (
        <>
          {entry.change} <FormattedRelative value={entry.at} />
        </>
      ),
    });
  }
  return items;
};

const TITLE_TEAM = (name: string) =>
  i18n.translate('xpack.nightshift.ownershipEvidence.titleTeam', {
    defaultMessage: 'Why {team}?',
    values: { team: name },
  });
const NOT_CONFIRMED = i18n.translate('xpack.nightshift.ownershipEvidence.notConfirmed', {
  defaultMessage: 'Suggested by Nightshift. No person has confirmed it yet.',
});
const NO_EVIDENCE = i18n.translate('xpack.nightshift.ownershipEvidence.none', {
  defaultMessage: 'No evidence recorded',
});

/** Signals out of four that point the same way, shown as a small strength meter. */
const strengthOf = (items: EvidenceItem[]) =>
  Math.min(4, items.filter((item) => !item.caution).length) -
  (items.some((item) => item.caution) ? 1 : 0);

const StrengthMeter = ({ strength }: { strength: number }) => {
  const { euiTheme } = useEuiTheme();
  const color =
    strength >= 3
      ? euiTheme.colors.success
      : strength >= 2
        ? euiTheme.colors.warning
        : euiTheme.colors.danger;
  const label =
    strength >= 3
      ? i18n.translate('xpack.nightshift.ownershipEvidence.strong', { defaultMessage: 'Strong' })
      : strength >= 2
        ? i18n.translate('xpack.nightshift.ownershipEvidence.moderate', {
            defaultMessage: 'Moderate',
          })
        : i18n.translate('xpack.nightshift.ownershipEvidence.weak', { defaultMessage: 'Weak' });
  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
      {[0, 1, 2, 3].map((index) => (
        <EuiFlexItem grow={false} key={index}>
          <span
            css={css`
              display: block;
              inline-size: 16px;
              block-size: 6px;
              border-radius: 3px;
              background: ${index < strength ? color : euiTheme.colors.lightShade};
            `}
          />
        </EuiFlexItem>
      ))}
      <EuiFlexItem grow={false}>
        <EuiText size="xs" color="subdued" data-test-subj="nightshiftOwnershipEvidenceStrength">
          {label}
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

interface OwnershipEvidencePopoverProps {
  /** Team slug. */
  team: string;
  service?: string;
  /** What the investigation itself recorded about the team, e.g. its team_source. */
  investigationSource?: string;
  children: React.ReactElement;
}

/** Shows, on hover or focus, the evidence behind a suggested team or owner. */
export const OwnershipEvidencePopover = ({
  team: slug,
  service,
  investigationSource,
  children,
}: OwnershipEvidencePopoverProps) => {
  const { euiTheme } = useEuiTheme();
  const [isOpen, setIsOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>();
  const { data } = useTeams();
  const { services } = useFetchInvestigationServices();
  useEffect(() => () => clearTimeout(closeTimer.current), []);

  const open = () => {
    clearTimeout(closeTimer.current);
    setIsOpen(true);
  };
  // A short delay lets the pointer travel from the badge into the panel without it closing.
  const close = () => {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setIsOpen(false), 150);
  };

  const teams = data?.teams ?? [];
  const team = teams.find((candidate) => candidate.slug === slug);
  const items = team
    ? buildOwnershipEvidence({
        team,
        service,
        teams,
        investigationSource,
        investigationCount: service
          ? services.find((candidate) => sameName(candidate.service, service))?.count
          : undefined,
      })
    : investigationSource
      ? [{ key: 'investigation', icon: 'search' as IconType, text: investigationSource }]
      : [];

  return (
    <EuiPopover
      button={
        <span
          onMouseEnter={open}
          onMouseLeave={close}
          onFocus={open}
          onBlur={close}
          data-test-subj="nightshiftOwnershipEvidenceAnchor"
        >
          {children}
        </span>
      }
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="downLeft"
      panelPaddingSize="m"
      ownFocus={false}
      panelProps={{ onMouseEnter: open, onMouseLeave: close }}
    >
      <div
        css={css`
          inline-size: ${euiTheme.base * 20}px;
        `}
        data-test-subj="nightshiftOwnershipEvidence"
      >
        <EuiTitle size="xxs">
          <h4>{TITLE_TEAM(team?.name ?? slug)}</h4>
        </EuiTitle>
        <EuiHorizontalRule margin="s" />
        {items.length === 0 ? (
          <EuiText size="s" color="subdued">
            {NO_EVIDENCE}
          </EuiText>
        ) : (
          items.map((item) => (
            <EuiFlexGroup
              key={item.key}
              gutterSize="s"
              alignItems="flexStart"
              responsive={false}
              css={css`
                margin-block-end: ${euiTheme.size.xs};
              `}
            >
              <EuiFlexItem grow={false}>
                <EuiIcon
                  type={item.icon}
                  size="s"
                  color={item.caution ? 'warning' : 'subdued'}
                  aria-hidden
                />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiText size="xs">{item.text}</EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          ))
        )}
        <EuiHorizontalRule margin="s" />
        <StrengthMeter strength={Math.max(0, strengthOf(items))} />
        <EuiText size="xs" color="subdued">
          <p>{NOT_CONFIRMED}</p>
        </EuiText>
      </div>
    </EuiPopover>
  );
};

/** The dashed "Suggested" badge, with the evidence behind it on hover. */
export const SuggestedBadge = ({ team, service }: { team: string; service?: string }) => (
  <OwnershipEvidencePopover team={team} service={service}>
    <EuiBadge
      color="hollow"
      tabIndex={0}
      css={css`
        border-style: dashed;
        cursor: help;
      `}
      data-test-subj="nightshiftSuggestedBadge"
    >
      {i18n.translate('xpack.nightshift.ownershipEvidence.suggested', {
        defaultMessage: 'Suggested',
      })}
    </EuiBadge>
  </OwnershipEvidencePopover>
);
