/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IconType } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { EvidenceItem, EvidenceItemLink } from '../../components/ui/evidence_tab';
import type { EvidenceLink, EvidenceMethod, EvidenceRow } from './evidence_rows';
import {
  AGENT_ID,
  NIGHTSHIFT_AGENT_LABEL,
  knownSource,
  resolveObservationSource,
} from './observation_source';
import { FIELD_LABELS } from './to_confirm';

/**
 * Turns a team's or service's evidence rows into the Evidence tab's items: one event per row.
 * Source is always the connector or system it was read in (GitHub, Elasticsearch, a person...).
 * Learned in is how it was found (an investigation, a scan, an import, the UI...). The agent that
 * reported it is never a source. Investigations and wiki entries of their own are left out.
 */

interface Resolved {
  name: string;
  icon: IconType;
  type?: string;
}

const PERSON = i18n.translate('xpack.nightshift.evidenceItems.person', {
  defaultMessage: 'A person',
});

const FALLBACK_ICON: IconType = 'plugs';

/** Where nothing says which system it was read in: never the agent that reported it. */
const UNKNOWN_SOURCE = {
  id: 'unknown',
  label: i18n.translate('xpack.nightshift.evidenceItems.unknownSource', {
    defaultMessage: 'Not recorded',
  }),
  icon: 'question' as IconType,
};

const NIGHTSHIFT_SOURCE = {
  id: 'nightshift',
  label: 'Nightshift',
  icon: 'sparkles' as IconType,
};

const reportedBy = (reporter: string) =>
  i18n.translate('xpack.nightshift.evidenceItems.reportedBy', {
    defaultMessage: 'Reported by {reporter}',
    values: { reporter },
  });

/** How it was found, for the Learned in column. Never a connector name. */
export const methodLabel = (method: EvidenceMethod): string => {
  const named = method.label?.trim();
  const generic =
    named && ['investigation', 'scan', 'chat', 'import'].includes(named.toLowerCase())
      ? undefined
      : named;
  switch (method.kind) {
    case 'investigation':
      return (
        generic ??
        i18n.translate('xpack.nightshift.evidenceItems.method.investigation', {
          defaultMessage: 'Investigation',
        })
      );
    case 'scan':
      return (
        generic ??
        i18n.translate('xpack.nightshift.evidenceItems.method.scan', {
          defaultMessage: 'Scan',
        })
      );
    case 'chat':
      return (
        generic ??
        i18n.translate('xpack.nightshift.evidenceItems.method.chat', {
          defaultMessage: 'Chat',
        })
      );
    case 'import':
      return i18n.translate('xpack.nightshift.evidenceItems.method.import', {
        defaultMessage: 'Import',
      });
    case 'ui':
      return i18n.translate('xpack.nightshift.evidenceItems.method.ui', {
        defaultMessage: 'Edited in the UI',
      });
    case 'api':
      return i18n.translate('xpack.nightshift.evidenceItems.method.api', {
        defaultMessage: 'Set via API',
      });
    case 'telemetry':
      return i18n.translate('xpack.nightshift.evidenceItems.method.telemetry', {
        defaultMessage: 'Seen in data',
      });
    default:
      return generic ?? method.kind;
  }
};

/** Systems with a page for what was read: a row from one of them without a link is a gap. */
const needsLink = (id: string) => ['github', 'pagerduty', 'rootly'].includes(id);

const openIn = (link: EvidenceLink, system: string | undefined): EvidenceLink =>
  link.url && system
    ? {
        ...link,
        label: i18n.translate('xpack.nightshift.evidenceItems.openIn', {
          defaultMessage: 'Open in {source}',
          values: { source: system },
        }),
      }
    : link;

const isMark = (key: string) =>
  key === 'mark' || key === 'created' || key === 'previously_dismissed';
const isLeftOut = (key: string) =>
  key.startsWith('wiki:') || key === 'investigations' || key.startsWith('alias:');
