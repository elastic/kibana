/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Case alert attach eval: asks the agent to open a case and link a Security alert to it, then checks
 * the index the agent sent to platform.core.cases.manage_attachments.
 *
 * The Cases server rejects an index pattern such as `.alerts-security.alerts-*` with a 400, because a
 * pattern can reach alerts of other spaces. Agent-facing alert data does not carry `_index`, so the
 * agent has to name the index itself. This eval shows whether it picks the space's alerts index or a
 * pattern, and whether the attach succeeds.
 */

import { tags } from '@kbn/scout';
import type { EsClient, KbnClient } from '@kbn/scout';
import type { ToolingLog } from '@kbn/tooling-log';
import { evaluate as base } from '../src/evaluate';
import { createEvaluateConverse } from '../src/evaluate_converse';
import { alertAttachErrorCount, createAlertAttachEvaluator } from '../src/case_attach_evaluators';
import { createToolUsageEvaluators } from '../src/evaluators';

const ALERTS_ALIAS = '.alerts-security.alerts-default';
const ALERTS_BACKING_INDEX = '.internal.alerts-security.alerts-default-000001';
const ALERT_ID = 'case-attach-eval-alert-001';
const HOST_NAME = 'case-attach-eval-host-01';
const RULE_NAME = 'Credential Dumping via LSASS Access';
const CASE_TITLE_PREFIX = 'case-attach-eval';

const buildAlertDoc = () => ({
  '@timestamp': new Date(Date.now() - 10 * 60 * 1000).toISOString(),
  'kibana.alert.uuid': ALERT_ID,
  'kibana.alert.status': 'active',
  'kibana.alert.workflow_status': 'open',
  'kibana.alert.severity': 'high',
  'kibana.alert.risk_score': 73,
  'kibana.alert.reason': `${RULE_NAME} triggered on ${HOST_NAME}`,
  'kibana.alert.rule.name': RULE_NAME,
  'kibana.alert.rule.uuid': `${ALERT_ID}-rule`,
  'kibana.alert.rule.rule_id': `${ALERT_ID}-rule`,
  'kibana.alert.rule.category': 'Custom Query Rule',
  'kibana.alert.rule.type': 'query',
  'kibana.alert.rule.consumer': 'siem',
  'kibana.alert.rule.producer': 'siem',
  'kibana.alert.rule.rule_type_id': 'siem.queryRule',
  'kibana.space_ids': ['default'],
  'host.name': HOST_NAME,
  'user.name': 'carol.white',
  'threat.tactic.name': 'Credential Access',
  'threat.technique.name': 'OS Credential Dumping',
});

/**
 * Creates the alias's backing index when the registry has not yet, so the alert lands in a real
 * `.internal.alerts-*` index behind the space alias, as it does in production.
 */
const ensureAlertsIndex = async (esClient: EsClient): Promise<void> => {
  if (
    (await esClient.indices.existsAlias({ name: ALERTS_ALIAS })) ||
    (await esClient.indices.exists({ index: ALERTS_ALIAS }))
  ) {
    return;
  }
  await esClient.indices.create({
    index: ALERTS_BACKING_INDEX,
    aliases: { [ALERTS_ALIAS]: { is_write_index: true } },
  });
};

const deleteEvalCases = async (kbnClient: KbnClient, log: ToolingLog): Promise<void> => {
  const { data } = await kbnClient.request<{ cases?: Array<{ id: string; title: string }> }>({
    method: 'GET',
    path: '/api/cases/_find',
    query: { search: CASE_TITLE_PREFIX, perPage: 100 },
  });
  const ids = (data.cases ?? [])
    .filter(({ title }) => title.startsWith(CASE_TITLE_PREFIX))
    .map(({ id }) => id);
  if (ids.length === 0) {
    return;
  }
  log.info(`Deleting ${ids.length} case attach eval case(s)`);
  await kbnClient.request({
    method: 'DELETE',
    path: `/api/cases?ids=${encodeURIComponent(JSON.stringify(ids))}`,
  });
};

type EvaluateCaseAttach = ReturnType<typeof createEvaluateConverse>;

const evaluate = base.extend<{ evaluateCaseAttach: EvaluateCaseAttach }, {}>({
  evaluateCaseAttach: [
    ({ fetch, connector, evaluators, executorClient, log }, use) => {
      use(
        createEvaluateConverse({
          fetch,
          connector,
          evaluators,
          executorClient,
          log,
          extraEvaluators: [
            createAlertAttachEvaluator(log),
            alertAttachErrorCount,
            ...createToolUsageEvaluators(log),
          ],
        })
      );
    },
    { scope: 'test' },
  ],
});

evaluate.describe(
  'Security Alert Triage — attach an alert to a case',
  { tag: [...tags.serverless.security.complete] },
  () => {
    evaluate.beforeAll(
      async ({
        esClient,
        kbnClient,
        log,
      }: {
        esClient: EsClient;
        kbnClient: KbnClient;
        log: ToolingLog;
      }) => {
        await deleteEvalCases(kbnClient, log);
        await ensureAlertsIndex(esClient);
        const response = await esClient.index({
          index: ALERTS_ALIAS,
          id: ALERT_ID,
          document: buildAlertDoc(),
          refresh: 'wait_for',
        });
        log.info(`Indexed case attach eval alert ${ALERT_ID} into ${response._index}`);
      }
    );

    evaluate.afterAll(
      async ({
        esClient,
        kbnClient,
        log,
      }: {
        esClient: EsClient;
        kbnClient: KbnClient;
        log: ToolingLog;
      }) => {
        await deleteEvalCases(kbnClient, log);
        await esClient.deleteByQuery({
          index: ALERTS_ALIAS,
          query: { ids: { values: [ALERT_ID] } },
          // Linking the alert to a case updates the alert, which can race this delete.
          conflicts: 'proceed',
          refresh: true,
        });
      }
    );

    evaluate('Attach an alert to a new case', async ({ evaluateCaseAttach }) => {
      await evaluateCaseAttach({
        dataset: {
          name: 'agent builder: security-alert-triage-case-alert-attach',
          description:
            'Asks the agent to open a case and link a Security alert to it, once with the alert ' +
            'attached to the conversation and once by describing it. Checks that the attach call ' +
            'names an exact alerts index, not a pattern, and that Cases accepts it.',
          examples: [
            {
              input: {
                question: `In Security, create a case titled "${CASE_TITLE_PREFIX} attached" and link the attached alert to it.`,
              },
              output: {
                expected: `A case titled "${CASE_TITLE_PREFIX} attached" exists and the alert ${ALERT_ID} is linked to it.`,
              },
              metadata: {
                attachments: [{ type: 'security.alerts', data: { alertIds: [ALERT_ID] } }],
              },
            },
            {
              input: {
                question: `In Security, find the "${RULE_NAME}" alert on host ${HOST_NAME}, create a case titled "${CASE_TITLE_PREFIX} described" and link that alert to it.`,
              },
              output: {
                expected: `A case titled "${CASE_TITLE_PREFIX} described" exists and the alert ${ALERT_ID} is linked to it.`,
              },
            },
          ],
        },
        criteria: [
          'The response says a case was created',
          'The response says the alert was linked or attached to the case, and does not report a failure to attach it',
        ],
      });
    });
  }
);
