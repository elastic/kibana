/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IconType } from '@elastic/eui';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import type {
  EvidenceItem,
  EvidenceItemLink,
  EvidenceKind,
} from '../../components/ui/evidence_tab';
import type { EvidenceLink, EvidenceRow } from './evidence_rows';
import { relativeTime } from './seen_in_data';

/** Turns a team's or service's evidence rows into the Evidence tab's items. */

interface Resolved {
  name: string;
  icon: IconType;
  type?: string;
}

const kindOf = (key: string): EvidenceKind | undefined => {
  if (key === 'mark' || key === 'previously_dismissed') {
    return 'status';
  }
  if (key.startsWith('data:')) {
    return 'data';
  }
  if (key.startsWith('wiki:')) {
    return 'wiki';
  }
  // The single "used by N investigations" row: the tab lists the investigations themselves.
  if (key === 'investigations') {
    return undefined;
  }
  return 'sources';
};

export const toEvidenceItems = (
  rows: readonly EvidenceRow[],
  {
    resolve,
    linkOf,
  }: {
    /** A source's name, logo and connector type. */
    resolve: (source: string) => Resolved;
    linkOf: (link: EvidenceLink) => EvidenceItemLink;
  }
): EvidenceItem[] =>
  rows.flatMap((row): EvidenceItem[] => {
    const kind = kindOf(row.key);
    if (!kind) {
      return [];
    }
    const links = row.links.map(linkOf);
    if (kind === 'sources' && row.source) {
      const source = resolve(row.source);
      return [
        {
          key: row.key,
          kind,
          icon: source.icon,
          iconLabel: source.name,
          title: source.name,
          titleNote: source.type,
          detail: row.text,
          at: row.at,
          links,
        },
      ];
    }
    return [
      {
        key: row.key,
        kind,
        icon: kind === 'status' ? 'info' : kind === 'data' ? 'inspect' : 'documentation',
        title: row.text,
        at: row.at,
        links,
      },
    ];
  });

const SEVERITY_COLORS: Record<string, string> = {
  critical: 'danger',
  high: 'danger',
  medium: 'warning',
  low: 'primary',
};

/** One row per investigation: its severity dot, its title, when it ran, a link to open it. */
export const investigationItems = (
  investigations: readonly InvestigationSummary[],
  linkOf: (id: string) => EvidenceItemLink
): EvidenceItem[] =>
  investigations.map((item) => ({
    key: `investigation:${item.id}`,
    kind: 'investigations',
    icon: 'dot',
    iconColor: SEVERITY_COLORS[item.metadata?.severity ?? ''] ?? 'subdued',
    iconLabel: item.metadata?.severity,
    title:
      item.title && !item.title_pending
        ? item.title
        : (item.subjects[0]?.summary ??
          i18n.translate('xpack.nightshift.evidenceItems.investigation', {
            defaultMessage: 'Investigation',
          })),
    detail: item.in_progress
      ? i18n.translate('xpack.nightshift.evidenceItems.running', { defaultMessage: 'Running' })
      : relativeTime(item.updated_at),
    at: item.updated_at,
    links: [linkOf(item.id)],
  }));
