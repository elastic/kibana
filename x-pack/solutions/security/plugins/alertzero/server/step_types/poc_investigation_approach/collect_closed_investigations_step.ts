/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * POC, AlertZero memory demo. Not product code.
 *
 * Reads the closed investigations of one detection rule that asked the user, from AlertZero's own
 * records: the alert, the ask-the-user tags its investigation left, and how it was closed. The
 * learning workflow hands them to one model call that writes an investigation approach. Stands in
 * for the input of Context Engine's planned procedural dreaming, which would learn from memories of
 * investigations; Alert Triage writes none for these today.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import {
  POC_ASKED_USER_TAG,
  POC_USER_CONFIRMED_TAG,
  pocCollectClosedInvestigationsStepCommonDefinition,
} from '../../../common/step_types/poc_investigation_approach';
import { getField } from '../../alert_triage/pattern_key';
import { ASK_USER_ALERT_FIELDS, CONSTRUCTED_CONFIRMATION, describeActivity } from './ask_user';

type AlertSource = Record<string, unknown>;

const VERDICT_TAGS = ['az:true_positive', 'az:false_positive', 'az:inconclusive'];

export interface ClosedInvestigation {
  alert_id: string;
  user_name: string;
  summary: string;
  steps: string[];
  outcome: string;
}

const tagsOf = (source: AlertSource): string[] => {
  const tags = (source['kibana.alert.workflow_tags'] ??
    (source.kibana as { alert?: { workflow_tags?: unknown } } | undefined)?.alert
      ?.workflow_tags) as unknown;
  return Array.isArray(tags) ? tags.map(String) : [];
};

/** One closed investigation as the learning step sees it. */
export const toClosedInvestigation = (
  alertId: string,
  source: AlertSource
): ClosedInvestigation => {
  const tags = tagsOf(source);
  const userName = String(getField(source, 'user.name') ?? 'unknown user');
  const verdict = VERDICT_TAGS.find((tag) => tags.includes(tag));
  const steps = [
    ...(verdict ? [`Alert Triage verdict before any step: ${verdict.replace('az:', '')}`] : []),
    `Asked ${userName} whether it was them`,
    tags.includes(POC_USER_CONFIRMED_TAG)
      ? `${userName} replied: "${CONSTRUCTED_CONFIRMATION}" (reply constructed for the demo)`
      : `${userName} did not confirm`,
  ];
  const reason = getField(source, 'kibana.alert.workflow_reason');
  return {
    alert_id: alertId,
    user_name: userName,
    summary: `${describeActivity(source)} by ${userName}`,
    steps,
    outcome: `closed${reason ? ` as ${String(reason)}` : ''}`,
  };
};

export const renderInvestigations = (investigations: ClosedInvestigation[]): string =>
  investigations
    .map(
      ({ alert_id: alertId, summary, steps, outcome }, i) =>
        `Investigation ${i + 1} (alert ${alertId}): ${summary}.\n${steps
          .map((step) => `- ${step}`)
          .join('\n')}\n- Outcome: ${outcome}`
    )
    .join('\n\n');

export const getPocCollectClosedInvestigationsStepDefinition = () =>
  createServerStepDefinition({
    ...pocCollectClosedInvestigationsStepCommonDefinition,
    handler: async ({ input: rawInput, contextManager }) => {
      const input = pocCollectClosedInvestigationsStepCommonDefinition.inputSchema.parse(rawInput);
      const { spaceId } = contextManager.getContext().workflow;
      const search = await contextManager.getScopedEsClient().search<AlertSource>({
        index: `.alerts-security.alerts-${spaceId}`,
        size: input.max_investigations,
        _source: [...ASK_USER_ALERT_FIELDS],
        sort: [{ '@timestamp': { order: 'asc' } }],
        query: {
          bool: {
            filter: [
              { term: { 'kibana.alert.rule.uuid': input.rule_id } },
              { term: { 'kibana.alert.workflow_status': 'closed' } },
              { term: { 'kibana.alert.workflow_tags': POC_ASKED_USER_TAG } },
            ],
          },
        },
      });
      const investigations = search.hits.hits.map(({ _id, _source }) =>
        toClosedInvestigation(String(_id), _source ?? {})
      );
      const ruleName = search.hits.hits
        .map(({ _source }) => getField(_source ?? {}, 'kibana.alert.rule.name'))
        .find((name) => typeof name === 'string');

      return {
        output: {
          rule_name: typeof ruleName === 'string' ? ruleName : '',
          count: investigations.length,
          investigations,
          text: renderInvestigations(investigations),
          references: investigations.map(({ alert_id: alertId, summary, outcome }) => ({
            uri: `alert://${alertId}`,
            relation: 'derived_from',
            description: `Closed investigation: ${summary}; ${outcome}`.slice(0, 500),
          })),
        },
      };
    },
  });
