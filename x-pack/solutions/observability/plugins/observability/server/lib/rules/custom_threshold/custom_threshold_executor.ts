/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import {
  ALERT_EVALUATION_VALUES,
  ALERT_EVALUATION_THRESHOLD,
  ALERT_EVALUATION_TIME_RANGE,
  ALERT_REASON,
  ALERT_GROUP,
  ALERT_GROUPING,
  ALERT_RULE_PARAMETERS,
  ALERT_SEVERITY,
  ALERT_SEVERITY_CRITICAL,
  ALERT_SEVERITY_WARNING,
  type AlertSeverity,
} from '@kbn/rule-data-utils';
import type { LocatorPublic } from '@kbn/share-plugin/common';
import { parseDuration, RecoveredActionGroup } from '@kbn/alerting-plugin/common';
import type { IBasePath, Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { RuleExecutorOptions } from '@kbn/alerting-plugin/server';
import { AlertsClientError } from '@kbn/alerting-plugin/server';
import { getEcsGroups, getFormattedGroups, unflattenGrouping } from '@kbn/alerting-rule-utils';
import type { DiscoverAppLocatorParams } from '@kbn/discover-plugin/common';
import { createTaskRunError, TaskErrorSource } from '@kbn/task-manager-plugin/server';
import { getEsQueryConfig } from '../../../utils/get_es_query_config';
import type { AlertsLocatorParams } from '../../../../common';
import { getAlertDetailsUrl } from '../../../../common';
import { getViewInAppUrl } from '../../../../common/custom_threshold_rule/get_view_in_app_url';
import { getDataViewId } from '../../../../common/custom_threshold_rule/helpers/get_data_view_id';
import type { ObservabilityConfig } from '../../..';
import { getEvaluationValues, getThreshold } from './lib/get_values';
import {
  FIRED_ACTIONS_ID,
  WARNING_ACTIONS_ID,
  NO_DATA_ACTIONS_ID,
  UNGROUPED_FACTORY_KEY,
} from './constants';
import type {
  CustomThresholdRuleTypeParams,
  CustomThresholdRuleTypeState,
  CustomThresholdAlertState,
  CustomThresholdAlertContext,
  CustomThresholdSpecificActionGroups,
  CustomThresholdActionGroup,
  CustomThresholdAlert,
} from './types';
import { AlertStates } from './types';
import { buildFiredAlertReason, buildNoDataAlertReason } from './messages';
import {
  createScopedLogger,
  hasAdditionalContext,
  validGroupByForContext,
  flattenAdditionalContext,
  getContextForRecoveredAlerts,
} from './utils';

import { formatAlertResult, getLabel } from './lib/format_alert_result';
import type { EvaluatedRuleParams } from './lib/evaluate_rule';
import { evaluateRule } from './lib/evaluate_rule';
import type { MissingGroupsRecord } from './lib/check_missing_group';
import { shouldTrackMissingGroups } from './lib/should_track_missing_groups';

export interface CustomThresholdLocators {
  alertsLocator?: LocatorPublic<AlertsLocatorParams>;
  logsLocator?: LocatorPublic<DiscoverAppLocatorParams>;
}

// NO_DATA has no entry: it's an availability state, not a severity tier, so
// `kibana.alert.severity` is left unset for those alerts.
const ACTION_GROUP_TO_SEVERITY: Record<string, AlertSeverity | undefined> = {
  [FIRED_ACTIONS_ID]: ALERT_SEVERITY_CRITICAL,
  [WARNING_ACTIONS_ID]: ALERT_SEVERITY_WARNING,
};

export const createCustomThresholdExecutor = ({
  basePath,
  logger,
  config,
  locators: { logsLocator },
}: {
  basePath: IBasePath;
  logger: Logger;
  config: ObservabilityConfig;
  locators: CustomThresholdLocators;
}) =>
  async function (
    options: RuleExecutorOptions<
      CustomThresholdRuleTypeParams,
      CustomThresholdRuleTypeState,
      CustomThresholdAlertState,
      CustomThresholdAlertContext,
      CustomThresholdSpecificActionGroups,
      CustomThresholdAlert
    >
  ) {
    const startTime = Date.now();

    const {
      services,
      params,
      state,
      startedAt,
      executionId,
      spaceId,
      rule: { id: ruleId, schedule },
      getTimeRange,
    } = options;

    const { criteria } = params;

    if (criteria.length === 0) throw new Error('Cannot execute an alert with 0 conditions');
    const thresholdLogger = createScopedLogger(logger, 'thresholdRule', {
      alertId: ruleId,
      executionId,
    });

    const { alertsClient, uiSettingsClient } = services;
    const searchSourceClient = await services.getSearchSourceClient();

    if (!alertsClient) {
      throw new AlertsClientError();
    }

    const { alertOnNoData, alertOnGroupDisappear: _alertOnGroupDisappear } = params as {
      alertOnNoData: boolean;
      alertOnGroupDisappear: boolean | undefined;
    };

    const alertOnGroupDisappear = shouldTrackMissingGroups(
      params.noDataBehavior,
      _alertOnGroupDisappear
    );
    const compositeSize = config.customThresholdRule.groupByPageSize;
    const queryIsSame = isEqual(
      state.searchConfiguration?.query.query,
      params.searchConfiguration.query.query
    );
    const groupByIsSame = isEqual(state.groupBy, params.groupBy);
    const previousMissingGroups =
      alertOnGroupDisappear && queryIsSame && groupByIsSame && state.missingGroups
        ? state.missingGroups.filter((missingGroup) =>
            // We use isTrackedAlert to remove missing groups that are untracked by the user
            alertsClient.isTrackedAlert(missingGroup.key)
          )
        : [];

    let initialSearchSource;
    try {
      initialSearchSource = await searchSourceClient.createLazy(params.searchConfiguration);
    } catch (err) {
      if (SavedObjectsErrorHelpers.isNotFoundError(err)) {
        throw createTaskRunError(err, TaskErrorSource.USER);
      }
      throw err;
    }

    const dataView = initialSearchSource.getField('index')!;
    const { id: dataViewId, timeFieldName } = dataView;
    const runtimeMappings = dataView.getRuntimeMappings();
    const dataViewIndexPattern = dataView.getIndexPattern();
    const dataViewName = dataView.getName();
    if (!dataViewIndexPattern) {
      throw new Error('No matched data view');
    } else if (!timeFieldName) {
      throw new Error('The selected data view does not have a timestamp field');
    }

    // Calculate initial start and end date with no time window, as each criterion has its own time window
    const { dateStart, dateEnd } = getTimeRange();
    const esQueryConfig = await getEsQueryConfig(uiSettingsClient);
    const criterionResults = await evaluateRule(
      services.scopedClusterClient.asCurrentUser,
      params as EvaluatedRuleParams,
      dataViewIndexPattern,
      dataView,
      timeFieldName,
      compositeSize,
      alertOnGroupDisappear,
      logger,
      { end: dateEnd, start: dateStart },
      esQueryConfig,
      runtimeMappings,
      state.lastRunTimestamp,
      previousMissingGroups,
      parseDuration(schedule.interval)
    );

    const alertResults = criterionResults.map((r) => r.evaluations);
    const evaluationTimeRange = {
      gte: new Date(Math.min(...criterionResults.map((r) => r.timeRange.start))).toISOString(),
      lte: new Date(Math.max(...criterionResults.map((r) => r.timeRange.end))).toISOString(),
    };

    const resultGroupSet = new Set<string>();
    for (const resultSet of alertResults) {
      for (const group of Object.keys(resultSet)) {
        resultGroupSet.add(group);
      }
    }

    const groupArray = [...resultGroupSet];
    const nextMissingGroups = new Set<MissingGroupsRecord>();
    const hasGroups = !isEqual(groupArray, [UNGROUPED_FACTORY_KEY]);
    let scheduledActionsCount = 0;

    const alertLimit = alertsClient.getAlertLimitValue();
    let hasReachedLimit = false;

    // The key of `groupArray` is the alert instance ID.
    for (const group of groupArray) {
      if (scheduledActionsCount >= alertLimit) {
        // need to set this so that warning is displayed in the UI and in the logs
        hasReachedLimit = true;
        break; // once limit is reached, we break out of the loop and don't schedule any more alerts
      }

      // AND logic; all criteria must be across the threshold
      const shouldAlertFire = alertResults.every((result) => result[group]?.shouldFire);
      const shouldAlertWarn = alertResults.every((result) => result[group]?.shouldWarn);
      // AND logic; because we need to evaluate all criteria, if one of them reports no data then the
      // whole alert is in a No Data/Error state
      const isNoDataFound = alertResults.some((result) => result[group]?.isNoData);
      // A condition omits groups that are not breaching and have a value, so the group
      // is not necessarily in the first condition. Its details are the same in every condition.
      const groupEvaluation = alertResults.find((result) => result[group])?.[group];
      if (!groupEvaluation) {
        // Unreachable: `group` comes from the keys of `alertResults`.
        thresholdLogger.warn(`Skipping group "${group}": no condition returned an evaluation`);
        continue;
      }

      if (isNoDataFound && group !== UNGROUPED_FACTORY_KEY) {
        nextMissingGroups.add({ key: group, bucketKey: groupEvaluation.bucketKey });
      }

      const isIndeterminateState =
        isNoDataFound &&
        params.noDataBehavior === 'remainActive' &&
        alertsClient.isTrackedAlert(group);

      const isAlertOnNoDataEnabled = params.noDataBehavior
        ? params.noDataBehavior === 'alertOnNoData'
        : alertOnNoData || alertOnGroupDisappear;

      const nextState =
        isNoDataFound && isAlertOnNoDataEnabled
          ? AlertStates.NO_DATA
          : isIndeterminateState
            ? AlertStates.ALERT
            : shouldAlertFire
              ? AlertStates.ALERT
              : shouldAlertWarn
                ? AlertStates.WARNING
                : AlertStates.OK;

      let reason;
      if (
        (nextState === AlertStates.ALERT || nextState === AlertStates.WARNING) &&
        !isIndeterminateState
      ) {
        reason = buildFiredAlertReason(
          alertResults,
          group,
          dataViewName,
          nextState === AlertStates.WARNING
        );
      }

      /* NO DATA STATE HANDLING
       *
       * - `alertOnNoData` does not indicate IF the alert's next state is No Data, but whether or not the user WANTS TO BE ALERTED
       *   if the state were No Data.
       * - `alertOnGroupDisappear`, on the other hand, determines whether or not it's possible to return a No Data state
       *   when a group disappears.
       *
       * This means we need to handle the possibility that `alertOnNoData` is false, but `alertOnGroupDisappear` is true
       *
       * nextState === NO_DATA would be true on both { '*': No Data } or, e.g. { 'a': No Data, 'b': OK, 'c': OK }, but if the user
       * has for some reason disabled `alertOnNoData` and left `alertOnGroupDisappear` enabled, they would only care about the latter
       * possibility. In this case, use hasGroups to determine whether to alert on a potential No Data state
       *
       * If `alertOnNoData` is true but `alertOnGroupDisappear` is false, we don't need to worry about the {a, b, c} possibility.
       * At this point in the function, a false `alertOnGroupDisappear` would already have prevented group 'a' from being evaluated at all.
       */
      const shouldBuildNoDataReason = params.noDataBehavior
        ? params.noDataBehavior !== 'recover'
        : alertOnNoData || (alertOnGroupDisappear && hasGroups);
      if (shouldBuildNoDataReason && (nextState === AlertStates.NO_DATA || isIndeterminateState)) {
        reason = alertResults
          .filter((result) => result[group]?.isNoData)
          .map((result) =>
            buildNoDataAlertReason({ ...result[group], label: getLabel(result[group]), group })
          )
          .join('\n');
      }

      if (reason) {
        const timestamp = startedAt.toISOString();
        const threshold = getThreshold(criteria);
        const evaluationValues = getEvaluationValues(alertResults, group);
        const flattenGrouping = groupEvaluation.flattenGrouping;
        const groups = getFormattedGroups(flattenGrouping);
        const grouping = unflattenGrouping(flattenGrouping);
        const actionGroupId: CustomThresholdActionGroup =
          nextState === AlertStates.OK
            ? RecoveredActionGroup.id
            : nextState === AlertStates.NO_DATA
              ? NO_DATA_ACTIONS_ID
              : nextState === AlertStates.WARNING
                ? WARNING_ACTIONS_ID
                : FIRED_ACTIONS_ID;

        const additionalContext = hasAdditionalContext(params.groupBy, validGroupByForContext)
          ? (groupEvaluation.context ?? {})
          : {};

        const contextTags = [additionalContext.tags ?? []].flat();
        additionalContext.tags = Array.from(new Set([...contextTags, ...options.rule.tags]));

        const { uuid, start } = alertsClient.report({
          id: `${group}`,
          actionGroup: actionGroupId,
          payload: {
            [ALERT_REASON]: reason,
            [ALERT_EVALUATION_VALUES]: evaluationValues,
            [ALERT_EVALUATION_THRESHOLD]: threshold,
            [ALERT_EVALUATION_TIME_RANGE]: evaluationTimeRange,
            // Array of Group, example: [ { field: 'host.name', value: 'host-0' }]
            [ALERT_GROUP]: groups,
            // Object, example: { host: { name: 'host-0' } }
            [ALERT_GROUPING]: grouping,
            [ALERT_SEVERITY]: ACTION_GROUP_TO_SEVERITY[actionGroupId],
            ...flattenAdditionalContext(additionalContext),
            ...getEcsGroups(groups),
          },
        });

        const indexedStartedAt = start ?? startedAt.toISOString();
        scheduledActionsCount++;
        const dataViewIdTitle = getDataViewId(params.searchConfiguration);
        const singleCriterion = alertResults.length === 1 ? alertResults[0][group] : undefined;
        alertsClient.setAlertData({
          id: `${group}`,
          context: {
            alertDetailsUrl: getAlertDetailsUrl(basePath, spaceId, uuid),
            // Array of Group, example: [ { field: 'host.name', value: 'host-0' }]
            group: groups,
            // Object, example: { host: { name: 'host-0' } }
            grouping,
            reason,
            timestamp,
            value: alertResults.map((result) => {
              const evaluation = result[group];
              if (!evaluation) {
                return null;
              }
              return formatAlertResult(evaluation).currentValue;
            }),
            viewInAppUrl: getViewInAppUrl({
              dataViewId: dataViewIdTitle ?? dataViewId,
              groups,
              logsLocator,
              metrics: params.criteria.flatMap((criterion) => criterion.metrics ?? []),
              searchConfiguration: params.searchConfiguration,
              startedAt: indexedStartedAt,
              spaceId,
              timeSize: singleCriterion?.timeSize,
              timeUnit: singleCriterion?.timeUnit,
            }),
            ...additionalContext,
          },
        });
      }
    }

    alertsClient.setAlertLimitReached(hasReachedLimit);
    const recoveredAlerts = alertsClient.getRecoveredAlerts() ?? [];

    for (const recoveredAlert of recoveredAlerts) {
      const recoveredAlertId = recoveredAlert.alert.getId();
      const alertUuid = recoveredAlert.alert.getUuid();
      const indexedStartedAt = recoveredAlert.alert.getStart() ?? startedAt.toISOString();
      const group = recoveredAlert.hit?.[ALERT_GROUP];
      const grouping = recoveredAlert.hit?.[ALERT_GROUPING];
      const alertHits = recoveredAlert.hit;
      const additionalContext = getContextForRecoveredAlerts(alertHits);
      const recoveredParams = alertHits?.[ALERT_RULE_PARAMETERS] as
        | CustomThresholdRuleTypeParams
        | undefined;
      const recoveredSearchConfiguration = recoveredParams?.searchConfiguration;
      const recoveredCriteria = recoveredParams?.criteria ?? params.criteria;
      const recoveredDataViewIdTitle = getDataViewId(recoveredSearchConfiguration);

      const context = {
        alertDetailsUrl: getAlertDetailsUrl(basePath, spaceId, alertUuid),
        group,
        grouping,
        timestamp: startedAt.toISOString(),
        viewInAppUrl: getViewInAppUrl({
          dataViewId: recoveredDataViewIdTitle ?? dataViewId,
          groups: group,
          logsLocator,
          metrics: recoveredCriteria.flatMap((criterion) => criterion.metrics ?? []),
          searchConfiguration: recoveredSearchConfiguration ?? params.searchConfiguration,
          startedAt: indexedStartedAt,
          spaceId,
          timeSize: recoveredCriteria[0]?.timeSize,
          timeUnit: recoveredCriteria[0]?.timeUnit,
        }),
        reason: alertHits?.[ALERT_REASON],
        ...additionalContext,
      };

      alertsClient.setAlertData({
        id: recoveredAlertId,
        context,
      });
    }

    const stopTime = Date.now();
    thresholdLogger.debug(
      `Scheduled ${scheduledActionsCount} actions in ${stopTime - startTime}ms`
    );
    return {
      state: {
        lastRunTimestamp: startedAt.valueOf(),
        missingGroups: [...nextMissingGroups],
        groupBy: params.groupBy,
        searchConfiguration: params.searchConfiguration,
      },
    };
  };
