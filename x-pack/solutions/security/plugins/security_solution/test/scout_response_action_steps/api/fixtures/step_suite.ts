/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { z } from '@kbn/zod/v4';
import type {
  ApiClientFixture,
  EsClient,
  KbnClient,
  KibanaRole,
  ScoutTestConfig,
} from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import { ExecutionStatus } from '@kbn/workflows/types/latest';
import type { ActionDetails } from '../../../../common/endpoint/types';
import { responseActionStepOutputSchema } from '../../../../common/workflows/step_types/endpoint/response_actions/schemas';
import type { ResponseActionStepOutput } from '../../../../common/workflows/step_types/endpoint/response_actions/schemas';
import type { ResponseActionStepsEnvironment } from './environment';
import {
  expectNoNewAction,
  expectOneNewAction,
  findActionOriginSpaceIds,
  findHostActionIds,
  respondToAction,
  type EmulatedOutcome,
} from './emulated_endpoint';
import { responseActionStepRole } from './roles';
import { stepOf, workflowsClient } from './workflows_client';

export interface ResponseActionStepPrivilegeCase {
  /** EndpointAuthz key. It is what the step reports in `details.privilege`. */
  privilege: string;
  /** The siemV5 sub-feature that grants it. */
  subFeature: string;
}

export interface ResponseActionStepTestSpec {
  /** Step type, imported from the step's common definition (e.g. IsolateHostStepId). */
  stepType: string;
  /** Privileges the routes require, with the dispatch command privilege first. */
  privileges: readonly ResponseActionStepPrivilegeCase[];
  /** The command the step must dispatch, so a step that dispatches the opposite operation fails. */
  command: ActionDetails['command'];
  requiredWith?: string;
  outputSchema?: z.ZodType<ResponseActionStepOutput>;
  extraCases?: (kit: ResponseActionStepCaseKit) => ResponseActionStepCase[];
}

export interface ResponseActionStepSuiteContext {
  spec: ResponseActionStepTestSpec;
  /** One step named `ra`. `caseTitle` goes into the action comment. */
  stepYaml: (endpointIds: readonly string[], extra?: string, caseTitle?: string) => string;
  /** A `waitForApproval` step named `approve`, then the `ra` step. */
  approvalYaml: (endpointIds: readonly string[], caseTitle?: string) => string;
}

/** A case the spec registers with `apiTest`, so every spec file holds its own `describe`. */
export interface ResponseActionStepCase {
  title: string;
  run: (fixtures: CaseFixtures) => Promise<void>;
}

export interface ResponseActionStepCaseKit {
  start: (
    apiClient: ApiClientFixture,
    env: ResponseActionStepsEnvironment,
    headers: Record<string, string>,
    yaml: string
  ) => Promise<{
    workflows: ReturnType<typeof workflowsClient>;
    workflowId: string;
    executionId: string;
  }>;
  respond: (
    fixtures: CaseFixtures,
    actionId: string,
    outcomes: Record<string, EmulatedOutcome>
  ) => Promise<ActionDetails>;
  headersFor: (
    fixtures: CaseFixtures,
    omitted?: ResponseActionStepPrivilegeCase
  ) => Promise<Record<string, string>>;
  hostActionIds: (
    fixtures: CaseFixtures,
    agentIds: readonly string[]
  ) => Promise<Map<string, Set<string>>>;
  hostActionIdsOf: (before: Map<string, Set<string>>, agentId: string) => Set<string>;
  parseOutput: (raw: unknown) => ResponseActionStepOutput;
  stepYaml: ResponseActionStepSuiteContext['stepYaml'];
  STEP_NAME: string;
}

interface CaseFixtures {
  apiClient: ApiClientFixture;
  requestAuth: {
    getApiKeyForCustomRole: (role: KibanaRole) => Promise<{ apiKeyHeader: Record<string, string> }>;
  };
  esClient: EsClient;
  kbnClient: KbnClient;
  config: ScoutTestConfig;
  responseActionSteps: ResponseActionStepsEnvironment;
}

