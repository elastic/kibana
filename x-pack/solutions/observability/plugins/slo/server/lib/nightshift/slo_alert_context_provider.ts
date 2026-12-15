/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { AlertContextProvider } from '@kbn/nightshift-investigations-plugin/server';
import {
  ALERT_ACTION_GROUP,
  ALERT_GROUP,
  ALERT_REASON,
  ALERT_RULE_NAME,
  ALERT_RULE_PARAMETERS,
  ALERT_START,
  SLO_BURN_RATE_RULE_TYPE_ID,
} from '@kbn/rule-data-utils';
import { ALL_VALUE } from '@kbn/slo-schema';
import { z, lazySchema } from '@kbn/zod';
import { getBadEventsEsql } from '../../../common/bad_events/get_bad_events_esql';
import {
  SLO_ID_FIELD,
  SLO_INSTANCE_ID_FIELD,
  SLO_REVISION_FIELD,
} from '../../../common/burn_rate_rule/field_names';
import {
  ALERT_ACTION_ID,
  HIGH_PRIORITY_ACTION_ID,
  LOW_PRIORITY_ACTION_ID,
  MEDIUM_PRIORITY_ACTION_ID,
  SUPPRESSED_PRIORITY_ACTION_ID,
} from '../../../common/constants';
import type { SLODefinition } from '../../domain/models';
import { Duration, toDurationUnit } from '../../domain/models';
import { getDelayInSecondsFromSLO } from '../../domain/services/get_delay_in_seconds_from_slo';
import { getLookbackDateRange } from '../../domain/services/get_lookback_date_range';
import { SLONotFound } from '../../errors';
import type { BurnRatesClient } from '../../services/burn_rates_client';
import type { SLODefinitionRepository } from '../../services/slo_definition_repository';
import type { SummaryClient } from '../../services/summary_client';
import { renderSloContext } from './render_slo_context';

export interface SloAlertContextClients {
  repository: SLODefinitionRepository;
  burnRatesClient: BurnRatesClient;
  summaryClient: SummaryClient;
}

interface CreateSloAlertContextProviderParams {
  getClients: (params: {
    spaceId: string;
    request: KibanaRequest;
  }) => Promise<SloAlertContextClients>;
  logger: Logger;
}

const durationSchema = lazySchema(() => z.object({ value: z.number(), unit: z.string() }));

const ruleWindowSchema = lazySchema(() =>
  z.object({
    actionGroup: z.string(),
    burnRateThreshold: z.number(),
    longWindow: durationSchema,
    shortWindow: durationSchema,
  })
);

type RuleWindow = z.infer<typeof ruleWindowSchema>;

const sloAlertSchema = lazySchema(() =>
  z.object({
    [SLO_ID_FIELD]: z.string().min(1),
    [ALERT_START]: z.string().min(1),
    [SLO_INSTANCE_ID_FIELD]: z.string().min(1).catch(ALL_VALUE),
    [SLO_REVISION_FIELD]: z.number().optional().catch(undefined),
    [ALERT_RULE_NAME]: z.string().optional().catch(undefined),
    [ALERT_ACTION_GROUP]: z.string().optional().catch(undefined),
    [ALERT_REASON]: z.string().optional().catch(undefined),
    [ALERT_GROUP]: z
      .array(z.object({ field: z.string(), value: z.union([z.string(), z.number()]) }))
      .catch([]),
    [ALERT_RULE_PARAMETERS]: z
      .object({ windows: z.array(ruleWindowSchema) })
      .catch({ windows: [] }),
  })
);

const toDuration = ({ value, unit }: z.infer<typeof durationSchema>): Duration =>
  new Duration(value, toDurationUnit(unit));

const getActionGroupFromReason = (reason: string): string => {
  switch (reason.split(':')[0].split(' - ').at(-1)?.toLowerCase()) {
    case 'critical':
      return ALERT_ACTION_ID;
    case 'high':
      return HIGH_PRIORITY_ACTION_ID;
    case 'medium':
      return MEDIUM_PRIORITY_ACTION_ID;
    default:
      return LOW_PRIORITY_ACTION_ID;
  }
};

const getFiredActionGroup = (actionGroup: string | undefined, reason: string | undefined) =>
  actionGroup === SUPPRESSED_PRIORITY_ACTION_ID && reason !== undefined
    ? getActionGroupFromReason(reason)
    : (actionGroup ?? '');

const getEvidenceWindow = (windows: RuleWindow[], actionGroup: string): Duration | undefined => {
  const fired = windows.filter((window) => window.actionGroup === actionGroup);
  return (fired.length > 0 ? fired : windows)
    .map(({ longWindow }) => toDuration(longWindow))
    .reduce<Duration | undefined>(
      (longest, duration) =>
        longest === undefined || longest.isShorterThan(duration) ? duration : longest,
      undefined
    );
};

