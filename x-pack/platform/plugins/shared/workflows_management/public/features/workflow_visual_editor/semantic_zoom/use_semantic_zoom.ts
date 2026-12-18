/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo, useState } from 'react';
import type { WorkflowYaml } from '@kbn/workflows';
import type { SemanticLevel } from './apply_semantic_clusters';
import { applySemanticClusters } from './apply_semantic_clusters';
import { getSemanticSource, type SemanticSource } from './get_semantic_source';
import { hashString } from './hash_string';
import { getSemanticLevel, LEVEL_ZOOM_SCALE, MIN_STEPS_TO_FOLD } from './semantic_zoom_levels';
import { describeWorkflowSteps } from './step_descriptor';
import { getFallbackDescription, useClusterSummaries } from './use_cluster_summaries';
import type { OnDeviceModel } from './use_on_device_model';
import { useOnDeviceModel } from './use_on_device_model';
import { useSemanticTags } from './use_semantic_tags';

export interface SemanticZoom {
  readonly level: SemanticLevel;
  /** The workflow to draw: a copy with a section around each folded cluster at levels 1 and 2. */
  readonly workflow: WorkflowYaml | undefined;
  /** Names of the folded sections that exist only for this view: the ones drawn as a card. */
  readonly virtualSectionNames: ReadonlySet<string>;
  /** Opens a folded section to show its steps, or folds an opened one again. */
  readonly toggleVirtualSection: (name: string) => void;
  /** Changes when the level, or what is folded, changes: the layout moves under the viewport. */
  readonly lodKey: string | undefined;
  /** How much larger than the unfolded graph the current level is shown; see `LEVEL_ZOOM_SCALE`. */
  readonly lodZoomScale: number;
  /** Takes the zoom with the current level's scale already taken out. */
  readonly onZoomEnd: (zoom: number) => void;
  readonly model: OnDeviceModel;
  /** Whether the on-device model or the fallback rules are tagging the steps, for the user to see. */
  readonly source: SemanticSource;
}

const NO_NAMES: ReadonlySet<string> = new Set();

/**
 * Folds the graph into cards of related, adjacent steps as the user zooms out. The tag of each
 * step comes from the on-device model where there is one, and from rules until it answers.
 */
export const useSemanticZoom = ({
  workflow,
  enabled,
}: {
  workflow: WorkflowYaml | undefined;
  enabled: boolean;
}): SemanticZoom => {
  const [zoomLevel, setZoomLevel] = useState<SemanticLevel>(0);
  // The sections opened by hand, for the level they were opened at; see below.
  const [opened, setOpened] = useState<{ level: SemanticLevel; names: ReadonlySet<string> }>({
    level: 0,
    names: NO_NAMES,
  });
  const model = useOnDeviceModel(enabled);
  const { session, enqueue } = model;

  const descriptors = useMemo(
    () => (enabled ? describeWorkflowSteps(workflow) : []),
    [enabled, workflow]
  );
  const { tagOf, stats: tagStats } = useSemanticTags({ descriptors, session, enqueue });

  const level: SemanticLevel =
    enabled && workflow && descriptors.length >= MIN_STEPS_TO_FOLD ? zoomLevel : 0;

  // The first pass finds the clusters, so the second can describe them with the model's words.
  const clusters = useMemo(
    () =>
      workflow
        ? applySemanticClusters({
            workflow,
            level,
            tagOf,
            describe: getFallbackDescription,
          }).clusters
        : [],
    [workflow, level, tagOf]
  );
  const { describeCluster, stats: summaryStats } = useClusterSummaries({
    clusters,
    descriptors,
    session,
    enqueue,
  });
  const { availability, startFailed, progress } = model;
  const source = useMemo(
    () =>
      getSemanticSource({
        availability,
        startFailed,
        progress,
        hasSession: session !== undefined,
        tags: tagStats,
        cards: summaryStats,
      }),
    [availability, startFailed, progress, session, tagStats, summaryStats]
  );

  const view = useMemo(
    () =>
      workflow
        ? applySemanticClusters({ workflow, level, tagOf, describe: describeCluster })
        : undefined,
    [workflow, level, tagOf, describeCluster]
  );

  // Another level folds different steps, so a change of level starts every section folded again.
  if (opened.level !== level) setOpened({ level, names: NO_NAMES });
  const openedNames = opened.names;
  const virtualSectionNames = useMemo(() => {
    const folded = view?.clusters.filter(({ id }) => !openedNames.has(id)) ?? [];
    return folded.length > 0 ? new Set(folded.map(({ id }) => id)) : NO_NAMES;
  }, [view, openedNames]);
  const toggleVirtualSection = useCallback(
    (name: string) =>
      setOpened((current) => {
        const names = new Set(current.names);
        if (!names.delete(name)) names.add(name);
        return { level: current.level, names };
      }),
    []
  );
  const lodKey = useMemo(
    () => (enabled ? `${level}:${hashString([...virtualSectionNames].sort().join())}` : undefined),
    [enabled, level, virtualSectionNames]
  );

  const onZoomEnd = useCallback(
    (zoom: number) => setZoomLevel((current) => getSemanticLevel(current, zoom)),
    []
  );

  return {
    level,
    workflow: view?.workflow ?? workflow,
    virtualSectionNames,
    toggleVirtualSection,
    lodKey,
    lodZoomScale: LEVEL_ZOOM_SCALE[level],
    onZoomEnd,
    model,
    source,
  };
};