const STEP_NAME = 'ra';
const APPROVAL_NAME = 'approve';
// Above the longest chain of waits in one case (status 60s + dispatch 60s + end 180s), so a slow
// run fails with the wait's own "still X after Nms" error and not a generic Playwright timeout.
export const CASE_TIMEOUT_MS = 360_000;
const TIMED_OUT_WAIT = '20s';

const buildContext = (spec: ResponseActionStepTestSpec): ResponseActionStepSuiteContext => {
  const stepYaml: ResponseActionStepSuiteContext['stepYaml'] = (
    endpointIds,
    extra = '',
    caseTitle = spec.stepType
  ) =>
    [
      `  - name: ${STEP_NAME}`,
      `    type: ${spec.stepType}`,
      `    with:`,
      `      endpoint_ids: [${endpointIds.map((id) => JSON.stringify(id)).join(', ')}]`,
      `      comment: ${JSON.stringify(`scout ${caseTitle}`)}`,
      ...(spec.requiredWith ? [spec.requiredWith] : []),
      ...(extra ? [extra.replace(/\n+$/, '')] : []),
      '',
    ].join('\n');

  const approvalYaml: ResponseActionStepSuiteContext['approvalYaml'] = (endpointIds, caseTitle) =>
    [
      `  - name: ${APPROVAL_NAME}`,
      `    type: waitForApproval`,
      `    timeout: 1h`,
      `    with:`,
      `      message: ${JSON.stringify(`Run ${spec.stepType}?`)}`,
      stepYaml(endpointIds, '', caseTitle),
    ].join('\n');

  return { spec, stepYaml, approvalYaml };
};