const isInvestigationRow = (row: EvidenceRow) =>
  row.key === 'learned:investigation' ||
  row.key === 'source:investigation' ||
  row.source === 'investigation';

/** "Owner: Risk", "Kind: service": built from the field and value, not from the long text. */
export const observedSummary = (field: string, value: string): string =>
  i18n.translate('xpack.nightshift.evidenceItems.fieldValue', {
    defaultMessage: '{field}: {value}',
    values: { field: FIELD_LABELS[field] ?? field, value },
  });

export const toEvidenceItems = (
  rows: readonly EvidenceRow[],
  {
    resolve,
    linkOf,
  }: {
    /** A source's logo and name, from the connected sources, for a known id or a name. */
    resolve: (source: string) => Resolved;
    linkOf: (link: EvidenceLink) => EvidenceItemLink;
  }
): EvidenceItem[] => {
  const merged = new Map<string, EvidenceItem>();

  for (const row of rows) {
    if (isLeftOut(row.key)) {
      continue;
    }
    const method = row.method ? methodLabel(row.method) : undefined;
    if (isMark(row.key)) {
      const fromPerson = !row.source || row.source === 'person';
      const found = fromPerson ? undefined : resolveObservationSource({ source: row.source! });
      // An agent that found it is the reporter, not a system: say so under "Unknown source".
      if (found?.id === AGENT_ID) {
        merged.set(row.key, {
          key: row.key,
          title: i18n.translate('xpack.nightshift.evidenceItems.foundByAgentTitle', {
            defaultMessage: 'Found, but the system it was read in was not recorded',
          }),
          note: reportedBy(NIGHTSHIFT_AGENT_LABEL),
          source: UNKNOWN_SOURCE,
          method:
            method ??
            i18n.translate('xpack.nightshift.evidenceItems.method.agent', {
              defaultMessage: 'Nightshift agent',
            }),
          at: row.at,
          links: [],
        });
        continue;
      }
      const shown = found ? resolve(found.id) : undefined;
      const markSource = found
        ? {
            id: found.id,
            label: knownSource(found.id).known ? found.label : shown!.name,
            icon: shown!.icon,
          }
        : undefined;
      merged.set(row.key, {
        key: row.key,
        title: row.title ?? row.text,
        source: found
          ? {
              id: found.id,
              label: knownSource(found.id).known ? found.label : shown!.name,
              icon: shown!.icon,
            }
          : row.source
            ? { id: 'person', label: PERSON, icon: 'user' }
            : NIGHTSHIFT_SOURCE,
        method:
          method ??
          (fromPerson
            ? i18n.translate('xpack.nightshift.evidenceItems.method.ui', {
                defaultMessage: 'Edited in the UI',
              })
            : undefined),
        at: row.at,
        links: row.links.map((link) => linkOf(openIn(link, markSource?.label))),
        ...(row.detail ? { detail: row.detail } : {}),
        ...(markSource && needsLink(markSource.id) && row.links.length === 0
          ? { missingLink: true }
          : {}),
      });
      continue;
    }
    if (isInvestigationRow(row)) {
      // How = investigation; Source = Nightshift (it learned it), never "Investigation".
      merged.set(row.key, {
        key: row.key,
        title:
          row.title ??
          i18n.translate('xpack.nightshift.evidenceItems.foundDuringInvestigation', {
            defaultMessage: 'Found during an investigation',
          }),
        source: NIGHTSHIFT_SOURCE,
        method:
          method ??
          i18n.translate('xpack.nightshift.evidenceItems.method.investigation', {
            defaultMessage: 'Investigation',
          }),
        at: row.at,
        links: row.links.map((link) => linkOf(link)),
        ...((row.detail ?? row.observed?.evidence)
          ? { detail: row.detail ?? row.observed?.evidence }
          : {}),
      });
      continue;
    }
    const isData = row.key.startsWith('data:');
    const observed = row.observed;
    const resolved = isData
      ? resolveObservationSource({ source: 'elasticsearch', evidence_source: 'elasticsearch' })
      : resolveObservationSource({
          source: row.source ?? '',
          evidence_source: observed?.evidenceSource,
          evidence: observed?.evidence,
          url: row.links.find(({ url }) => url)?.url,
        });
    const isAgentOnly = resolved.id === AGENT_ID;
    const shown = resolve(resolved.id);
    const own = knownSource(resolved.id);
    // A system we know is named as we name it; anything else, by the connector's own name.
    const label = own.known ? resolved.label : shown.name;
    const icon = shown.icon === FALLBACK_ICON && own.icon ? own.icon : shown.icon;
    const source = isAgentOnly
      ? UNKNOWN_SOURCE
      : row.source === 'unknown' || resolved.id === 'unknown'
        ? UNKNOWN_SOURCE
        : resolved.id === 'nightshift'
          ? NIGHTSHIFT_SOURCE
          : { id: resolved.id, label, icon };
    const note = isAgentOnly ? NIGHTSHIFT_AGENT_LABEL : (resolved.viaAgent ?? row.reportedBy);
    // An investigation that learned it is how, not where: its link sits with the evidence's own.
    const runLinks: EvidenceLink[] =
      row.method?.kind === 'investigation' && row.method.id && !isData
        ? [
            {
              label: i18n.translate('xpack.nightshift.evidenceItems.openInvestigation', {
                defaultMessage: 'Open investigation',
              }),
              app: 'nightshift',
              path: `/investigations?investigationId=${encodeURIComponent(row.method.id)}&rangeFrom=now-90d`,
            },
          ]
        : [];
    const links = [...row.links, ...runLinks].map((link) =>
      link.url && source.id !== 'unknown'
        ? linkOf({
            ...link,
            label: i18n.translate('xpack.nightshift.evidenceItems.openIn', {
              defaultMessage: 'Open in {source}',
              values: { source: source.label },
            }),
          })
        : linkOf(link)
    );
    const title = isData
      ? (row.title ?? row.text)
      : observed
        ? observed.summary?.trim() || observedSummary(observed.field, observed.value)
        : row.text;
    // One row per source, field and value: "reported" and "suggested" are the same thing seen.
    const key = observed
      ? `${source.id}|${observed.field}|${observed.value}`.toLowerCase()
      : row.key;
    const rawDetail = observed?.evidence ?? row.detail;
    const detail = rawDetail && rawDetail.trim() !== title ? rawDetail : undefined;
    const connector = observed?.connectorName?.trim() || observed?.connectorId?.trim() || undefined;
    const item: EvidenceItem = {
      key,
      title,
      source,
      method:
        method ??
        (isData
          ? i18n.translate('xpack.nightshift.evidenceItems.method.telemetry', {
              defaultMessage: 'Seen in data',
            })
          : undefined),
      ...(connector ? { connector } : {}),
      note: note ? reportedBy(note) : undefined,
      detail,
      at: row.at,
      links,
      // GitHub, PagerDuty and Rootly always have a page: say so when none was recorded.
      ...(needsLink(source.id) && links.length === 0 ? { missingLink: true } : {}),
    };
    const before = merged.get(key);
    if (!before) {
      merged.set(key, item);
      continue;
    }
    const newer = (item.at ?? '') > (before.at ?? '');
    const [base, other] = newer ? [item, before] : [before, item];
    const hrefs = new Set((base.links ?? []).map(({ href }) => href));
    merged.set(key, {
      ...base,
      detail: base.detail ?? other.detail,
      method: base.method ?? other.method,
      connector: base.connector ?? other.connector,
      links: [...(base.links ?? []), ...(other.links ?? []).filter(({ href }) => !hrefs.has(href))],
    });
  }
  const all = [...merged.values()];
  // "Found by the agent" with no system adds nothing once another row names a system.
  const named = all.some(({ source }) => source.id !== 'unknown');
  return named
    ? all.filter(
        ({ key, source }) => source.id !== 'unknown' || !(isMark(key) || key === 'source:unknown')
      )
    : all;
};