const settle = async <T>(
  logger: Logger,
  description: string,
  run: () => Promise<T>
): Promise<T | undefined> => {
  try {
    return await run();
  } catch (error) {
    logger.warn(
      `Could not compute the ${description} for the SLO alert context: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return undefined;
  }
};

const findSlo = async (
  repository: SLODefinitionRepository,
  sloId: string
): Promise<SLODefinition | undefined> => {
  try {
    return await repository.findById(sloId);
  } catch (error) {
    if (error instanceof SLONotFound) return undefined;
    throw error;
  }
};

export const createSloAlertContextProvider = ({
  getClients,
  logger,
}: CreateSloAlertContextProviderParams): AlertContextProvider => ({
  ruleTypeIds: [SLO_BURN_RATE_RULE_TYPE_ID],
  provide: async ({ alert, spaceId, request, signal }) => {
    const parsed = sloAlertSchema.safeParse(alert);
    if (!parsed.success) return undefined;

    const {
      [SLO_ID_FIELD]: sloId,
      [ALERT_START]: alertStart,
      [SLO_INSTANCE_ID_FIELD]: instanceId,
      [SLO_REVISION_FIELD]: alertRevision,
      [ALERT_RULE_NAME]: ruleName,
      [ALERT_GROUP]: groups,
      [ALERT_RULE_PARAMETERS]: { windows: ruleWindows },
    } = parsed.data;
    const { repository, burnRatesClient, summaryClient } = await getClients({ spaceId, request });
    const slo = await findSlo(repository, sloId);
    if (!slo) {
      logger.debug(`SLO ${sloId} not found in space ${spaceId}`);
      return undefined;
    }
    signal.throwIfAborted();

    const actionGroup = getFiredActionGroup(
      parsed.data[ALERT_ACTION_GROUP],
      parsed.data[ALERT_REASON]
    );
    const alertStartDate = new Date(alertStart);
    const lookbackWindows = ruleWindows.flatMap(({ longWindow, shortWindow }, index) => [
      { name: `${index}-long`, duration: toDuration(longWindow) },
      { name: `${index}-short`, duration: toDuration(shortWindow) },
    ]);
    const [burnRates, summaryResult] = await Promise.all([
      lookbackWindows.length > 0
        ? settle(logger, 'burn rates', () =>
            burnRatesClient.calculate(slo, instanceId, lookbackWindows, undefined, {
              at: alertStartDate,
              signal,
            })
          )
        : Promise.resolve([]),
      settle(logger, 'summary', () =>
        summaryClient.computeSummary({ slo, instanceId }, { signal })
      ),
    ]);
    // `computeSLI` reports -1 when the window has no data, but the burn rate derived from it is
    // still a number: show n/a rather than an impossible burn rate.
    const burnRateOf = (name: string): number | undefined => {
      const result = burnRates?.find((burnRate) => burnRate.name === name);
      return result && result.sli >= 0 ? result.burnRate : undefined;
    };

    const evidenceWindow = getEvidenceWindow(ruleWindows, actionGroup);
    // Same delayed, minute-rounded range the burn rate rule evaluated.
    const evidenceRange = evidenceWindow
      ? getLookbackDateRange(alertStartDate, evidenceWindow, getDelayInSecondsFromSLO(slo))
      : undefined;
    const queries =
      evidenceRange &&
      getBadEventsEsql({
        indicator: slo.indicator,
        ...evidenceRange,
        groupings: Object.fromEntries(groups.map(({ field, value }) => [field, value])),
        groupBy: [slo.groupBy].flat(),
      });

    return renderSloContext({
      slo,
      instanceId,
      alertRevision,
      ruleName,
      alertStart,
      actionGroup,
      windows: ruleWindows.map((window, index) => ({
        actionGroup: window.actionGroup,
        threshold: window.burnRateThreshold,
        long: {
          name: toDuration(window.longWindow).format(),
          burnRate: burnRateOf(`${index}-long`),
        },
        short: {
          name: toDuration(window.shortWindow).format(),
          burnRate: burnRateOf(`${index}-short`),
        },
        isCurrentActionGroup: window.actionGroup === actionGroup,
      })),
      summaryNow: summaryResult?.summary,
      evidence:
        evidenceRange && queries
          ? {
              from: evidenceRange.from.toISOString(),
              to: evidenceRange.to.toISOString(),
              queries,
            }
          : undefined,
    });
  },
});
