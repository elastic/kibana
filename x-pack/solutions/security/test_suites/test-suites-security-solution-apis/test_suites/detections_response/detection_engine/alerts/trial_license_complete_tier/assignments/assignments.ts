/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import type { estypes } from '@elastic/elasticsearch';

import {
  DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
  DETECTION_ENGINE_QUERY_SIGNALS_URL,
} from '@kbn/security-solution-plugin/common/constants';
import type { DetectionAlert } from '@kbn/security-solution-plugin/common/api/detection_engine';
import {
  ALERT_SELECTION_OVER_LIMIT_ERROR_CODE,
  MAX_ALERTS_PER_QUERY_REQUEST,
} from '@kbn/security-solution-plugin/common/api/detection_engine';

import {
  createAlertsIndex,
  createRule,
  deleteAllAlerts,
  deleteAllRules,
  getAlertsByIds,
  getQueryAlertIds,
  getRuleForAlertTesting,
  waitForAlertsToBePresent,
  waitForRuleSuccess,
} from '@kbn/detections-response-ftr-services';
import { setAlertAssignees } from '../../../../utils';
import type { FtrProviderContext } from '../../../../../../ftr_provider_context';
import { EsArchivePathBuilder } from '../../../../../../es_archive_path_builder';

const ALERTS_INDEX = '.alerts-security.alerts-default';

