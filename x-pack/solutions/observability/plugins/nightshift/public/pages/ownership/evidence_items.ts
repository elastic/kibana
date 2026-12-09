/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IconType } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { EvidenceItem, EvidenceItemLink } from '../../components/ui/evidence_tab';
import type { EvidenceLink, EvidenceRow } from './evidence_rows';
import { AGENT_ID, knownSource, resolveObservationSource } from './observation_source';
import { FIELD_LABELS } from './to_confirm';

/**
 * Turns a team's or service's evidence rows into the Evidence tab's items: one event per row, each
 * tagged with the system it was seen in (never the agent that reported it), the marks (found,
 * confirmed) among them.
 * Investigations and wiki entries are not evidence of where it was seen, so they are left out.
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

const isMark = (key: string) =>
  key === 'mark' || key === 'created' || key === 'previously_dismissed';
const isLeftOut = (key: string) =>
  key.startsWith('wiki:') || key === 'investigations' || key.startsWith('alias:');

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
    if (isMark(row.key)) {
      const fromPerson = !row.source || row.source === 'person';
      const found = fromPerson ? undefined : resolveObservationSource({ source: row.source! });
      const shown = found ? resolve(found.id) : undefined;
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
            ? { id: 'person', label: row.actor ?? PERSON, icon: 'user' }
            : { id: 'nightshift', label: 'Nightshift', icon: 'sparkles' },
        at: row.at,
        links: [],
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
    const shown = resolve(resolved.id);
    const own = knownSource(resolved.id);
    // A system we know is named as we name it; anything else, by the connector's own name.
    const label = own.known || resolved.id === AGENT_ID ? resolved.label : shown.name;
    const icon = shown.icon === FALLBACK_ICON && own.icon ? own.icon : shown.icon;
    const links = row.links.map((link) =>
      link.url
        ? linkOf({
            ...link,
            label: i18n.translate('xpack.nightshift.evidenceItems.openIn', {
              defaultMessage: 'Open in {source}',
              values: { source: label },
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
      ? `${resolved.id}|${observed.field}|${observed.value}`.toLowerCase()
      : row.key;
    const detail =
      observed?.evidence && observed.evidence.trim() !== title ? observed.evidence : undefined;
    const item: EvidenceItem = {
      key,
      title,
      source: { id: resolved.id, label, icon },
      detail,
      at: row.at,
      links,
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
      links: [...(base.links ?? []), ...(other.links ?? []).filter(({ href }) => !hrefs.has(href))],
    });
  }
  return [...merged.values()];
};
