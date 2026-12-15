/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';

/** The agentic investigations list API, which filters by the subjects an investigation holds. */
const INVESTIGATIONS_API_PATH = '/internal/investigations/investigations';
const INVESTIGATIONS_API_VERSION = '1';
/** The API takes at most 20 subject ids per request and 100 investigations per page. */
const MAX_SUBJECT_IDS_PER_REQUEST = 20;
const PER_PAGE = 100;

interface InvestigationSummary {
  id: string;
  title: string;
  title_pending?: boolean;
  subjects: Array<{ type: string; id: string }>;
}

interface ListInvestigationsResponse {
  results: InvestigationSummary[];
}

const UNTITLED = i18n.translate('xpack.alertingV2.annotationClickPopover.untitledInvestigation', {
  defaultMessage: 'Untitled investigation',
});

/**
 * Titles of the investigations each episode is a subject of, by episode ID. Episodes in no
 * investigation map to an empty list. Resolves to undefined when the investigations API is not
 * available or the user cannot read it, so the popover leaves the row out.
 */
export const fetchEpisodeInvestigations = async (
  http: HttpStart,
  episodeIds: string[]
): Promise<Record<string, string[]> | undefined> => {
  const titlesByEpisode: Record<string, string[]> = Object.fromEntries(
    episodeIds.map((id) => [id, []])
  );
  try {
    for (let start = 0; start < episodeIds.length; start += MAX_SUBJECT_IDS_PER_REQUEST) {
      const ids = episodeIds.slice(start, start + MAX_SUBJECT_IDS_PER_REQUEST);
      const { results } = await http.get<ListInvestigationsResponse>(INVESTIGATIONS_API_PATH, {
        version: INVESTIGATIONS_API_VERSION,
        query: { subject_type: 'alert', subject_id: ids, per_page: PER_PAGE },
      });
      for (const { title, title_pending: isTitlePending, subjects } of results) {
        const label = isTitlePending || !title ? UNTITLED : title;
        for (const { type, id } of subjects) {
          if (type === 'alert' && titlesByEpisode[id]) {
            titlesByEpisode[id].push(label);
          }
        }
      }
    }
    return titlesByEpisode;
  } catch {
    return undefined;
  }
};
