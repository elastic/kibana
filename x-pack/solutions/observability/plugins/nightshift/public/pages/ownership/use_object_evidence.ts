/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { i18n } from '@kbn/i18n';
import type { EvidenceItem, EvidenceItemLink } from '../../components/ui/evidence_tab';
import { useInAppClick } from '../../components/ui/service_link';
import { useKibana } from '../../hooks/use_kibana';
import { useInvestigationUrl } from '../knowledge/wiki/details_panel';
import { useConnectedSources } from './connected_sources';
import { investigationItems, toEvidenceItems } from './evidence_items';
import type { EvidenceLink, EvidenceRow } from './evidence_rows';
import { useRecentInvestigations } from './investigations_section';

/** A team's or service's Evidence tab items: its evidence rows and its newest investigations. */
export const useObjectEvidence = (
  rows: readonly EvidenceRow[],
  filter: { team: string } | { service: string },
  investigationTotal?: number
): { items: EvidenceItem[]; viewAll: { investigations: EvidenceItemLink } } => {
  const { application } = useKibana().services;
  const inAppClick = useInAppClick();
  const investigationUrl = useInvestigationUrl();
  const { resolve, toConnector } = useConnectedSources();
  const { investigations, count, href } = useRecentInvestigations(filter, investigationTotal);
  const linkOf = (link: EvidenceLink): EvidenceItemLink => {
    if (link.url) {
      return { label: link.label, href: link.url, external: true };
    }
    const target = application.getUrlForApp(
      link.app === 'nightshift' || !link.app ? NIGHTSHIFT_APP_ID : link.app,
      { path: link.path ?? '' }
    );
    return { label: link.label, href: target, onClick: inAppClick(target) };
  };
  const open = i18n.translate('xpack.nightshift.objectEvidence.open', { defaultMessage: 'Open' });
  const items = [
    ...toEvidenceItems(rows, {
      resolve: (source) => resolve(toConnector(source) ?? source),
      linkOf,
    }),
    ...investigationItems(investigations, (id) => {
      const target = investigationUrl(id);
      return { label: open, href: target, onClick: inAppClick(target) };
    }),
  ];
  return {
    items,
    viewAll: {
      investigations: {
        label: i18n.translate('xpack.nightshift.objectEvidence.viewAllInvestigations', {
          defaultMessage: 'View all {count}',
          values: { count },
        }),
        href,
        onClick: inAppClick(href),
      },
    },
  };
};
