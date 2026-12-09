/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import type { EvidenceItem, EvidenceItemLink } from '../../components/ui/evidence_tab';
import { useInAppClick } from '../../components/ui/service_link';
import { useKibana } from '../../hooks/use_kibana';
import { useConnectedSources } from './connected_sources';
import { toEvidenceItems } from './evidence_items';
import type { EvidenceLink, EvidenceRow } from './evidence_rows';

/**
 * A team's or service's Evidence tab items: where it was seen, by source. Its investigations are
 * in the Overview and its wiki entries in Knowledge, so they are not listed here.
 */
export const useObjectEvidence = (
  rows: readonly EvidenceRow[],
  // Kept for the callers; the investigations moved out of this tab.
  _filter?: { team: string } | { service: string },
  _investigationTotal?: number
): { items: EvidenceItem[]; viewAll: Record<string, EvidenceItemLink> } => {
  const { application } = useKibana().services;
  const inAppClick = useInAppClick();
  const { resolve, toConnector } = useConnectedSources();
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
  return {
    items: toEvidenceItems(rows, {
      // Elasticsearch is the data itself, which the connected sources helper knows by its own id.
      resolve: (id) => resolve(id === 'elasticsearch' ? id : (toConnector(id) ?? id)),
      linkOf,
    }),
    viewAll: {},
  };
};