export default ({ getService }: FtrProviderContext) => {
  const supertest = getService('supertest');
  const esArchiver = getService('esArchiver');
  const log = getService('log');
  const es = getService('es');
  const config = getService('config');
  const isServerless = config.get('serverless');
  const dataPathBuilder = new EsArchivePathBuilder(isServerless);
  const path = dataPathBuilder.getPath('auditbeat/hosts');

  describe('@ess @serverless @serverlessQA Alert User Assignment - ESS & Serverless', () => {
    describe('validation checks', () => {
      it('should give errors when no alert ids are provided', async () => {
        const { body } = await supertest
          .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
          .set('kbn-xsrf', 'true')
          .send(setAlertAssignees({ assigneesToAdd: [], assigneesToRemove: [], ids: [] }))
          .expect(400);

        expect(body).to.eql({
          error: 'Bad Request',
          message: '[request body]: ids: Too small: expected array to have >=1 items',
          statusCode: 400,
        });
      });

      it('should give errors when empty alert ids are provided', async () => {
        const { body } = await supertest
          .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
          .set('kbn-xsrf', 'true')
          .send(setAlertAssignees({ assigneesToAdd: [], assigneesToRemove: [], ids: ['123', ''] }))
          .expect(400);

        expect(body).to.eql({
          error: 'Bad Request',
          message:
            '[request body]: ids.1: Too small: expected string to have >=1 characters, ids.1: No empty strings allowed',
          statusCode: 400,
        });
      });

      it('should give errors when duplicate assignees exist in both add and remove', async () => {
        const { body } = await supertest
          .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
          .set('kbn-xsrf', 'true')
          .send(
            setAlertAssignees({
              assigneesToAdd: ['test-1'],
              assigneesToRemove: ['test-1'],
              ids: ['123'],
            })
          )
          .expect(400);

        expect(body).to.eql({
          message: ['Duplicate assignees ["test-1"] were found in the add and remove parameters.'],
          status_code: 400,
        });
      });
    });

    describe('validation checks for the query option', () => {
      const query = { match_all: {} };

      it('should give errors when both ids and query are provided', async () => {
        const { body } = await supertest
          .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
          .set('kbn-xsrf', 'true')
          .send({
            ...setAlertAssignees({
              assigneesToAdd: ['user-1'],
              assigneesToRemove: [],
              query,
            }),
            ids: ['123'],
          })
          .expect(400);

        expect(body).to.eql({
          error: 'Bad Request',
          message:
            '[request body]: Either ids or query must be provided and not both in the same request.',
          statusCode: 400,
        });
      });

      it('should give errors when neither ids nor query is provided', async () => {
        const { body } = await supertest
          .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
          .set('kbn-xsrf', 'true')
          .send({ assignees: { add: ['user-1'], remove: [] } })
          .expect(400);

        expect(body.message).to.eql(
          '[request body]: Either ids or query must be provided and not both in the same request.'
        );
      });

      it('should give errors when duplicate assignees exist in both add and remove', async () => {
        const { body } = await supertest
          .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
          .set('kbn-xsrf', 'true')
          .send(
            setAlertAssignees({
              assigneesToAdd: ['test-1'],
              assigneesToRemove: ['test-1'],
              query,
            })
          )
          .expect(400);

        expect(body).to.eql({
          message: ['Duplicate assignees ["test-1"] were found in the add and remove parameters.'],
          status_code: 400,
        });
      });

      it('should give a client error when the query is not valid Elasticsearch query DSL', async () => {
        // The route accepts any object as `query`. A malformed query must fail as a 400 and must
        // not update any alert.
        const { body } = await supertest
          .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
          .set('kbn-xsrf', 'true')
          .send(
            setAlertAssignees({
              assigneesToAdd: ['user-1'],
              assigneesToRemove: [],
              query: { unknown_query_type: {} },
            })
          )
          .expect(400);

        expect(body.message).to.contain('failed to parse');
      });

      it('should accept a query that is larger than the old size limit', async () => {
        // The route had a 64 KiB limit on the query. The status route never had one, so the limit
        // only made this route stricter. `server.maxPayload` and Elasticsearch restrain the
        // request now.
        const manyTerms = Array.from({ length: 8000 }, (_, index) => `host-${index}`);

        await supertest
          .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
          .set('kbn-xsrf', 'true')
          .send(
            setAlertAssignees({
              assigneesToAdd: ['user-1'],
              assigneesToRemove: [],
              query: { bool: { filter: [{ terms: { 'host.name': manyTerms } }] } },
            })
          )
          .expect(200);
      });

      it('should give errors when a list holds more than the maximum number of assignees', async () => {
        const tooManyAssignees = Array.from({ length: 101 }, (_, index) => `user-${index}`);

        const { body } = await supertest
          .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
          .set('kbn-xsrf', 'true')
          .send(
            setAlertAssignees({
              assigneesToAdd: tooManyAssignees,
              assigneesToRemove: [],
              query,
            })
          )
          .expect(400);

        expect(body).to.eql({
          message: 'A request can add or remove at most 100 assignees.',
          status_code: 400,
        });
      });
    });

    describe('tests with auditbeat data', () => {
      before(async () => {
        await esArchiver.load(path);
      });

      after(async () => {
        await esArchiver.unload(path);
      });

      beforeEach(async () => {
        await deleteAllRules(supertest, log);
        await createAlertsIndex(supertest, log);
      });

      afterEach(async () => {
        await deleteAllAlerts(supertest, log, es);
      });

      describe('updating assignees', () => {
        it('should add new assignees to single alert', async () => {
          const rule = {
            ...getRuleForAlertTesting(['auditbeat-*']),
            query: 'process.executable: "/usr/bin/sudo"',
          };
          const { id } = await createRule(supertest, log, rule);
          await waitForRuleSuccess({ supertest, log, id });
          await waitForAlertsToBePresent(supertest, log, 10, [id]);
          const alerts = await getAlertsByIds(supertest, log, [id]);
          const alertIds = alerts.hits.hits.map((alert) => alert._id!);
          const alertId = alertIds[0];

          const { body: updateResponse } = await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: ['user-1'],
                assigneesToRemove: [],
                ids: [alertId],
              })
            )
            .expect(200);

          expect(updateResponse.affected_count).to.eql(1);
          expect(updateResponse.errors).to.eql([]);

          const { body }: { body: estypes.SearchResponse<DetectionAlert> } = await supertest
            .post(DETECTION_ENGINE_QUERY_SIGNALS_URL)
            .set('kbn-xsrf', 'true')
            .send(getQueryAlertIds([alertId]))
            .expect(200);

          body.hits.hits.map((alert) => {
            expect(alert._source?.['kibana.alert.workflow_assignee_ids']).to.eql(['user-1']);
          });
        });

        it('should add new assignees to multiple alerts', async () => {
          const rule = {
            ...getRuleForAlertTesting(['auditbeat-*']),
            query: 'process.executable: "/usr/bin/sudo"',
          };
          const { id } = await createRule(supertest, log, rule);
          await waitForRuleSuccess({ supertest, log, id });
          await waitForAlertsToBePresent(supertest, log, 10, [id]);
          const alerts = await getAlertsByIds(supertest, log, [id]);
          const alertIds = alerts.hits.hits.map((alert) => alert._id!);

          await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: ['user-2', 'user-3'],
                assigneesToRemove: [],
                ids: alertIds,
              })
            )
            .expect(200);

          const { body }: { body: estypes.SearchResponse<DetectionAlert> } = await supertest
            .post(DETECTION_ENGINE_QUERY_SIGNALS_URL)
            .set('kbn-xsrf', 'true')
            .send(getQueryAlertIds(alertIds))
            .expect(200);

          body.hits.hits.map((alert) => {
            expect(alert._source?.['kibana.alert.workflow_assignee_ids']).to.eql([
              'user-2',
              'user-3',
            ]);
          });
        });

        it('should update assignees for single alert', async () => {
          const rule = {
            ...getRuleForAlertTesting(['auditbeat-*']),
            query: 'process.executable: "/usr/bin/sudo"',
          };
          const { id } = await createRule(supertest, log, rule);
          await waitForRuleSuccess({ supertest, log, id });
          await waitForAlertsToBePresent(supertest, log, 10, [id]);
          const alerts = await getAlertsByIds(supertest, log, [id]);
          const alertIds = alerts.hits.hits.map((alert) => alert._id!);
          const alertId = alertIds[0];

          // Assign users
          await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: ['user-1', 'user-2'],
                assigneesToRemove: [],
                ids: [alertId],
              })
            )
            .expect(200);

          // Update assignees
          await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: ['user-3'],
                assigneesToRemove: ['user-2'],
                ids: [alertId],
              })
            )
            .expect(200);

          const { body }: { body: estypes.SearchResponse<DetectionAlert> } = await supertest
            .post(DETECTION_ENGINE_QUERY_SIGNALS_URL)
            .set('kbn-xsrf', 'true')
            .send(getQueryAlertIds([alertId]))
            .expect(200);

          body.hits.hits.map((alert) => {
            expect(alert._source?.['kibana.alert.workflow_assignee_ids']).to.eql([
              'user-1',
              'user-3',
            ]);
          });
        });

        it('should update assignees for multiple alerts', async () => {
          const rule = {
            ...getRuleForAlertTesting(['auditbeat-*']),
            query: 'process.executable: "/usr/bin/sudo"',
          };
          const { id } = await createRule(supertest, log, rule);
          await waitForRuleSuccess({ supertest, log, id });
          await waitForAlertsToBePresent(supertest, log, 10, [id]);
          const alerts = await getAlertsByIds(supertest, log, [id]);
          const alertIds = alerts.hits.hits.map((alert) => alert._id!);

          // Assign users
          await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: ['user-1', 'user-2'],
                assigneesToRemove: [],
                ids: alertIds,
              })
            )
            .expect(200);

          // Update assignees
          await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: ['user-3'],
                assigneesToRemove: ['user-2'],
                ids: alertIds,
              })
            )
            .expect(200);

          const { body }: { body: estypes.SearchResponse<DetectionAlert> } = await supertest
            .post(DETECTION_ENGINE_QUERY_SIGNALS_URL)
            .set('kbn-xsrf', 'true')
            .send(getQueryAlertIds(alertIds))
            .expect(200);

          body.hits.hits.map((alert) => {
            expect(alert._source?.['kibana.alert.workflow_assignee_ids']).to.eql([
              'user-1',
              'user-3',
            ]);
          });
        });

        it('should add assignee once to the alert even if same assignee was passed multiple times', async () => {
          const rule = {
            ...getRuleForAlertTesting(['auditbeat-*']),
            query: 'process.executable: "/usr/bin/sudo"',
          };
          const { id } = await createRule(supertest, log, rule);
          await waitForRuleSuccess({ supertest, log, id });
          await waitForAlertsToBePresent(supertest, log, 10, [id]);
          const alerts = await getAlertsByIds(supertest, log, [id]);
          const alertIds = alerts.hits.hits.map((alert) => alert._id!);

          await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: ['user-1', 'user-1', 'user-1', 'user-2'],
                assigneesToRemove: [],
                ids: alertIds,
              })
            )
            .expect(200);

          const { body }: { body: estypes.SearchResponse<DetectionAlert> } = await supertest
            .post(DETECTION_ENGINE_QUERY_SIGNALS_URL)
            .set('kbn-xsrf', 'true')
            .send(getQueryAlertIds(alertIds))
            .expect(200);

          body.hits.hits.map((alert) => {
            expect(alert._source?.['kibana.alert.workflow_assignee_ids']).to.eql([
              'user-1',
              'user-2',
            ]);
          });
        });

        it('should remove assignee once to the alert even if same assignee was passed multiple times', async () => {
          const rule = {
            ...getRuleForAlertTesting(['auditbeat-*']),
            query: 'process.executable: "/usr/bin/sudo"',
          };
          const { id } = await createRule(supertest, log, rule);
          await waitForRuleSuccess({ supertest, log, id });
          await waitForAlertsToBePresent(supertest, log, 10, [id]);
          const alerts = await getAlertsByIds(supertest, log, [id]);
          const alertIds = alerts.hits.hits.map((alert) => alert._id!);

          await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: ['user-1', 'user-2'],
                assigneesToRemove: [],
                ids: alertIds,
              })
            )
            .expect(200);

          await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: [],
                assigneesToRemove: ['user-2', 'user-2'],
                ids: alertIds,
              })
            )
            .expect(200);

          const { body }: { body: estypes.SearchResponse<DetectionAlert> } = await supertest
            .post(DETECTION_ENGINE_QUERY_SIGNALS_URL)
            .set('kbn-xsrf', 'true')
            .send(getQueryAlertIds(alertIds))
            .expect(200);

          body.hits.hits.map((alert) => {
            expect(alert._source?.['kibana.alert.workflow_assignee_ids']).to.eql(['user-1']);
          });
        });

        it('should not update assignees if both `add` and `remove` are empty', async () => {
          const rule = {
            ...getRuleForAlertTesting(['auditbeat-*']),
            query: 'process.executable: "/usr/bin/sudo"',
          };
          const { id } = await createRule(supertest, log, rule);
          await waitForRuleSuccess({ supertest, log, id });
          await waitForAlertsToBePresent(supertest, log, 10, [id]);
          const alerts = await getAlertsByIds(supertest, log, [id]);
          const alertIds = alerts.hits.hits.map((alert) => alert._id!);

          await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: ['user-1', 'user-2'],
                assigneesToRemove: [],
                ids: alertIds,
              })
            )
            .expect(200);

          await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: [],
                assigneesToRemove: [],
                ids: alertIds,
              })
            )
            .expect(200);

          const { body }: { body: estypes.SearchResponse<DetectionAlert> } = await supertest
            .post(DETECTION_ENGINE_QUERY_SIGNALS_URL)
            .set('kbn-xsrf', 'true')
            .send(getQueryAlertIds(alertIds))
            .expect(200);

          body.hits.hits.map((alert) => {
            expect(alert._source?.['kibana.alert.workflow_assignee_ids']).to.eql([
              'user-1',
              'user-2',
            ]);
          });
        });

        it('should not update assignees when adding user which is assigned to alert', async () => {
          const rule = {
            ...getRuleForAlertTesting(['auditbeat-*']),
            query: 'process.executable: "/usr/bin/sudo"',
          };
          const { id } = await createRule(supertest, log, rule);
          await waitForRuleSuccess({ supertest, log, id });
          await waitForAlertsToBePresent(supertest, log, 10, [id]);
          const alerts = await getAlertsByIds(supertest, log, [id]);
          const alertIds = alerts.hits.hits.map((alert) => alert._id!);

          await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: ['user-1', 'user-2'],
                assigneesToRemove: [],
                ids: alertIds,
              })
            )
            .expect(200);

          await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: ['user-2'],
                assigneesToRemove: [],
                ids: alertIds,
              })
            )
            .expect(200);

          const { body }: { body: estypes.SearchResponse<DetectionAlert> } = await supertest
            .post(DETECTION_ENGINE_QUERY_SIGNALS_URL)
            .set('kbn-xsrf', 'true')
            .send(getQueryAlertIds(alertIds))
            .expect(200);

          body.hits.hits.map((alert) => {
            expect(alert._source?.['kibana.alert.workflow_assignee_ids']).to.eql([
              'user-1',
              'user-2',
            ]);
          });
        });

        it('should not update assignees when removing user which is not assigned to alert', async () => {
          const rule = {
            ...getRuleForAlertTesting(['auditbeat-*']),
            query: 'process.executable: "/usr/bin/sudo"',
          };
          const { id } = await createRule(supertest, log, rule);
          await waitForRuleSuccess({ supertest, log, id });
          await waitForAlertsToBePresent(supertest, log, 10, [id]);
          const alerts = await getAlertsByIds(supertest, log, [id]);
          const alertIds = alerts.hits.hits.map((alert) => alert._id!);

          await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: ['user-1', 'user-2'],
                assigneesToRemove: [],
                ids: alertIds,
              })
            )
            .expect(200);

          await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: [],
                assigneesToRemove: ['user-3'],
                ids: alertIds,
              })
            )
            .expect(200);

          const { body }: { body: estypes.SearchResponse<DetectionAlert> } = await supertest
            .post(DETECTION_ENGINE_QUERY_SIGNALS_URL)
            .set('kbn-xsrf', 'true')
            .send(getQueryAlertIds(alertIds))
            .expect(200);

          body.hits.hits.map((alert) => {
            expect(alert._source?.['kibana.alert.workflow_assignee_ids']).to.eql([
              'user-1',
              'user-2',
            ]);
          });
        });
      });

      describe('updating assignees by query', () => {
        const createAlertsForRule = async () => {
          const rule = {
            ...getRuleForAlertTesting(['auditbeat-*']),
            query: 'process.executable: "/usr/bin/sudo"',
          };
          const { id } = await createRule(supertest, log, rule);
          await waitForRuleSuccess({ supertest, log, id });
          await waitForAlertsToBePresent(supertest, log, 10, [id]);
          const alerts = await getAlertsByIds(supertest, log, [id]);
          return { ruleId: id, alertIds: alerts.hits.hits.map((alert) => alert._id!) };
        };

        const getAssignees = async (alertIds: string[]) => {
          const { body }: { body: estypes.SearchResponse<DetectionAlert> } = await supertest
            .post(DETECTION_ENGINE_QUERY_SIGNALS_URL)
            .set('kbn-xsrf', 'true')
            .send(getQueryAlertIds(alertIds))
            .expect(200);

          return body.hits.hits.map((alert) => ({
            id: alert._id,
            assignees: alert._source?.['kibana.alert.workflow_assignee_ids'],
          }));
        };

        it('should add assignees to every alert the query matches', async () => {
          const { ruleId, alertIds } = await createAlertsForRule();

          const { body } = await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: ['user-1', 'user-2'],
                assigneesToRemove: [],
                query: { bool: { filter: [{ term: { 'kibana.alert.rule.uuid': ruleId } }] } },
              })
            )
            .expect(200);

          expect(body.updated).to.eql(alertIds.length);
          expect(body.affected_count).to.eql(alertIds.length);
          expect(body.errors).to.eql([]);
          const alerts = await getAssignees(alertIds);
          expect(alerts.length).to.eql(alertIds.length);
          alerts.forEach(({ assignees }) => expect(assignees).to.eql(['user-1', 'user-2']));
        });

        it('should remove assignees from every alert the query matches', async () => {
          const { ruleId, alertIds } = await createAlertsForRule();
          const query = { bool: { filter: [{ term: { 'kibana.alert.rule.uuid': ruleId } }] } };

          await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: ['user-1', 'user-2'],
                assigneesToRemove: [],
                ids: alertIds,
              })
            )
            .expect(200);
          await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(setAlertAssignees({ assigneesToAdd: [], assigneesToRemove: ['user-2'], query }))
            .expect(200);

          const alerts = await getAssignees(alertIds);
          expect(alerts.length).to.eql(alertIds.length);
          alerts.forEach(({ assignees }) => expect(assignees).to.eql(['user-1']));
        });

        it('should only update the alerts the query matches', async () => {
          // Encoding WHY: a query-based update must not touch alerts outside the query.
          const { alertIds } = await createAlertsForRule();
          const [matchedId, ...otherIds] = alertIds;

          await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: ['user-1'],
                assigneesToRemove: [],
                query: { ids: { values: [matchedId] } },
              })
            )
            .expect(200);

          const alerts = await getAssignees(alertIds);
          expect(alerts.find(({ id }) => id === matchedId)?.assignees).to.eql(['user-1']);
          alerts
            .filter(({ id }) => otherIds.includes(id!))
            .forEach(({ assignees }) => expect(assignees ?? []).to.eql([]));
        });

        it('should return 200 and update nothing when the query matches no alerts', async () => {
          await createAlertsForRule();

          const { body } = await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: ['user-1'],
                assigneesToRemove: [],
                query: { ids: { values: ['no-such-alert'] } },
              })
            )
            .expect(200);

          expect(body.updated).to.eql(0);
          expect(body.affected_count).to.eql(0);
        });

        // On serverless the alerts are in a data stream, which does not accept a second index.
        it('@skipInServerless should report the updated alerts and the failed alert when a part of the alerts fails', async () => {
          // Elasticsearch answers a partial update with an error status. The analyst must still
          // see which alerts changed, so the route reports the two groups.
          const { ruleId, alertIds } = await createAlertsForRule();
          const {
            hits: {
              hits: [alert],
            },
          } = await es.search({
            index: '.alerts-security.alerts-*',
            size: 1,
            query: { term: { 'kibana.alert.rule.uuid': ruleId } },
          });
          // An alert in a backing index that rejects writes is an alert that the update cannot change.
          const blockedIndex = `${alert._index}-blocked`;
          const blockedAlertId = 'alert-in-blocked-index';
          await es.index({
            index: blockedIndex,
            id: blockedAlertId,
            document: alert._source,
            refresh: true,
          });

          try {
            await es.indices.updateAliases({
              actions: [
                {
                  add: {
                    index: blockedIndex,
                    alias: ALERTS_INDEX,
                    is_hidden: true,
                  },
                },
              ],
            });
            await es.indices.addBlock({ index: blockedIndex, block: 'write' });

            const { body } = await supertest
              .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
              .set('kbn-xsrf', 'true')
              .send(
                setAlertAssignees({
                  assigneesToAdd: ['user-1'],
                  assigneesToRemove: [],
                  query: { bool: { filter: [{ term: { 'kibana.alert.rule.uuid': ruleId } }] } },
                })
              )
              .expect(200);

            expect(body.affected_count).to.eql(alertIds.length);
            expect(body.errors.length).to.eql(1);
            expect(body.errors[0].id).to.eql(blockedAlertId);
            expect(body.errors[0].status_code).to.eql(403);
            const alerts = await getAssignees(alertIds);
            alerts.forEach(({ assignees }) => expect(assignees).to.eql(['user-1']));
          } finally {
            // `deleteAllAlerts` cannot delete from an index that rejects writes.
            await es.indices.delete({ index: blockedIndex });
          }
        });

        it('should give an error code and update nothing when the query matches more alerts than the limit', async () => {
          // One request updates all the matched alerts, so the route rejects a selection that is
          // too large. The UI reads the code to tell the analyst to make the selection smaller.
          const { alertIds } = await createAlertsForRule();
          // The alerts are in an alias on ESS and in a data stream on serverless. A `create`
          // through that name writes to the two.
          const { errors: hasBulkErrors } = await es.bulk({
            refresh: true,
            operations: Array.from({ length: MAX_ALERTS_PER_QUERY_REQUEST + 1 }, () => [
              { create: { _index: ALERTS_INDEX } },
              { '@timestamp': new Date().toISOString() },
            ]).flat(),
          });
          expect(hasBulkErrors).to.be(false);

          const { body } = await supertest
            .post(DETECTION_ENGINE_ALERT_ASSIGNEES_URL)
            .set('kbn-xsrf', 'true')
            .send(
              setAlertAssignees({
                assigneesToAdd: ['user-1'],
                assigneesToRemove: [],
                query: { match_all: {} },
              })
            )
            .expect(400);

          expect(body.attributes).to.eql({
            code: ALERT_SELECTION_OVER_LIMIT_ERROR_CODE,
            limit: MAX_ALERTS_PER_QUERY_REQUEST,
          });
          const alerts = await getAssignees(alertIds);
          alerts.forEach(({ assignees }) => expect(assignees ?? []).to.eql([]));
        });
      });
    });
  });
};
