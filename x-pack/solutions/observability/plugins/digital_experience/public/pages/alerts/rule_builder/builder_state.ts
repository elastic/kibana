/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENVIRONMENT_ALL_VALUE } from '@kbn/apm-types';
import type { OverviewFilters } from '../../../../common/overview_filters';
import {
  getAlertTemplateComparison,
  type AlertGroupByField,
  type AlertTemplateId,
  type AlertWebVital,
  type CreateAlertRuleInput,
  type MobileFreezeKind,
  type TrafficDropMetric,
} from '../../../../common/types/alerts';
import {
  MOBILE_ALERT_TEMPLATES,
  WEB_ALERT_TEMPLATES,
  displayNumberToThreshold,
  isPercentageTemplate,
  thresholdToDisplayNumber,
} from '../alert_template_meta';

/** What the Digital Experience rule builder edits; the rule form owns name, schedule and routing. */
export interface AlertRuleBuilderState {
  /** Empty until an application is picked, when the builder opens from the Rules page. */
  serviceName: string;
  isMobile: boolean;
  templateId: AlertTemplateId;
  vital: AlertWebVital;
  metric: TrafficDropMetric;
  freezeKind: MobileFreezeKind;
  /** As typed, in the unit the form shows (a percentage for rates); empty until defaulted. */
  threshold: string;
  /** Set only while the rule uses a custom recovery; in the same unit as `threshold`. */
  recoveryThreshold?: string;
  minSamples: string;
  groupBy: AlertGroupByField[];
  maxGroups?: number;
  environment?: string;
  filters?: OverviewFilters;
  osName?: string;
  release?: string;
  /** The error group the rule was opened from; it scopes the rule only while `scopeToErrorGroup`. */
  errorGroup?: { errorType?: string; errorGroupId?: string };
  scopeToErrorGroup: boolean;
  /** The view's KQL query, which rules can't apply; shown as a notice only. */
  kuery?: string;
  /** The view is also narrowed by filters that rules can't apply; shown as a notice only. */
  hasUnsupportedFilters?: boolean;
}

export const isMobileTemplate = (templateId: AlertTemplateId): boolean =>
  MOBILE_ALERT_TEMPLATES.includes(templateId);

export const getTemplateChoices = (isMobile: boolean): readonly AlertTemplateId[] =>
  isMobile ? MOBILE_ALERT_TEMPLATES : WEB_ALERT_TEMPLATES;

export const createDefaultBuilderState = (): AlertRuleBuilderState => ({
  serviceName: '',
  isMobile: false,
  templateId: WEB_ALERT_TEMPLATES[0],
  vital: 'lcp',
  metric: 'sessions',
  freezeKind: 'anr',
  threshold: '',
  minSamples: '',
  groupBy: [],
  scopeToErrorGroup: false,
});

/** The threshold in the rule's unit, or `undefined` when it isn't a valid number for the template. */
export const parseBuilderThreshold = ({
  templateId,
  threshold,
}: Pick<AlertRuleBuilderState, 'templateId' | 'threshold'>): number | undefined => {
  if (threshold.trim() === '') {
    return undefined;
  }
  const numeric = Number(threshold);
  if (!Number.isFinite(numeric) || numeric < 0) {
    return undefined;
  }
  const converted = displayNumberToThreshold(templateId, numeric);
  return isPercentageTemplate(templateId) && converted > 1 ? undefined : converted;
};

/**
 * The recovery threshold in the rule's unit, or `undefined` when it isn't a valid number or is on
 * the breaching side of the alert threshold, where a group would breach and recover at once.
 */
export const parseBuilderRecoveryThreshold = (
  state: Pick<AlertRuleBuilderState, 'templateId' | 'threshold' | 'recoveryThreshold'>
): number | undefined => {
  const { templateId, recoveryThreshold = '' } = state;
  const recovery = parseBuilderThreshold({ templateId, threshold: recoveryThreshold });
  const threshold = parseBuilderThreshold(state);
  if (recovery === undefined || threshold === undefined) {
    return undefined;
  }
  const isOnRecoverySide =
    getAlertTemplateComparison(templateId) === 'gt' ? recovery <= threshold : recovery >= threshold;
  return isOnRecoverySide ? recovery : undefined;
};

/** Whether the custom recovery, when the rule has one, is valid. */
export const isBuilderRecoveryValid = (state: AlertRuleBuilderState): boolean =>
  state.recoveryThreshold === undefined || parseBuilderRecoveryThreshold(state) !== undefined;

