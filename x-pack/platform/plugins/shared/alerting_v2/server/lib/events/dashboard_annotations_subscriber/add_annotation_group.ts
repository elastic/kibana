/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERT_EPISODES_RULE_IDS_PARAM } from '../../../../common/alert_episode_annotations';

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const ANNOTATION_LAYER_TYPES = new Set(['annotations', 'annotation_group']);

/** A data layer plots against time when its x axis is a date histogram, or it is an ES|QL layer. */
const isTimeSeriesDataLayer = (layer: unknown): boolean => {
  if (!isObject(layer) || ANNOTATION_LAYER_TYPES.has(String(layer.type))) {
    return false;
  }
  const { x, data_source: dataSource } = layer;
  if (isObject(x) && x.operation === 'date_histogram') {
    return true;
  }
  // The type of an ES|QL x column is not known here, so ES|QL layers get the benefit of the doubt.
  return isObject(dataSource) && dataSource.type === 'esql' && isObject(x);
};

const isGroupLayer = (layer: unknown, groupId: string): layer is JsonObject =>
  isObject(layer) && layer.type === 'annotation_group' && layer.group_id === groupId;

/** The rules a group layer is scoped to, or undefined when it shows every rule (or only tags). */
const getScopedRuleIds = (layer: JsonObject): string[] | undefined => {
  const { params } = layer;
  const ruleIds = isObject(params) ? params[ALERT_EPISODES_RULE_IDS_PARAM] : undefined;
  return Array.isArray(ruleIds) ? ruleIds.filter((id): id is string => typeof id === 'string') : [];
};

const hasNoParams = (layer: JsonObject): boolean =>
  !isObject(layer.params) || Object.keys(layer.params).length === 0;

const withRuleIds = (layer: JsonObject, ruleIds: string[]): JsonObject => {
  const { [ALERT_EPISODES_RULE_IDS_PARAM]: _previous, ...otherParams } = isObject(layer.params)
    ? layer.params
    : {};
  const params = { ...otherParams, ...(ruleIds.length > 0 ? { [ALERT_EPISODES_RULE_IDS_PARAM]: ruleIds } : {}) };
  const { params: _params, ...rest } = layer;
  return Object.keys(params).length > 0 ? { ...rest, params } : rest;
};

/** Returns the layers of an XY panel, or undefined for any other panel. */
const getXyLayers = (panel: JsonObject): unknown[] | undefined => {
  const { config } = panel;
  if (panel.type !== 'vis' || !isObject(config) || config.type !== 'xy') {
    return undefined;
  }
  return Array.isArray(config.layers) ? config.layers : undefined;
};

const withLayers = (panel: JsonObject, layers: unknown[]): JsonObject => ({
  ...panel,
  config: { ...(panel.config as JsonObject), layers },
});

/**
 * Makes an XY panel with a time series data layer show the rule's episodes: scoped to the rule
 * when no layer of the group is yet, or the rule added to the layer that is already scoped, so the
 * rules sharing a dashboard share one layer. A layer that shows every rule already includes it.
 */
const addRuleToPanel = (panel: unknown, groupId: string, ruleId: string): unknown => {
  const layers = isObject(panel) ? getXyLayers(panel) : undefined;
  if (!isObject(panel) || !layers || !layers.some(isTimeSeriesDataLayer)) {
    return panel;
  }

  const groupLayers = layers.filter((layer): layer is JsonObject => isGroupLayer(layer, groupId));
  const scopedLayer = groupLayers.find((layer) => (getScopedRuleIds(layer) ?? []).length > 0);
  if (scopedLayer) {
    const ruleIds = getScopedRuleIds(scopedLayer) ?? [];
    if (ruleIds.includes(ruleId)) {
      return panel;
    }
    return withLayers(
      panel,
      layers.map((layer) =>
        layer === scopedLayer ? withRuleIds(scopedLayer, [...ruleIds, ruleId]) : layer
      )
    );
  }
  if (groupLayers.some(hasNoParams)) {
    return panel;
  }
  return withLayers(panel, [
    ...layers,
    {
      type: 'annotation_group',
      group_id: groupId,
      params: { [ALERT_EPISODES_RULE_IDS_PARAM]: [ruleId] },
    },
  ]);
};

/** Takes the rule off the group layers scoped to it, dropping a layer left with no rule. */
const removeRuleFromPanel = (panel: unknown, groupId: string, ruleId: string): unknown => {
  const layers = isObject(panel) ? getXyLayers(panel) : undefined;
  if (!isObject(panel) || !layers) {
    return panel;
  }
  const isScopedToRule = (layer: unknown): layer is JsonObject =>
    isGroupLayer(layer, groupId) && (getScopedRuleIds(layer) ?? []).includes(ruleId);
  if (!layers.some(isScopedToRule)) {
    return panel;
  }
  return withLayers(
    panel,
    layers.flatMap((layer) => {
      if (!isScopedToRule(layer)) {
        return [layer];
      }
      const remaining = (getScopedRuleIds(layer) ?? []).filter((id) => id !== ruleId);
      return remaining.length > 0 ? [withRuleIds(layer, remaining)] : [];
    })
  );
};

const mapDashboardPanels = <TState extends object>(
  state: TState,
  mapPanel: (panel: unknown) => unknown
): { state: TState; changed: boolean } => {
  const source: JsonObject = { ...state };
  const next: JsonObject = { ...source };

  if (Array.isArray(source.panels)) {
    next.panels = source.panels.map(mapPanel);
  }

  if (Array.isArray(source.sections)) {
    next.sections = source.sections.map((section) =>
      isObject(section) && Array.isArray(section.panels)
        ? { ...section, panels: section.panels.map(mapPanel) }
        : section
    );
  }

  const changed = JSON.stringify(next) !== JSON.stringify(source);
  // `next` only differs from `state` by the layers added or removed above.
  return { state: changed ? (next as TState) : state, changed };
};

/**
 * Makes every time series XY chart of a dashboard, including those in collapsible sections, show
 * the rule's episodes. Returns the same state when nothing changed.
 */
export const addAnnotationGroupToDashboard = <TState extends object>(
  state: TState,
  groupId: string,
  ruleId: string
): { state: TState; changed: boolean } =>
  mapDashboardPanels(state, (panel) => addRuleToPanel(panel, groupId, ruleId));

/** Stops the charts of a dashboard from showing the rule's episodes. */
export const removeAnnotationGroupFromDashboard = <TState extends object>(
  state: TState,
  groupId: string,
  ruleId: string
): { state: TState; changed: boolean } =>
  mapDashboardPanels(state, (panel) => removeRuleFromPanel(panel, groupId, ruleId));
