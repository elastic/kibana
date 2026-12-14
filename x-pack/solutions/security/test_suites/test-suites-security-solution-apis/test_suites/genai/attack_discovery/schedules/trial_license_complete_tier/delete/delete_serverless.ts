/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from 'expect';
import { ROLES } from '@kbn/security-solution-plugin/common/test';
import { replaceParams } from '@kbn/openapi-common/shared';
import { ATTACK_DISCOVERY_SCHEDULES_BY_ID } from '@kbn/elastic-assistant-common';
import type { FtrProviderContext } from '../../../../../../ftr_provider_context';
import {
  deleteAllAttackDiscoverySchedules,
  enableAttackDiscoverySchedulesFeature,
  getMissingAssistantAndScheduleKibanaPrivilegesError,
  getMissingScheduleKibanaPrivilegesError,
} from '../../utils/helpers';
import { getAttackDiscoverySchedulesApis } from '../../utils/apis';
import { getSimpleAttackDiscoverySchedule } from '../../mocks';
import {
  noKibanaPrivileges,
  securitySolutionOnlyAllSpace2,
  securitySolutionOnlyAllSpacesAllAttackDiscoveryMinimalAll,
} from '../../../../utils/auth/roles';
import { checkIfScheduleDoesNotExist } from '../../utils/check_schedule_does_not_exist';
import { checkIfScheduleExists } from '../../utils/check_schedule_exists';

export default ({ getService }: FtrProviderContext) => {
  const supertest = getService('supertest');
  const log = getService('log');
  const utils = getService('securitySolutionUtils');

  describe('@serverless Delete - Serverless', () => {
    let createdSchedule: any;
    const kibanaSpace1 = 'space1';

    before(async () => {
      await enableAttackDiscoverySchedulesFeature(supertest);
    });

    beforeEach(async () => {
      await deleteAllAttackDiscoverySchedules({ supertest, log });
      await deleteAllAttackDiscoverySchedules({ supertest, log, kibanaSpace: kibanaSpace1 });

      // Create a new schedule with the "super user" credentials
      const apisSuperuser = getAttackDiscoverySchedulesApis({ supertest });
      createdSchedule = await apisSuperuser.create({
        schedule: getSimpleAttackDiscoverySchedule(),
        kibanaSpace: kibanaSpace1,
      });
    });

    describe('Happy path for predefined users', () => {
      const roles = [
        'editor',
        ROLES.t3_analyst,
        ROLES.rule_author,
        ROLES.soc_manager,
        ROLES.detections_admin,
        ROLES.platform_engineer,
      ];

      roles.forEach((role) => {
        it(`should delete a schedule in a non-default space with the role "${role}"`, async () => {
          const testAgent = await utils.createSuperTest(role);

          const apis = getAttackDiscoverySchedulesApis({ supertest: testAgent });

          const deleteResult = await apis.delete({
            id: createdSchedule.id,
            kibanaSpace: kibanaSpace1,
          });
          expect(deleteResult).toEqual({ id: createdSchedule.id });

          await checkIfScheduleDoesNotExist({
            getService,
            id: createdSchedule.id,
            kibanaSpace: kibanaSpace1,
          });
        });
      });
    });

    describe('RBAC', () => {
      // These roles have `securitySolutionAttackDiscovery: minimal_all`, which grants read-only
      // Attack Discovery access without the schedule management privilege, so they cannot delete
      // schedules (mirroring their read-only Rule privileges).
      const minimalAllRoles = ['viewer', ROLES.t1_analyst, ROLES.t2_analyst];

      minimalAllRoles.forEach((role) => {
        it(`should not be able to delete a schedule with the "${role}" role`, async () => {
          const testAgent = await utils.createSuperTest(role);

          const apis = getAttackDiscoverySchedulesApis({ supertest: testAgent });

          const result = await apis.delete({
            id: createdSchedule.id,
            kibanaSpace: kibanaSpace1,
            expectedHttpCode: 403,
          });

          expect(result).toEqual(
            getMissingScheduleKibanaPrivilegesError({
              routeDetails: `DELETE ${replaceParams(ATTACK_DISCOVERY_SCHEDULES_BY_ID, {
                id: createdSchedule.id,
              })}`,
            })
          );

          await checkIfScheduleExists({
            getService,
            id: createdSchedule.id,
            kibanaSpace: kibanaSpace1,
          });
        });
      });

      it('should not be able to delete a schedule without `assistant` kibana privileges', async () => {
        const superTest = await utils.createSuperTestWithCustomRole(noKibanaPrivileges);

        const apisNoPrivileges = getAttackDiscoverySchedulesApis({ supertest: superTest });

        const result = await apisNoPrivileges.delete({
          id: createdSchedule.id,
          kibanaSpace: kibanaSpace1,
          expectedHttpCode: 403,
        });

        expect(result).toEqual(
          getMissingAssistantAndScheduleKibanaPrivilegesError({
            routeDetails: `DELETE ${replaceParams(ATTACK_DISCOVERY_SCHEDULES_BY_ID, {
              id: createdSchedule.id,
            })}`,
          })
        );

        await checkIfScheduleExists({
          getService,
          id: createdSchedule.id,
          kibanaSpace: kibanaSpace1,
        });
      });

      it('should not be able to delete a schedule without `update schedule` kibana privileges', async () => {
        const superTest = await utils.createSuperTestWithCustomRole(
          securitySolutionOnlyAllSpacesAllAttackDiscoveryMinimalAll
        );

        const apisNoPrivileges = getAttackDiscoverySchedulesApis({ supertest: superTest });

        const result = await apisNoPrivileges.delete({
          id: createdSchedule.id,
          kibanaSpace: kibanaSpace1,
          expectedHttpCode: 403,
        });

        expect(result).toEqual(
          getMissingScheduleKibanaPrivilegesError({
            routeDetails: `DELETE ${replaceParams(ATTACK_DISCOVERY_SCHEDULES_BY_ID, {
              id: createdSchedule.id,
            })}`,
          })
        );

        await checkIfScheduleExists({
          getService,
          id: createdSchedule.id,
          kibanaSpace: kibanaSpace1,
        });
      });

      it('should not be able to delete a schedule in a space without kibana privileges for that space', async () => {
        const superTest = await utils.createSuperTestWithCustomRole(securitySolutionOnlyAllSpace2);

        const apisOnlySpace2 = getAttackDiscoverySchedulesApis({ supertest: superTest });

        const result = await apisOnlySpace2.delete({
          id: createdSchedule.id,
          kibanaSpace: kibanaSpace1,
          expectedHttpCode: 403,
        });

        expect(result).toEqual(
          getMissingAssistantAndScheduleKibanaPrivilegesError({
            routeDetails: `DELETE ${replaceParams(ATTACK_DISCOVERY_SCHEDULES_BY_ID, {
              id: createdSchedule.id,
            })}`,
          })
        );

        await checkIfScheduleExists({
          getService,
          id: createdSchedule.id,
          kibanaSpace: kibanaSpace1,
        });
      });
    });
  });
};
