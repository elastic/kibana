/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiLink, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { i18n } from '@kbn/i18n';
import { FormattedRelative } from '@kbn/i18n-react';
import React from 'react';
import { SeverityBadge } from '../../../components/ui/severity_badge';
import { TeamLink } from '../../../components/ui/team_link';
import { useFetchInvestigations } from '../../../data/investigations/use_fetch_investigations';
import { useTeams } from '../../../data/ownership/use_ownership';
import { useKibana } from '../../../hooks/use_kibana';
import { ServiceOwnerPanel } from './ownership_panel';
import { WikiPageView } from './page_view';
import type { WikiPageSummary } from './types';

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const NO_NOTES = i18n.translate('xpack.nightshift.service.noNotes', {
  defaultMessage: 'No notes yet',
});

/** The service's recent open investigations, each opening in the Investigations page. */
export const ServiceInvestigations = ({ service }: { service: string }) => {
  const { application } = useKibana().services;
  const { data: ownership } = useTeams();
  const { investigations, isInitialLoading } = useFetchInvestigations({
    inProgress: false,
    status: 'open',
    services: [service],
    perPage: 10,
  });
  const names = new Map((ownership?.teams ?? []).map((team) => [team.slug, team.name]));
  const allUrl = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: `/investigations?service=${encodeURIComponent(service)}&rangeFrom=now-90d`,
  });

  return (
    <div data-test-subj="nightshiftServiceInvestigations">
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem>
          <EuiTitle size="xs">
            <h3>
              {i18n.translate('xpack.nightshift.service.investigations', {
                defaultMessage: 'Open investigations',
              })}
            </h3>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiLink href={allUrl}>
            {i18n.translate('xpack.nightshift.service.viewAll', {
              defaultMessage: 'View all',
            })}
          </EuiLink>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      {investigations.length === 0 ? (
        <EuiText size="s" color="subdued">
          {isInitialLoading
            ? i18n.translate('xpack.nightshift.service.loading', { defaultMessage: 'Loading…' })
            : i18n.translate('xpack.nightshift.service.noInvestigations', {
                defaultMessage: 'No open investigations',
              })}
        </EuiText>
      ) : (
        investigations.map((investigation) => (
          <EuiFlexGroup
            key={investigation.id}
            gutterSize="m"
            alignItems="center"
            responsive={false}
            css={{ padding: '4px 0' }}
          >
            <EuiFlexItem>
              <EuiLink
                href={application.getUrlForApp(NIGHTSHIFT_APP_ID, {
                  path: `/investigations?investigationId=${investigation.id}&rangeFrom=now-90d`,
                })}
              >
                {investigation.title || investigation.id}
              </EuiLink>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <SeverityBadge severity={investigation.metadata.severity} textSize="s" />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                {investigation.metadata.team ? (
                  <TeamLink
                    slug={investigation.metadata.team}
                    name={names.get(investigation.metadata.team)}
                  />
                ) : null}
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                <FormattedRelative value={investigation.updated_at} />
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        ))
      )}
    </div>
  );
};

/**
 * A service's entry: who owns it, its open investigations and, when the wiki has a page for it,
 * the wiki's notes. It works for any service, including ones the wiki has no page for.
 */
export const ServiceView = ({
  service,
  pages,
  canManage,
  onSelectPage,
  hideMeta = false,
}: {
  service: string;
  pages: WikiPageSummary[];
  canManage: boolean;
  onSelectPage: (id: string) => void;
  hideMeta?: boolean;
}) => {
  const page = pages.find(
    (candidate) =>
      candidate.entity_type === 'service' &&
      candidate.status !== 'archived' &&
      (sameName(candidate.title, service) || candidate.id.endsWith(`_${service.toLowerCase()}`))
  );

  return (
    <div data-test-subj="nightshiftServiceView">
      {page ? (
        <WikiPageView
          pageId={page.id}
          canManage={canManage}
          hideMeta={hideMeta}
          onArchived={() => onSelectPage('')}
        />
      ) : (
        <>
          <EuiTitle size="s">
            <h2>{service}</h2>
          </EuiTitle>
          <EuiSpacer size="m" />
          <ServiceOwnerPanel service={service} canManage={canManage} />
          <EuiSpacer size="l" />
          <EuiText size="s" color="subdued">
            {NO_NOTES}
          </EuiText>
        </>
      )}
      <EuiSpacer size="l" />
      <ServiceInvestigations service={service} />
    </div>
  );
};
