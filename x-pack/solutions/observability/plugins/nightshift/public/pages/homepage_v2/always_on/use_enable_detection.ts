/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { RecommendedSource } from '@kbn/nightshift-sources-plugin/public';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import {
  useCreateSources,
  type SourceDraftToCreate,
} from '../../../data/sources/use_create_sources';
import { useFetchSources } from '../../../data/sources/use_fetch_sources';
import { useRecommendedSources } from '../../../data/sources/use_recommended_sources';
import { useBlocksNewActivity } from '../../../data/maintenance/use_significant_events_maintenance';
import { useKibana } from '../../../hooks/use_kibana';

const SOURCES_UNKNOWN_REASON = i18n.translate(
  'xpack.nightshift.homepageV2.detections.sourcesUnknownReason',
  { defaultMessage: 'Could not load your sources. Reload the page to try again.' }
);

/** Turns recommended sources into enabled source drafts, the same payload the setup table sends. */
export const toSourceDrafts = (
  recommendations: readonly RecommendedSource[]
): SourceDraftToCreate[] =>
  recommendations.map(({ id, title, description, tags, esql }) => ({
    draftId: id,
    title,
    description: description?.trim() ? description : undefined,
    tags,
    esql,
    enabled: true,
  }));

export interface EnableDetection {
  readonly sources: readonly NightshiftSource[];
  readonly recommendations: readonly RecommendedSource[];
  readonly isLoading: boolean;
  readonly isEnabled: boolean;
  readonly isEnabling: boolean;
  /** Why turning detection on is blocked, if it is. */
  readonly disabledReason: string | undefined;
  readonly enable: () => void;
}

export const useEnableDetection = (noPermissionReason: string): EnableDetection => {
  const { application } = useKibana().services;
  const { canManageAndConfigure } = getNightshiftCapabilities(application.capabilities.nightshift);
  const sources = useFetchSources();
  const recommendations = useRecommendedSources();
  const createSources = useCreateSources({ successContext: 'detection' });
  const { isBlocked, activityBlockTooltip } = useBlocksNewActivity();
  const recommended = recommendations.data ?? [];
  // Without the current list, enabling could re-create sources the space already has.
  const disabledReason = !canManageAndConfigure
    ? noPermissionReason
    : sources.isError
      ? SOURCES_UNKNOWN_REASON
      : isBlocked
        ? activityBlockTooltip
        : undefined;

  return {
    sources: sources.data ?? [],
    recommendations: recommended,
    isLoading: sources.isInitialLoading || recommendations.isInitialLoading,
    isEnabled: (sources.data?.length ?? 0) > 0,
    isEnabling: createSources.isLoading,
    disabledReason,
    enable: () => {
      if (disabledReason || createSources.isLoading || recommended.length === 0) return;
      createSources.mutate(toSourceDrafts(recommended));
    },
  };
};