export const parseBuilderMinSamples = ({
  minSamples,
}: Pick<AlertRuleBuilderState, 'minSamples'>): number | undefined => {
  const numeric = Number(minSamples);
  return minSamples.trim() !== '' && Number.isInteger(numeric) && numeric >= 1
    ? numeric
    : undefined;
};

/** The template input the builder state describes, or `null` while it is incomplete or invalid. */
export const toAlertRuleInput = (state: AlertRuleBuilderState): CreateAlertRuleInput | null => {
  const threshold = parseBuilderThreshold(state);
  const minSamples = parseBuilderMinSamples(state);
  if (!state.serviceName || threshold === undefined || minSamples === undefined) {
    return null;
  }
  const environment =
    state.environment && state.environment !== ENVIRONMENT_ALL_VALUE
      ? state.environment
      : undefined;
  const recoveryThreshold = parseBuilderRecoveryThreshold(state);
  const base = {
    serviceName: state.serviceName,
    ...(environment ? { environment } : {}),
    threshold,
    ...(recoveryThreshold !== undefined ? { recoveryThreshold } : {}),
    minSamples,
    ...(state.groupBy.length > 0 ? { groupBy: [...state.groupBy] } : {}),
    ...(state.maxGroups !== undefined ? { maxGroups: state.maxGroups } : {}),
  };
  const filters = state.filters ? { filters: state.filters } : {};
  const mobileScope = {
    ...(state.osName ? { osName: state.osName } : {}),
    ...(state.release ? { release: state.release } : {}),
  };

  switch (state.templateId) {
    case 'web_vital':
      return { ...base, templateId: 'web_vital', vital: state.vital, ...filters };
    case 'js_error_rate':
      return { ...base, templateId: 'js_error_rate', ...filters };
    case 'error_group_spike': {
      const errorGroup = state.scopeToErrorGroup ? state.errorGroup : undefined;
      return {
        ...base,
        templateId: 'error_group_spike',
        ...(errorGroup?.errorType !== undefined ? { errorType: errorGroup.errorType } : {}),
        ...(errorGroup?.errorGroupId !== undefined
          ? { errorGroupId: errorGroup.errorGroupId }
          : {}),
        ...filters,
      };
    }
    case 'traffic_drop':
      return { ...base, templateId: 'traffic_drop', metric: state.metric, ...filters };
    case 'mobile_crash_free_sessions':
      return { ...base, templateId: 'mobile_crash_free_sessions', ...mobileScope };
    case 'mobile_freeze_rate':
      return {
        ...base,
        templateId: 'mobile_freeze_rate',
        freezeKind: state.freezeKind,
        ...mobileScope,
      };
  }
};

/** The builder state that reopens a rule built from `input`. */
export const fromAlertRuleInput = (input: CreateAlertRuleInput): AlertRuleBuilderState => {
  const state: AlertRuleBuilderState = {
    ...createDefaultBuilderState(),
    serviceName: input.serviceName,
    isMobile: isMobileTemplate(input.templateId),
    templateId: input.templateId,
    threshold:
      input.threshold === undefined
        ? ''
        : String(thresholdToDisplayNumber(input.templateId, input.threshold)),
    ...(input.recoveryThreshold !== undefined
      ? {
          recoveryThreshold: String(
            thresholdToDisplayNumber(input.templateId, input.recoveryThreshold)
          ),
        }
      : {}),
    minSamples: input.minSamples === undefined ? '' : String(input.minSamples),
    groupBy: input.groupBy ? [...input.groupBy] : [],
    maxGroups: input.maxGroups,
    environment: input.environment,
  };
  switch (input.templateId) {
    case 'web_vital':
      return { ...state, vital: input.vital ?? state.vital, filters: input.filters };
    case 'js_error_rate':
      return { ...state, filters: input.filters };
    case 'error_group_spike': {
      const isScoped = input.errorType !== undefined || input.errorGroupId !== undefined;
      return {
        ...state,
        filters: input.filters,
        scopeToErrorGroup: isScoped,
        ...(isScoped
          ? { errorGroup: { errorType: input.errorType, errorGroupId: input.errorGroupId } }
          : {}),
      };
    }
    case 'traffic_drop':
      return { ...state, metric: input.metric ?? state.metric, filters: input.filters };
    case 'mobile_crash_free_sessions':
      return { ...state, osName: input.osName, release: input.release };
    case 'mobile_freeze_rate':
      return {
        ...state,
        freezeKind: input.freezeKind ?? state.freezeKind,
        osName: input.osName,
        release: input.release,
      };
  }
};
