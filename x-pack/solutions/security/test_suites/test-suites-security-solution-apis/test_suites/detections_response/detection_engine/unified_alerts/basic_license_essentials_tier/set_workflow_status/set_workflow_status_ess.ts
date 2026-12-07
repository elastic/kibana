/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from 'expect';

import { DETECTION_ENGINE_SET_UNIFIED_ALERTS_WORKFLOW_STATUS_URL } from '@kbn/security-solution-plugin/common/constants';

import {
  ELASTIC_HTTP_VERSION_HEADER,
  X_ELASTIC_INTERNAL_ORIGIN_REQUEST,
} from '@kbn/core-http-common';
import { API_VERSIONS } from '@kbn/security-solution-entity-analytics-common';
import type { FtrProviderContext } from '../../../../../../ftr_provider_context';
import {
  noKibanaPrivileges,
  alertsReadUser,
  alertsAllUser,
  alertsUpdateLegacyUser,
} from '../../utils/auth/users';
import { getMissingAlertsUpdatePrivilegesError } from '../../utils/privileges_errors';

export default ({ getService }: FtrProviderContext) => {
  const supertestWithoutAuth = getService('supertestWithoutAuth');

  describe('@ess Set Workflow Status - ESS', () => {
    describe('RBAC', () => {
      describe('Kibana privileges', () => {
        it('should update alerts with alerts all privileges', async () => {
          const { body } = await supertestWithoutAuth
            .post(DETECTION_ENGINE_SET_UNIFIED_ALERTS_WORKFLOW_STATUS_URL)
            .auth(alertsAllUser.username, alertsAllUser.password)
            .set('kbn-xsrf', 'true')
            .set(ELASTIC_HTTP_VERSION_HEADER, API_VERSIONS.internal.v1)
            .set(X_ELASTIC_INTERNAL_ORIGIN_REQUEST, 'kibana')
            .send({
              signal_ids: ['test-id'],
              status: 'closed',
            })
            .expect(200);

          expect(body).toHaveProperty('updated');
        });

        it('should update alerts with legacy alerts update privileges', async () => {
          const { body } = await supertestWithoutAuth
            .post(DETECTION_ENGINE_SET_UNIFIED_ALERTS_WORKFLOW_STATUS_URL)
            .auth(alertsUpdateLegacyUser.username, alertsUpdateLegacyUser.password)
            .set('kbn-xsrf', 'true')
            .set(ELASTIC_HTTP_VERSION_HEADER, API_VERSIONS.internal.v1)
            .set(X_ELASTIC_INTERNAL_ORIGIN_REQUEST, 'kibana')
            .send({
              signal_ids: ['test-id'],
              status: 'closed',
            })
            .expect(200);

          expect(body).toHaveProperty('updated');
        });

        it('should not update alerts without privileges', async () => {
          const { body } = await supertestWithoutAuth
            .post(DETECTION_ENGINE_SET_UNIFIED_ALERTS_WORKFLOW_STATUS_URL)
            .auth(noKibanaPrivileges.username, noKibanaPrivileges.password)
            .set('kbn-xsrf', 'true')
            .set(ELASTIC_HTTP_VERSION_HEADER, API_VERSIONS.internal.v1)
            .set(X_ELASTIC_INTERNAL_ORIGIN_REQUEST, 'kibana')
            .send({
              signal_ids: ['test-id'],
              status: 'closed',
            })
            .expect(403);

          expect(body).toEqual(
            getMissingAlertsUpdatePrivilegesError({
              routeDetails: `POST ${DETECTION_ENGINE_SET_UNIFIED_ALERTS_WORKFLOW_STATUS_URL}`,
            })
          );
        });

        it('should not update alerts with alerts read privileges', async () => {
          const { body } = await supertestWithoutAuth
            .post(DETECTION_ENGINE_SET_UNIFIED_ALERTS_WORKFLOW_STATUS_URL)
            .auth(alertsReadUser.username, alertsReadUser.password)
            .set('kbn-xsrf', 'true')
            .set(ELASTIC_HTTP_VERSION_HEADER, API_VERSIONS.internal.v1)
            .set(X_ELASTIC_INTERNAL_ORIGIN_REQUEST, 'kibana')
            .send({
              signal_ids: ['test-id'],
              status: 'closed',
            })
            .expect(403);

          expect(body).toEqual(
            getMissingAlertsUpdatePrivilegesError({
              routeDetails: `POST ${DETECTION_ENGINE_SET_UNIFIED_ALERTS_WORKFLOW_STATUS_URL}`,
            })
          );
        });
      });
    });
  });
};