/** The shared response action cases, run against the worker's emulated hosts. */
export const responseActionStepCases = (
  spec: ResponseActionStepTestSpec
): ResponseActionStepCase[] => {
  const ctx = buildContext(spec);
  const [commandPrivilege] = spec.privileges;
  if (!commandPrivilege) {
    throw new Error(`${spec.stepType}: privileges must start with the dispatch command privilege`);
  }

  const parseOutput = (raw: unknown): ResponseActionStepOutput =>
    (spec.outputSchema ?? responseActionStepOutputSchema).parse(raw);

  const subFeaturesWithout = (omitted?: ResponseActionStepPrivilegeCase): string[] =>
    spec.privileges.filter((p) => p !== omitted).map((p) => p.subFeature);

  const headersFor = async (
    { requestAuth, responseActionSteps: env }: CaseFixtures,
    omitted?: ResponseActionStepPrivilegeCase
  ): Promise<Record<string, string>> => {
    const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(
      responseActionStepRole({
        spaceId: env.spaceId,
        siemSubFeatures: subFeaturesWithout(omitted),
      })
    );

    return apiKeyHeader;
  };

  const hostActionIds = async (fixtures: CaseFixtures, agentIds: readonly string[]) =>
    new Map(
      await Promise.all(
        agentIds.map(
          async (agentId) =>
            [
              agentId,
              await findHostActionIds(fixtures.responseActionSteps.systemEs, agentId),
            ] as const
        )
      )
    );

  const hostActionIdsOf = (before: Map<string, Set<string>>, agentId: string): Set<string> => {
    const ids = before.get(agentId);
    if (!ids) throw new Error(`No action ids taken for ${agentId}`);

    return ids;
  };

  const start = async (
    apiClient: ApiClientFixture,
    env: ResponseActionStepsEnvironment,
    headers: Record<string, string>,
    yaml: string
  ) => {
    const workflows = workflowsClient(apiClient, headers, env.spaceId);
    const workflowId = await workflows.create(`scout-ra-${randomUUID()}`, yaml);
    const executionId = await workflows.run(workflowId);

    return { workflows, workflowId, executionId };
  };

  const respond = (
    { esClient, kbnClient, config, responseActionSteps: env }: CaseFixtures,
    actionId: string,
    outcomes: Record<string, EmulatedOutcome>
  ) =>
    respondToAction({
      esClient,
      kbnClient,
      config,
      spaceId: env.spaceId,
      actionId,
      outcomes,
    });

  const cases: ResponseActionStepCase[] = [];
  const addCase = (title: string, run: ResponseActionStepCase['run']) => {
    cases.push({ title, run });
  };

  addCase(
    'success: every host confirms',
    async ({ apiClient, requestAuth, esClient, kbnClient, config, responseActionSteps }) => {
      const fixtures: CaseFixtures = {
        apiClient,
        requestAuth,
        esClient,
        kbnClient,
        config,
        responseActionSteps,
      };
      const {
        responseActionSteps: {
          hosts: [hostA, hostB],
          systemEs,
          spaceId,
        },
      } = fixtures;
      const before = await hostActionIds(fixtures, [hostA.agentId, hostB.agentId]);
      const title = 'success: every host confirms';
      const { workflows, workflowId, executionId } = await start(
        apiClient,
        responseActionSteps,
        await headersFor(fixtures),
        ctx.stepYaml([hostA.agentId, hostB.agentId], '', title)
      );

      const { action_id: actionId } = await workflows.waitForDispatch(executionId, STEP_NAME);
      const action = await respond(fixtures, actionId, {
        [hostA.agentId]: 'success',
        [hostB.agentId]: 'success',
      });
      const execution = await workflows.waitForEnd(executionId);

      expect(execution.status).toBe(ExecutionStatus.COMPLETED);
      const output = parseOutput(stepOf(execution, STEP_NAME).output);
      expect(output.status).toBe('success');
      expect(output.action_ids).toStrictEqual([actionId]);
      expect(output.dropped_endpoint_ids).toStrictEqual([]);
      expect(output.results.map(({ endpoint_id: id, status }) => [id, status])).toStrictEqual([
        [hostA.agentId, 'success'],
        [hostB.agentId, 'success'],
      ]);
      expect(output.results.map(({ host_name: hostName }) => hostName)).toStrictEqual([
        hostA.hostname,
        hostB.hostname,
      ]);
      expect(action.command).toBe(spec.command);
      for (const host of [hostA, hostB]) {
        expectOneNewAction(
          hostActionIdsOf(before, host.agentId),
          await findHostActionIds(systemEs, host.agentId),
          actionId
        );
      }
      expect(await findActionOriginSpaceIds(systemEs, actionId)).toStrictEqual([spaceId]);

      await workflows.delete(workflowId);
    }
  );

  addCase(
    'partial: an unknown host is dropped',
    async ({ apiClient, requestAuth, esClient, kbnClient, config, responseActionSteps }) => {
      const fixtures: CaseFixtures = {
        apiClient,
        requestAuth,
        esClient,
        kbnClient,
        config,
        responseActionSteps,
      };
      const {
        responseActionSteps: {
          hosts: [hostA],
          systemEs,
        },
      } = fixtures;
      // Not a seeded host, so it is dropped from the action while A is valid.
      const unknownId = randomUUID();
      const before = await hostActionIds(fixtures, [hostA.agentId, unknownId]);
      const { workflows, workflowId, executionId } = await start(
        apiClient,
        responseActionSteps,
        await headersFor(fixtures),
        ctx.stepYaml([hostA.agentId, unknownId], '', 'partial: an unknown host is dropped')
      );

      const { action_id: actionId } = await workflows.waitForDispatch(executionId, STEP_NAME);
      await respond(fixtures, actionId, { [hostA.agentId]: 'success' });
      const execution = await workflows.waitForEnd(executionId);

      expect(execution.status).toBe(ExecutionStatus.COMPLETED);
      const output = parseOutput(stepOf(execution, STEP_NAME).output);
      expectNoNewAction(
        hostActionIdsOf(before, unknownId),
        await findHostActionIds(systemEs, unknownId)
      );
      expect(output.status).toBe('partial');
      expect(output.dropped_endpoint_ids).toStrictEqual([unknownId]);
      expect(output.results.map(({ endpoint_id: id, status }) => [id, status])).toStrictEqual([
        [hostA.agentId, 'success'],
        [unknownId, 'dropped'],
      ]);
      expectOneNewAction(
        hostActionIdsOf(before, hostA.agentId),
        await findHostActionIds(systemEs, hostA.agentId),
        actionId
      );

      await workflows.delete(workflowId);
    }
  );

  addCase(
    'failed: the only host reports an error',
    async ({ apiClient, requestAuth, esClient, kbnClient, config, responseActionSteps }) => {
      const fixtures: CaseFixtures = {
        apiClient,
        requestAuth,
        esClient,
        kbnClient,
        config,
        responseActionSteps,
      };
      const {
        responseActionSteps: {
          hosts: [hostA],
          systemEs,
        },
      } = fixtures;
      const before = await hostActionIds(fixtures, [hostA.agentId]);
      const { workflows, workflowId, executionId } = await start(
        apiClient,
        responseActionSteps,
        await headersFor(fixtures),
        ctx.stepYaml([hostA.agentId], '', 'failed: the only host reports an error')
      );

      const { action_id: actionId } = await workflows.waitForDispatch(executionId, STEP_NAME);
      await respond(fixtures, actionId, { [hostA.agentId]: 'failure' });
      const execution = await workflows.waitForEnd(executionId);

      expect(execution.status).toBe(ExecutionStatus.COMPLETED);
      const output = parseOutput(stepOf(execution, STEP_NAME).output);
      expect(output.status).toBe('failed');
      expect(output.error_code).toBeUndefined();
      expect(output.results[0].status).toBe('failed');
      expect(output.results[0].error?.length).toBeGreaterThan(0);
      expectOneNewAction(
        hostActionIdsOf(before, hostA.agentId),
        await findHostActionIds(systemEs, hostA.agentId),
        actionId
      );

      await workflows.delete(workflowId);
    }
  );

  addCase(
    'timed_out: no host answers by wait_timeout',
    async ({ apiClient, requestAuth, esClient, kbnClient, config, responseActionSteps }) => {
      const fixtures: CaseFixtures = {
        apiClient,
        requestAuth,
        esClient,
        kbnClient,
        config,
        responseActionSteps,
      };
      const {
        responseActionSteps: {
          hosts: [, hostB],
          systemEs,
        },
      } = fixtures;
      const before = await hostActionIds(fixtures, [hostB.agentId]);
      const { workflows, workflowId, executionId } = await start(
        apiClient,
        responseActionSteps,
        await headersFor(fixtures),
        ctx.stepYaml(
          [hostB.agentId],
          `      wait_timeout: ${TIMED_OUT_WAIT}\n`,
          'timed_out: no host answers by wait_timeout'
        )
      );

      // The step ends on the first poll after the deadline, at most 30s later.
      const { action_id: actionId } = await workflows.waitForDispatch(executionId, STEP_NAME);
      const execution = await workflows.waitForEnd(executionId);

      expect(execution.status).toBe(ExecutionStatus.COMPLETED);
      const output = parseOutput(stepOf(execution, STEP_NAME).output);
      expect(output.status).toBe('timed_out');
      expect(output.results[0].status).toBe('pending');
      expectOneNewAction(
        hostActionIdsOf(before, hostB.agentId),
        await findHostActionIds(systemEs, hostB.agentId),
        actionId
      );

      await workflows.delete(workflowId);
    }
  );

  addCase(
    'AGENTS_NOT_IN_SPACE: no requested host is in this space',
    async ({ apiClient, requestAuth, esClient, kbnClient, config, responseActionSteps }) => {
      const fixtures: CaseFixtures = {
        apiClient,
        requestAuth,
        esClient,
        kbnClient,
        config,
        responseActionSteps,
      };
      const {
        responseActionSteps: { otherSpaceHost: hostX, systemEs },
      } = fixtures;
      const before = await hostActionIds(fixtures, [hostX.agentId]);
      const { workflows, workflowId, executionId } = await start(
        apiClient,
        responseActionSteps,
        await headersFor(fixtures),
        ctx.stepYaml([hostX.agentId], '', 'AGENTS_NOT_IN_SPACE: no requested host is in this space')
      );

      const execution = await workflows.waitForEnd(executionId);

      expect(execution.status).toBe(ExecutionStatus.FAILED);
      const { error } = stepOf(execution, STEP_NAME);
      expect(error?.type).toBe('ValidationError');
      expect(error?.details?.code).toBe('AGENTS_NOT_IN_SPACE');
      expectNoNewAction(
        hostActionIdsOf(before, hostX.agentId),
        await findHostActionIds(systemEs, hostX.agentId)
      );

      await workflows.delete(workflowId);
    }
  );

  // The route reads host metadata without a space filter, then rejects the whole request when any
  // requested host is outside the space, so one foreign host fails the step instead of dropping.
  addCase(
    'AGENTS_NOT_IN_SPACE: one host from another space rejects the request',
    async ({ apiClient, requestAuth, esClient, kbnClient, config, responseActionSteps }) => {
      const fixtures: CaseFixtures = {
        apiClient,
        requestAuth,
        esClient,
        kbnClient,
        config,
        responseActionSteps,
      };
      const {
        responseActionSteps: {
          hosts: [hostA],
          otherSpaceHost: hostX,
          systemEs,
        },
      } = fixtures;
      const before = await hostActionIds(fixtures, [hostA.agentId, hostX.agentId]);
      const { workflows, workflowId, executionId } = await start(
        apiClient,
        responseActionSteps,
        await headersFor(fixtures),
        ctx.stepYaml(
          [hostA.agentId, hostX.agentId],
          '',
          'AGENTS_NOT_IN_SPACE: one host from another space rejects the request'
        )
      );

      const execution = await workflows.waitForEnd(executionId);

      expect(execution.status).toBe(ExecutionStatus.FAILED);
      expect(stepOf(execution, STEP_NAME).error?.details?.code).toBe('AGENTS_NOT_IN_SPACE');
      for (const host of [hostA, hostX]) {
        expectNoNewAction(
          hostActionIdsOf(before, host.agentId),
          await findHostActionIds(systemEs, host.agentId)
        );
      }

      await workflows.delete(workflowId);
    }
  );

  spec.privileges.forEach((missing) => {
    addCase(
      `MISSING_PRIVILEGE without ${missing.privilege}`,
      async ({ apiClient, requestAuth, esClient, kbnClient, config, responseActionSteps }) => {
        const fixtures: CaseFixtures = {
          apiClient,
          requestAuth,
          esClient,
          kbnClient,
          config,
          responseActionSteps,
        };
        const {
          responseActionSteps: {
            hosts: [hostA],
            systemEs,
          },
        } = fixtures;
        const before = await hostActionIds(fixtures, [hostA.agentId]);
        const { workflows, workflowId, executionId } = await start(
          apiClient,
          responseActionSteps,
          await headersFor(fixtures, missing),
          ctx.stepYaml([hostA.agentId], '', `MISSING_PRIVILEGE without ${missing.privilege}`)
        );

        const execution = await workflows.waitForEnd(executionId);

        expect(execution.status).toBe(ExecutionStatus.FAILED);
        const { error } = stepOf(execution, STEP_NAME);
        expect(error?.type).toBe('PermissionError');
        expect(error?.details?.code).toBe('MISSING_PRIVILEGE');
        expect(error?.details?.privilege).toBe(missing.privilege);
        expect(error?.details?.status).toBe(403);
        expectNoNewAction(
          hostActionIdsOf(before, hostA.agentId),
          await findHostActionIds(systemEs, hostA.agentId)
        );

        await workflows.delete(workflowId);
      }
    );
  });

  addCase(
    `approver without ${commandPrivilege.privilege}: fails before any action, though the starter has it`,
    async ({ apiClient, requestAuth, esClient, kbnClient, config, responseActionSteps }) => {
      const fixtures: CaseFixtures = {
        apiClient,
        requestAuth,
        esClient,
        kbnClient,
        config,
        responseActionSteps,
      };
      const {
        responseActionSteps: {
          hosts: [hostA],
          spaceId,
          systemEs,
        },
      } = fixtures;
      const before = await hostActionIds(fixtures, [hostA.agentId]);
      const { workflows, workflowId, executionId } = await start(
        apiClient,
        responseActionSteps,
        await headersFor(fixtures),
        ctx.approvalYaml(
          [hostA.agentId],
          `approver without ${commandPrivilege.privilege}: fails before any action, though the starter has it`
        )
      );

      const waiting = await workflows.waitForStatus(executionId, ExecutionStatus.WAITING_FOR_INPUT);
      const approver = workflowsClient(
        apiClient,
        await headersFor(fixtures, commandPrivilege),
        spaceId
      );
      await approver.resume(executionId, stepOf(waiting, APPROVAL_NAME).id, {
        approved: true,
      });
      const execution = await workflows.waitForEnd(executionId);

      expect(execution.status).toBe(ExecutionStatus.FAILED);
      const { error } = stepOf(execution, STEP_NAME);
      expect(error?.details?.code).toBe('MISSING_PRIVILEGE');
      expect(error?.type).toBe('PermissionError');
      expect(error?.details?.status).toBe(403);
      expect(error?.details?.privilege).toBe(commandPrivilege.privilege);
      expectNoNewAction(
        hostActionIdsOf(before, hostA.agentId),
        await findHostActionIds(systemEs, hostA.agentId)
      );

      await workflows.delete(workflowId);
    }
  );

  addCase(
    `approver with ${commandPrivilege.privilege}: runs although the starter lacks it`,
    async ({ apiClient, requestAuth, esClient, kbnClient, config, responseActionSteps }) => {
      const fixtures: CaseFixtures = {
        apiClient,
        requestAuth,
        esClient,
        kbnClient,
        config,
        responseActionSteps,
      };
      const {
        responseActionSteps: {
          hosts: [, hostB],
          spaceId,
          systemEs,
        },
      } = fixtures;
      const before = await hostActionIds(fixtures, [hostB.agentId]);
      const { workflows, workflowId, executionId } = await start(
        apiClient,
        responseActionSteps,
        await headersFor(fixtures, commandPrivilege),
        ctx.approvalYaml(
          [hostB.agentId],
          `approver with ${commandPrivilege.privilege}: runs although the starter lacks it`
        )
      );

      const waiting = await workflows.waitForStatus(executionId, ExecutionStatus.WAITING_FOR_INPUT);
      const approver = workflowsClient(apiClient, await headersFor(fixtures), spaceId);
      await approver.resume(executionId, stepOf(waiting, APPROVAL_NAME).id, {
        approved: true,
      });

      const { action_id: actionId } = await workflows.waitForDispatch(executionId, STEP_NAME);
      const action = await respond(fixtures, actionId, {
        [hostB.agentId]: 'success',
      });
      const execution = await workflows.waitForEnd(executionId);

      expect(execution.status).toBe(ExecutionStatus.COMPLETED);
      const output = parseOutput(stepOf(execution, STEP_NAME).output);
      expect(output.status).toBe('success');
      expect(action.command).toBe(spec.command);
      expectOneNewAction(
        hostActionIdsOf(before, hostB.agentId),
        await findHostActionIds(systemEs, hostB.agentId),
        actionId
      );

      await workflows.delete(workflowId);
    }
  );

  return [
    ...cases,
    ...(spec.extraCases?.({
      start,
      respond,
      headersFor,
      hostActionIds,
      hostActionIdsOf,
      parseOutput,
      stepYaml: ctx.stepYaml,
      STEP_NAME,
    }) ?? []),
  ];
};
