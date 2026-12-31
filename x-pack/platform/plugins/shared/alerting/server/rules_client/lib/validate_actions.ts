/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { map } from 'lodash';
import { i18n } from '@kbn/i18n';
import type { ConnectorType } from '@kbn/actions-plugin/server';
import { isIntervalSchedule } from '@kbn/response-ops-scheduling-types';
import { validateHours } from '../../routes/lib/validate_hours';
import type { RawRule } from '../../types';
import { RuleNotifyWhen } from '../../types';
import type { UntypedNormalizedRuleType } from '../../rule_type_registry';
import type { NormalizedAlertAction, NormalizedSystemAction } from '../types';
import type { RulesClientContext } from '../types';
import { parseDuration } from '../../lib';
import { getConnectorsForIds, type ConnectorsById } from './prefetch_connectors';

export type ValidateActionsData = Pick<RawRule, 'notifyWhen' | 'throttle' | 'schedule'> & {
  actions: NormalizedAlertAction[];
  systemActions?: NormalizedSystemAction[];
};

const isWorkflowsOnlyConnectorType = ({ supportedFeatureIds }: ConnectorType): boolean =>
  supportedFeatureIds?.length === 1 && supportedFeatureIds[0] === 'workflows';

export async function validateActions(
  context: RulesClientContext,
  ruleType: UntypedNormalizedRuleType,
  data: ValidateActionsData,
  allowMissingConnectorSecrets?: boolean,
  connectors?: ConnectorsById
): Promise<void> {
  const { actions, notifyWhen, throttle, systemActions = [] } = data;
  const hasRuleLevelNotifyWhen = typeof notifyWhen !== 'undefined';
  const hasRuleLevelThrottle = Boolean(throttle);
  if (actions.length === 0) {
    return;
  }

  const errors = [];

  const allActions = [...actions, ...systemActions];
  const uniqueActions = new Set(allActions.map((action) => action.uuid));
  if (uniqueActions.size < allActions.length) {
    errors.push(
      i18n.translate('xpack.alerting.rulesClient.validateActions.hasDuplicatedUuid', {
        defaultMessage: 'Actions have duplicated UUIDs',
      })
    );
  }

  // check for actions using connectors with missing secrets
  const actionsClient = await context.getActionsClient();
  const actionIds = [...new Set(actions.map((action) => action.id))];

  let actionResults = getConnectorsForIds(connectors, actionIds);
  if (!actionResults) {
    actionResults =
      (await actionsClient.getBulk({ ids: actionIds, throwIfSystemAction: false })) ?? [];
  }

  const actionsUsingConnectorsWithMissingSecrets = actionResults.filter(
    (result) => result.isMissingSecrets
  );

  if (actionsUsingConnectorsWithMissingSecrets.length) {
    if (allowMissingConnectorSecrets) {
      context.logger.error(
        `Invalid connectors with "allowMissingConnectorSecrets": ${actionsUsingConnectorsWithMissingSecrets
          .map((connector) => connector.name)
          .join(', ')}`
      );
    } else {
      errors.push(
        i18n.translate('xpack.alerting.rulesClient.validateActions.misconfiguredConnector', {
          defaultMessage: 'Invalid connectors: {groups}',
          values: {
            groups: actionsUsingConnectorsWithMissingSecrets
              .map((connector) => connector.name)
              .join(', '),
          },
        })
      );
    }
  }

  // check for invalid Endpoint Security connectors
  const allConnectorTypes = await actionsClient.listTypes({});
  const endpointSecurityConnectorTypeIds = new Set(
    allConnectorTypes
      .filter((type) => type.subFeature === 'endpointSecurity')
      .map((type) => type.id)
  );
  const endpointSecurityActionTypeIds = actionResults
    .map((result) => result.actionTypeId)
    .filter((id) => endpointSecurityConnectorTypeIds.has(id));

  if (endpointSecurityActionTypeIds.length > 0) {
    errors.push(
      i18n.translate('xpack.alerting.rulesClient.validateActions.endpointSecurityConnector', {
        defaultMessage: 'Endpoint security connectors cannot be used as alerting actions',
      })
    );
  }

  // short term solution that will be addressed in https://github.com/elastic/response-ops-team/issues/486
  const workflowsConnectorTypeIds = new Set(
    allConnectorTypes.filter(isWorkflowsOnlyConnectorType).map((type) => type.id)
  );
  const workflowsActionTypeIds = actionResults
    .map((result) => result.actionTypeId)
    .filter((id) => workflowsConnectorTypeIds.has(id));

  if (workflowsActionTypeIds.length > 0) {
    errors.push(
      i18n.translate('xpack.alerting.rulesClient.validateActions.workflowsConnector', {
        defaultMessage: 'This type of connector cannot be used as alerting actions',
      })
    );
  }

  // check for actions with invalid action groups
  const { actionGroups: alertTypeActionGroups } = ruleType;
  const usedAlertActionGroups = actions.map((action) => action.group);
  const availableAlertTypeActionGroups = new Set(map(alertTypeActionGroups, 'id'));
  const invalidActionGroups = usedAlertActionGroups.filter(
    (group) => !availableAlertTypeActionGroups.has(group)
  );
  if (invalidActionGroups.length) {
    errors.push(
      i18n.translate('xpack.alerting.rulesClient.validateActions.invalidGroups', {
        defaultMessage: 'Invalid action groups: {groups}',
        values: {
          groups: invalidActionGroups.join(', '),
        },
      })
    );
  }

  // check for actions using frequency params if the rule has rule-level frequency params defined
  if (hasRuleLevelNotifyWhen || hasRuleLevelThrottle) {
    const actionsWithFrequency = actions.filter((action) => Boolean(action.frequency));

    if (actionsWithFrequency.length) {
      errors.push(
        i18n.translate('xpack.alerting.rulesClient.validateActions.mixAndMatchFreqParams', {
          defaultMessage:
            'Cannot specify per-action frequency params when notify_when or throttle are defined at the rule level: {groups}',
          values: {
            groups: actionsWithFrequency.map((a) => a.group).join(', '),
          },
        })
      );
    }
  } else {
    const actionsWithoutFrequency = actions.filter((action) => !action.frequency);

    if (actionsWithoutFrequency.length) {
      errors.push(
        i18n.translate('xpack.alerting.rulesClient.validateActions.notAllActionsWithFreq', {
          defaultMessage: 'Actions missing frequency parameters: {groups}',
          values: {
            groups: actionsWithoutFrequency.map((a) => a.group).join(', '),
          },
        })
      );
    }
  }

  // Rrule schedules have no single interval to compare an action throttle against, so the
  // throttle check below only runs for interval schedules.
  const scheduleInterval = isIntervalSchedule(data.schedule) ? data.schedule.interval : undefined;
  const scheduleIntervalMs = scheduleInterval ? parseDuration(scheduleInterval) : undefined;
  const actionsWithoutThrottle = [];
  const actionsWithInvalidThrottles = [];
  const actionWithoutQueryAndTimeframe = [];
  const actionWithInvalidTimeframe = [];
  const actionsWithInvalidTimeRange = [];
  const actionsWithInvalidDays = [];
  const actionsWithAlertsFilterWithoutAlertsMapping = [];

  for (const action of actions) {
    const { alertsFilter } = action;

    if (action.frequency?.notifyWhen === RuleNotifyWhen.THROTTLE) {
      const { throttle: actionThrottle } = action.frequency;
      if (actionThrottle == null) {
        actionsWithoutThrottle.push(action);
      } else if (scheduleIntervalMs != null && parseDuration(actionThrottle) < scheduleIntervalMs) {
        // check for actions throttled shorter than the rule schedule
        actionsWithInvalidThrottles.push(action);
      }
    }

    if (alertsFilter) {
      // Action has alertsFilter but the ruleType does not support AAD
      if (!ruleType.alerts) {
        actionsWithAlertsFilterWithoutAlertsMapping.push(action);
      }

      // alertsFilter must have at least one of query and timeframe
      if (!alertsFilter.query && !alertsFilter.timeframe) {
        actionWithoutQueryAndTimeframe.push(action);
      }
      if (alertsFilter.timeframe) {
        // hours, days and timezone fields are required
        if (
          !alertsFilter.timeframe.hours ||
          !alertsFilter.timeframe.days ||
          !alertsFilter.timeframe.timezone
        ) {
          actionWithInvalidTimeframe.push(action);
        }
        if (alertsFilter.timeframe.hours) {
          if (
            validateHours(alertsFilter.timeframe.hours.start) ||
            validateHours(alertsFilter.timeframe.hours.end)
          ) {
            actionsWithInvalidTimeRange.push(action);
          }
        }
        if (alertsFilter.timeframe.days) {
          if (alertsFilter.timeframe.days.some((day) => ![1, 2, 3, 4, 5, 6, 7].includes(day))) {
            actionsWithInvalidDays.push(action);
          }
        }
      }
    }
  }

  if (actionsWithoutThrottle.length > 0) {
    errors.push(
      i18n.translate('xpack.alerting.rulesClient.validateActions.actionsWithoutThrottle', {
        defaultMessage: 'Actions with a throttled frequency are missing the throttle: {groups}',
        values: {
          groups: actionsWithoutThrottle.map((a) => a.group).join(', '),
        },
      })
    );
  }

  if (actionsWithInvalidThrottles.length > 0) {
    errors.push(
      i18n.translate('xpack.alerting.rulesClient.validateActions.actionsWithInvalidThrottles', {
        defaultMessage:
          'Action frequency cannot be shorter than the schedule interval of {scheduleIntervalText}: {groups}',
        values: {
          scheduleIntervalText: scheduleInterval ?? '',
          groups: actionsWithInvalidThrottles
            .map((a) => `${a.group} (${a.frequency?.throttle})`)
            .join(', '),
        },
      })
    );
  }

  if (actionWithoutQueryAndTimeframe.length > 0) {
    errors.push(
      i18n.translate('xpack.alerting.rulesClient.validateActions.actionsWithInvalidAlertsFilter', {
        defaultMessage: `Action's alertsFilter  must have either "query" or "timeframe" : {uuids}`,
        values: {
          uuids: actionWithoutQueryAndTimeframe.map((a) => `${a.uuid}`).join(', '),
        },
      })
    );
  }

  if (actionWithInvalidTimeframe.length > 0) {
    errors.push(
      i18n.translate('xpack.alerting.rulesClient.validateActions.actionWithInvalidTimeframe', {
        defaultMessage: `Action's alertsFilter timeframe has missing fields: days, hours or timezone: {uuids}`,
        values: {
          uuids: actionWithInvalidTimeframe.map((a) => a.uuid).join(', '),
        },
      })
    );
  }

  if (actionsWithInvalidDays.length > 0) {
    errors.push(
      i18n.translate('xpack.alerting.rulesClient.validateActions.actionsWithInvalidDays', {
        defaultMessage: `Action's alertsFilter days has invalid values: {uuidAndDays}`,
        values: {
          uuidAndDays: actionsWithInvalidDays
            .map((a) => `(${a.uuid}:[${a.alertsFilter!.timeframe!.days}]) `)
            .join(', '),
        },
      })
    );
  }

  if (actionsWithInvalidTimeRange.length > 0) {
    errors.push(
      i18n.translate('xpack.alerting.rulesClient.validateActions.actionsWithInvalidTimeRange', {
        defaultMessage: `Action's alertsFilter time range has an invalid value: {hours}`,
        values: {
          hours: actionsWithInvalidTimeRange
            .map(
              (a) =>
                `${a.alertsFilter!.timeframe!.hours.start}-${a.alertsFilter!.timeframe!.hours.end}`
            )
            .join(', '),
        },
      })
    );
  }

  if (actionsWithAlertsFilterWithoutAlertsMapping.length > 0) {
    errors.push(
      i18n.translate(
        'xpack.alerting.rulesClient.validateActions.actionsWithAlertsFilterWithoutSummaryGetter',
        {
          defaultMessage: `This ruleType ({ruleType}) can't have an action with Alerts Filter. Actions: [{uuids}]`,
          values: {
            uuids: actionsWithAlertsFilterWithoutAlertsMapping.map((a) => a.uuid).join(', '),
            ruleType: ruleType.name,
          },
        }
      )
    );
  }

  // Finalize and throw any errors present
  if (errors.length) {
    throw Boom.badRequest(
      i18n.translate('xpack.alerting.rulesClient.validateActions.errorSummary', {
        defaultMessage:
          'Failed to validate actions due to the following {errorNum, plural, one {error:} other {# errors:\n-}} {errorList}',
        values: {
          errorNum: errors.length,
          errorList: errors.join('\n- '),
        },
      })
    );
  }
}
