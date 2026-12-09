/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiLink, EuiText, EuiTitle } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { InvestigationRoutingView, InvestigationTeamRole } from '../../../../../common';
import { useOpenOwnershipObject } from './use_open_ownership_object';

/** Why an affected team is there, for its tooltip. */
export const affectedWhy = (role: InvestigationTeamRole, alerted?: string): string => {
  if (role.reason === 'person' && !role.was_responsible_until) {
    return role.set_by_user
      ? i18n.translate('xpack.agenticInvestigations.routing.affected.addedBy', {
          defaultMessage: 'Added by {user}, for information',
          values: { user: role.set_by_user },
        })
      : i18n.translate('xpack.agenticInvestigations.routing.affected.added', {
          defaultMessage: 'Added by a person, for information',
        });
  }
  if (role.was_responsible_until) {
    return i18n.translate('xpack.agenticInvestigations.routing.affected.wasResponsible', {
      defaultMessage: 'Was responsible until {time}',
      values: { time: new Date(role.was_responsible_until).toLocaleString() },
    });
  }
  if (role.service && alerted) {
    return i18n.translate('xpack.agenticInvestigations.routing.affected.impactOf', {
      defaultMessage: "Owns {service}, impacted by {alerted} · from the investigation's findings",
      values: { service: role.service, alerted },
    });
  }
  return role.service
    ? i18n.translate('xpack.agenticInvestigations.routing.affected.impact', {
        defaultMessage: "Owns {service}, impacted · from the investigation's findings",
        values: { service: role.service },
      })
    : i18n.translate('xpack.agenticInvestigations.routing.affected.findings', {
        defaultMessage: "From the investigation's findings",
      });
};

/** "A, B and C". */
const joinNames = (nodes: React.ReactNode[]): React.ReactNode[] =>
  nodes.flatMap((node, index) =>
    index === 0
      ? [node]
      : index === nodes.length - 1
        ? [
            i18n.translate('xpack.agenticInvestigations.routing.and', { defaultMessage: ' and ' }),
            node,
          ]
        : [', ', node]
  );

/**
 * Who's involved, in plain sentences, at the top of the Overview tab: who is responsible and why,
 * and who is affected and why. Teams and services open their own flyouts.
 */
export const WhoIsInvolved: React.FC<{ routing: InvestigationRoutingView }> = ({ routing }) => {
  const open = useOpenOwnershipObject();
  const teamLink = (id: string, name: string) => (
    <EuiLink
      key={`team-${id}`}
      onClick={() => open({ kind: 'team', id })}
      data-test-subj={`whoTeam-${id}`}
    >
      {name}
    </EuiLink>
  );
  const serviceLink = (name: string) => (
    <EuiLink
      key={`service-${name}`}
      onClick={() => open({ kind: 'service', id: name })}
      data-test-subj={`whoService-${name}`}
    >
      {name}
    </EuiLink>
  );

  const responsibleLines = routing.responsible.map((role) => {
    const team = teamLink(role.team_id, role.name);
    const service = role.service ?? routing.service;
    if (role.reason === 'alerted_on' && service) {
      return (
        <>
          {team}
          {i18n.translate('xpack.agenticInvestigations.who.alertedOn.before', {
            defaultMessage: ' is responsible because the alert fired on ',
          })}
          {serviceLink(service)}
          {i18n.translate('xpack.agenticInvestigations.who.alertedOn.after', {
            defaultMessage: ', which they own.',
          })}
        </>
      );
    }
    if (role.reason === 'likely_cause' && service) {
      return (
        <>
          {team}
          {i18n.translate('xpack.agenticInvestigations.who.cause.before', {
            defaultMessage: ' is responsible because the cause looks like ',
          })}
          {serviceLink(service)}
          {i18n.translate('xpack.agenticInvestigations.who.cause.after', {
            defaultMessage: ', which they own.',
          })}
        </>
      );
    }
    if (role.reason === 'fallback') {
      return (
        <>
          {team}
          {i18n.translate('xpack.agenticInvestigations.who.fallback', {
            defaultMessage:
              ' is responsible as the fallback team: nobody has confirmed an owner of ',
          })}
          {service ? serviceLink(service) : null}
          {'.'}
        </>
      );
    }
    return (
      <>
        {team}
        {role.set_by_user
          ? i18n.translate('xpack.agenticInvestigations.who.chosenBy', {
              defaultMessage: ' is responsible: {user} chose them.',
              values: { user: role.set_by_user },
            })
          : i18n.translate('xpack.agenticInvestigations.who.chosen', {
              defaultMessage: ' is responsible: a person chose them.',
            })}
      </>
    );
  });
  if (routing.responsible.length === 0) {
    responsibleLines.push(
      routing.service ? (
        <>
          {i18n.translate('xpack.agenticInvestigations.who.nobody.before', {
            defaultMessage: 'Nobody is responsible yet: nobody has confirmed an owner of ',
          })}
          {serviceLink(routing.service)}
          {'.'}
        </>
      ) : (
        <>
          {i18n.translate('xpack.agenticInvestigations.who.nobody', {
            defaultMessage: 'Nobody is responsible yet.',
          })}
        </>
      )
    );
  }

  const affected = routing.affected;
  const affectedServices = [
    ...new Set(affected.map(({ service }) => service).filter(Boolean) as string[]),
  ];

  return (
    <div
      css={css`
        display: flex;
        flex-direction: column;
        gap: 4px;
        margin-block-end: 12px;
      `}
      data-test-subj="investigationWhoIsInvolved"
    >
      <EuiTitle size="xxs">
        <h3>
          {i18n.translate('xpack.agenticInvestigations.who.title', {
            defaultMessage: "Who's involved",
          })}
        </h3>
      </EuiTitle>
      {responsibleLines.map((line, index) => (
        <EuiText size="s" key={`r${index}`} data-test-subj="whoResponsibleLine">
          {line}
        </EuiText>
      ))}
      {affected.length > 0 ? (
        <EuiText size="s" data-test-subj="whoAffectedLine">
          {joinNames(affected.map(({ team_id: id, name }) => teamLink(id, name)))}
          {affected.length === 1
            ? i18n.translate('xpack.agenticInvestigations.who.affectedOne', {
                defaultMessage: ' is affected',
              })
            : i18n.translate('xpack.agenticInvestigations.who.affectedMany', {
                defaultMessage: ' are affected',
              })}
          {affectedServices.length > 0 ? (
            <>
              {i18n.translate('xpack.agenticInvestigations.who.because', {
                defaultMessage: ' because ',
              })}
              {joinNames(affectedServices.map(serviceLink))}
              {affectedServices.length === 1
                ? i18n.translate('xpack.agenticInvestigations.who.wasImpacted', {
                    defaultMessage: ' was impacted',
                  })
                : i18n.translate('xpack.agenticInvestigations.who.wereImpacted', {
                    defaultMessage: ' were impacted',
                  })}
            </>
          ) : null}
          {i18n.translate('xpack.agenticInvestigations.who.fromFindings', {
            defaultMessage: " (from the investigation's findings).",
          })}
        </EuiText>
      ) : null}
      {affected.some(({ was_responsible_until: until }) => until)
        ? affected
            .filter(({ was_responsible_until: until }) => until)
            .map(({ team_id: id, name, was_responsible_until: until }) => (
              <EuiText size="xs" color="subdued" key={`w${id}`}>
                {name}{' '}
                {i18n.translate('xpack.agenticInvestigations.who.wasResponsible', {
                  defaultMessage: 'was responsible until',
                })}{' '}
                {new Date(until!).toLocaleString()}
              </EuiText>
            ))
        : null}
    </div>
  );
};
