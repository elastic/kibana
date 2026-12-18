/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RuleResponse, CreateRuleData, UpdateRuleData } from '@kbn/alerting-v2-schemas';
import {
  mapArtifacts,
  mergeArtifactsByType,
  splitArtifactsByType,
} from '../../form/utils/artifact_mappers';
import { ruleQueryToApiQuery, apiQueryToFormQuery } from '../../form/utils/query_mappers';
import { toUpdateRuleData } from '../../form/utils/rule_request_mappers';
import {
  apiStateTransitionToFormStateTransition,
  buildStateTransitionRequest,
  deriveAlertDelayModeFromStateTransition,
  deriveRecoveryDelayModeFromStateTransition,
} from '../../form/utils/state_transition_helpers';
import {
  apiNoDataToFormNoData,
  apiRecoveryToFormRecovery,
  formNoDataToApiNoData,
  formRecoveryToApiRecovery,
} from '../../form/utils/lifecycle_mappers';
import { formReasonToApiReason } from '../../form/utils/reason_mappers';
import type { FormValues } from '../../form/types';

export const composeFormToCreateRequest = (
  formValues: FormValues,
  builderType?: string
): CreateRuleData => {
  const artifacts = mapArtifacts(mergeArtifactsByType(formValues));
  const recovery = formRecoveryToApiRecovery(formValues);
  const noData = formNoDataToApiNoData(formValues);
  const reason = formReasonToApiReason(formValues);

  return {
    kind: formValues.kind,
    metadata: {
      name: formValues.metadata.name,
      ...(formValues.metadata.description ? { description: formValues.metadata.description } : {}),
      ...(formValues.metadata.tags?.length ? { tags: formValues.metadata.tags } : {}),
      ...(formValues.metadata.routingTags?.length
        ? { routing_tags: formValues.metadata.routingTags }
        : {}),
      ...(builderType ? { builder: { type: builderType } } : {}),
    },
    ...(reason ? { reason } : {}),
    time_field: formValues.timeField,
    schedule: { every: formValues.schedule.every, lookback: formValues.schedule.lookback },
    query: ruleQueryToApiQuery(formValues.query),
    ...(recovery ? { recovery } : {}),
    ...(noData ? { no_data: noData } : {}),
    grouping: formValues.grouping?.fields?.length
      ? { fields: formValues.grouping.fields }
      : undefined,
    state_transition: buildStateTransitionRequest(formValues),
    ...(artifacts ? { artifacts } : {}),
  };
};

export const composeFormToUpdateRequest = (
  formValues: FormValues,
  builderType?: string
): UpdateRuleData => {
  const { kind, ...request } = composeFormToCreateRequest(formValues, builderType);
  const update = toUpdateRuleData(request);

  return {
    ...update,
    metadata: { ...update.metadata, builder: request.metadata.builder ?? null },
  };
};

// ---------------------------------------------------------------------------
// API response → FormValues
// ---------------------------------------------------------------------------

/** Bridge YAML parse output into compose form values for the Discover flyout. */
export const mapYamlFormValuesToComposeFormValues = (parsed: FormValues): FormValues => ({
  ...parsed,
  ...splitArtifactsByType(parsed.artifacts),
});

export const mapRuleToComposeFormValues = (rule: RuleResponse | CreateRuleData): FormValues => {
  const stateTransition = rule.state_transition
    ? apiStateTransitionToFormStateTransition(rule.state_transition)
    : undefined;

  return {
    kind: rule.kind,
    metadata: {
      name: rule.metadata.name,
      description: rule.metadata.description,
      enabled: rule.enabled ?? true,
      tags: rule.metadata.tags,
      routingTags: rule.metadata.routing_tags,
    },
    ...(rule.reason ? { reason: rule.reason } : {}),
    timeField: rule.time_field,
    schedule: {
      every: rule.schedule.every,
      lookback: rule.schedule.lookback ?? rule.schedule.every,
    },
    query: apiQueryToFormQuery(rule.query),
    recovery: apiRecoveryToFormRecovery(rule.recovery),
    noData: apiNoDataToFormNoData(rule.no_data),
    ...(rule.grouping ? { grouping: { fields: rule.grouping.fields } } : {}),
    stateTransition,
    stateTransitionAlertDelayMode: deriveAlertDelayModeFromStateTransition(stateTransition),
    stateTransitionRecoveryDelayMode: deriveRecoveryDelayModeFromStateTransition(stateTransition),
    ...splitArtifactsByType(rule.artifacts),
  };
};
