/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/* eslint-disable @typescript-eslint/no-non-null-assertion */

import type { DeepPartial } from 'utility-types';
import { merge } from 'lodash';
import type { estypes } from '@elastic/elasticsearch';

import {
  ACTION_AGENT_FILE_DOWNLOAD_ROUTE,
  ENDPOINT_ACTION_RESPONSES_DS,
  ENDPOINT_ACTIONS_DS,
  type ResponseActionParametersWithPid,
  type KillProcessActionOutputContent,
  type ResponseActionParametersWithProcessData,
  type ActionDetails,
  type ActionResponseOutput,
  type EndpointActionDataParameterTypes,
  type EndpointActionResponseDataOutput,
  type EndpointActivityLogAction,
  type EndpointActivityLogActionResponse,
  type EndpointPendingActions,
  type GetProcessesActionOutputContent,
  type LogsEndpointAction,
  type LogsEndpointActionResponse,
  type ProcessesEntry,
  type ResponseActionExecuteOutputContent,
  type ResponseActionExportedOutput,
  type ResponseActionGetFileOutputContent,
  type ResponseActionGetFileParameters,
  type ResponseActionMemoryDumpParameters,
  type ResponseActionScanOutputContent,
  type ResponseActionsExecuteParameters,
  type ResponseActionScanParameters,
  type ResponseActionUploadOutputContent,
  type ResponseActionUploadParameters,
  type WithAllKeys,
  type KilledProcessDescendant,
  endpoint_service_response_actions_constants_DEFAULT_EXECUTE_ACTION_TIMEOUT as DEFAULT_EXECUTE_ACTION_TIMEOUT,
  endpoint_service_response_actions_constants_RESPONSE_ACTION_API_COMMANDS_NAMES as RESPONSE_ACTION_API_COMMANDS_NAMES,
  ActivityLogItemTypes,
} from '@kbn/security-solution-endpoint-common';
import { BaseDataGenerator } from './base_data_generator';

import { getFileDownloadId } from '../service/response_actions/get_file_download_id';

import {
  isMemoryDumpAction,
  isProcessesAction,
  isRunScriptAction,
} from '../service/response_actions/type_guards';

const KILL_PROCESS_RESPONSE_CODES = Object.freeze([
  'ra_kill-process_success_done',
  'ra_kill-process_success_partial-descendants',
  'ra_kill-process_error_not-found',
  'ra_kill-process_success_no-action',
  'ra_kill-process_error_not-permitted',
  'ra_kill-process_error_not-supported',
  'ra_kill-process_error_invalid-input',
  'ra_kill-process_error_failure',
  'ra_kill-process_descendant_error_not-found',
  'ra_kill-process_descendant_error_failure',
  'ra_kill-process_descendant_success_done',
  'ra_kill-process_descendant_error_not-permitted',
  'ra_kill-process_descendant_error_not-supported',
  'ra_kill-process_descendant_error_invalid-input',
]);

export class EndpointActionGenerator extends BaseDataGenerator {
  /** Generate a random endpoint Action request (isolate or unisolate) */
  generate<
    TParameters extends EndpointActionDataParameterTypes = EndpointActionDataParameterTypes,
    TOutputContent extends EndpointActionResponseDataOutput = EndpointActionResponseDataOutput,
    TMeta extends {} = {},
  >(
    overrides: DeepPartial<LogsEndpointAction<TParameters, TOutputContent, TMeta>> = {}
  ): LogsEndpointAction<TParameters, TOutputContent, TMeta> {
    const timeStamp = overrides['@timestamp'] ? new Date(overrides['@timestamp']) : new Date();
    const agent = (overrides.agent?.id ?? [
      this.seededUUIDv4(),
    ]) as LogsEndpointAction['agent']['id'];
    const agentId = Array.isArray(agent) ? (agent[0] as string) : agent;
    const doc: LogsEndpointAction<TParameters, TOutputContent, TMeta> = {
      '@timestamp': timeStamp.toISOString(),
      agent: {
        id: agent,
        policy: [
          {
            agentId,
            elasticAgentId: agentId,
            integrationPolicyId: 'integration-policy-1',
            agentPolicyId: 'agent-policy-1',
          },
        ],
      },
      originSpaceId: 'default',
      tags: [],
      EndpointActions: {
        action_id: this.seededUUIDv4(),
        expiration: this.randomFutureDate(timeStamp),
        type: 'INPUT_ACTION',
        input_type: 'endpoint',
        data: {
          command: this.randomResponseActionCommand(),
          comment: this.randomString(15),
          parameters: undefined,
        },
      },
      error: undefined,
      user: {
        id: this.randomUser(),
      },
      rule: undefined,
    };

    return merge(doc, overrides);
  }

  generateActionEsHit<
    TParameters extends EndpointActionDataParameterTypes = EndpointActionDataParameterTypes,
    TOutputContent extends EndpointActionResponseDataOutput = EndpointActionResponseDataOutput,
    TMeta extends {} = {},
  >(
    overrides: DeepPartial<LogsEndpointAction<TParameters, TOutputContent, TMeta>> = {}
  ): estypes.SearchHit<LogsEndpointAction<TParameters, TOutputContent, TMeta>> {
    return Object.assign(this.toEsSearchHit(this.generate(overrides)), {
      _index: `.ds-${ENDPOINT_ACTIONS_DS}-some_namespace`,
    });
  }

  /** Generates an endpoint action response */
  generateResponse<
    TOutputContent extends EndpointActionResponseDataOutput = EndpointActionResponseDataOutput,
  >(
    overrides: DeepPartial<LogsEndpointActionResponse<TOutputContent>> = {}
  ): LogsEndpointActionResponse<TOutputContent> {
    const timeStamp = overrides['@timestamp'] ? new Date(overrides['@timestamp']) : new Date();

    const startedAtTimes: number[] = [];
    [2, 3, 5, 8, 13, 21].forEach((n) => {
      startedAtTimes.push(
        timeStamp.setMinutes(-this.randomN(n)),
        timeStamp.setSeconds(-this.randomN(n))
      );
    });

    const command = overrides?.EndpointActions?.data?.command ?? this.randomResponseActionCommand();
    let output: ActionResponseOutput<
      | ResponseActionGetFileOutputContent
      | ResponseActionExecuteOutputContent
      | ResponseActionScanOutputContent
    > = overrides?.EndpointActions?.data?.output as unknown as ActionResponseOutput<
      | ResponseActionGetFileOutputContent
      | ResponseActionExecuteOutputContent
      | ResponseActionScanOutputContent
    >;

    if (command === 'get-file') {
      if (!output) {
        output = {
          type: 'json',
          content: {
            code: 'ra_get-file_success_done',
            zip_size: 123,
            contents: [
              {
                type: 'file',
                path: '/some/path/bad_file.txt',
                size: 1234,
                file_name: 'bad_file.txt',
                sha256: '9558c5cb39622e9b3653203e772b129d6c634e7dbd7af1b244352fc1d704601f',
              },
            ],
          },
        };
      }
    }

    if (command === 'scan') {
      if (!output) {
        output = {
          type: 'json',
          content: {
            code: 'ra_scan_success_done',
          },
        };
      }
    }

    if (command === 'runscript') {
      if (!output) {
        output = {
          type: 'json',
          content: {
            code: '200',
          },
        };
      }
    }

    if (command === 'execute') {
      if (!output) {
        output = this.generateExecuteActionResponseOutput();
      }
    }

    if (command === 'upload' && !output) {
      let uploadOutput = output as ActionResponseOutput<ResponseActionUploadOutputContent>;

      if (overrides.error) {
        uploadOutput = {
          type: 'json',
          content: {
            code: 'ra_upload_some-error',
            path: '',
            disk_free_space: 0,
          },
        };
      } else {
        uploadOutput = {
          type: 'json',
          content: {
            code: 'ra_upload_file-success',
            path: '/disk1/file/saved/here',
            disk_free_space: 4825566125475,
          },
        };
      }

      output = uploadOutput as typeof output;
    }

    if (command === 'cancel' && !output) {
      output = {
        type: 'json',
        content: {
          code: 'ra_cancel_success',
        },
      } as typeof output;
    }

    if (command === 'kill-process' && !output) {
      output = this.generateKillProcessOutputResponse(
        {},
        { atError: Boolean(overrides.error) }
      ) as typeof output;
    }

    if (command === 'suspend-process' && !output) {
      output = {
        type: 'json',
        content: {
          code: overrides.error
            ? 'ra_suspend-process_error_not-found'
            : 'ra_suspend-process_success_done',
          ...(!overrides.error
            ? {
                command: 'some_command.exe',
                pid: 234,
              }
            : {}),
        },
      } as typeof output;
    }

    if (command === 'memory-dump' && !output) {
      output = {
        type: 'json',
        content: {
          code: 'ra_memory-dump_success_done',
          file_size: 2322000,
          path: `/tmp/elastic_defend/memory_dump/dump.${new Date().toISOString()}.zip`,
          disk_free_space: 123045678009,
        },
      } as typeof output;
    }

    return merge(
      {
        '@timestamp': timeStamp.toISOString(),
        agent: {
          id: this.seededUUIDv4(),
        },
        EndpointActions: {
          action_id: this.seededUUIDv4(),
          completed_at: timeStamp.toISOString(),
          // randomly before a few hours/minutes/seconds later
          started_at: new Date(startedAtTimes[this.randomN(startedAtTimes.length)]).toISOString(),
          data: {
            command,
            comment: '',
            output,
          },
        },
        error: undefined,
      },
      overrides
    ) as LogsEndpointActionResponse<TOutputContent>;
  }

  generateResponseEsHit(
    overrides: DeepPartial<LogsEndpointActionResponse> = {}
  ): estypes.SearchHit<LogsEndpointActionResponse> {
    return Object.assign(this.toEsSearchHit(this.generateResponse(overrides)), {
      _index: `.ds-${ENDPOINT_ACTION_RESPONSES_DS}-some_namespace-something`,
    });
  }

  generateActionDetails<
    TOutputContent extends EndpointActionResponseDataOutput = EndpointActionResponseDataOutput,
    TParameters extends EndpointActionDataParameterTypes = EndpointActionDataParameterTypes,
  >({
    agents: overrideAgents,
    command: overrideCommand,
    ...overrides
  }: DeepPartial<ActionDetails<TOutputContent, TParameters>> = {}): ActionDetails<
    TOutputContent,
    TParameters
  > {
    const agents = overrideAgents ? [...(overrideAgents as string[])] : ['agent-a'];
    const command = overrideCommand ?? 'isolate';

    const details: WithAllKeys<ActionDetails> = {
      action: '123',
      agents,
      agentType: 'endpoint',
      command,
      completedAt: '2022-04-30T16:08:47.449Z',
      hosts: agents.reduce(
        (acc, agentId) => {
          acc[agentId] = { name: `Host-${agentId}` };
          return acc;
        },
        {} as ActionDetails['hosts']
      ),
      id: '123',
      isCompleted: true,
      isExpired: false,
      wasSuccessful: true,
      wasCanceled: false,
      errors: undefined,
      startedAt: '2022-04-27T16:08:47.449Z',
      status: 'successful',
      comment: 'thisisacomment',
      createdBy: 'auserid',
      parameters: undefined,
      outputs: undefined,
      agentState: agents.reduce(
        (acc, agentId) => {
          acc[agentId] = {
            errors: undefined,
            isCompleted: true,
            completedAt: '2022-04-30T16:08:47.449Z',
            wasSuccessful: true,
            wasCanceled: false,
          };
          return acc;
        },
        {} as ActionDetails['agentState']
      ),
      alertIds: undefined,
      ruleId: undefined,
      ruleName: undefined,
    };

    if (command === 'get-file') {
      if (!details.parameters) {
        (
          details as unknown as ActionDetails<
            ResponseActionGetFileOutputContent,
            ResponseActionGetFileParameters
          >
        ).parameters = {
          path: '/some/file.txt',
        };
      }

      if (!details.outputs || Object.keys(details.outputs).length === 0) {
        const exportProviderId = (overrides.parameters as ResponseActionGetFileParameters)?.export;

        (
          details as unknown as ActionDetails<
            ResponseActionGetFileOutputContent,
            ResponseActionGetFileParameters
          >
        ).outputs = details.agents.reduce<
          ActionDetails<
            ResponseActionGetFileOutputContent,
            ResponseActionGetFileParameters
          >['outputs']
        >((acc = {}, agentId) => {
          acc[agentId] = {
            type: 'json',
            content: {
              code: 'ra_get-file_success',
              zip_size: 123,
              ...(typeof exportProviderId === 'string'
                ? {
                    exported: this.generateExportedOutput({
                      export: exportProviderId,
                      path: `${overrides.id ?? details.id}/upload.zip`,
                    }),
                  }
                : {
                    downloadUri: ACTION_AGENT_FILE_DOWNLOAD_ROUTE.replace(
                      `{action_id}`,
                      details.id
                    ).replace(`{file_id}`, agentId),
                  }),
              contents: [
                {
                  path: '/some/file/txt',
                  sha256: '1254',
                  size: 1234,
                  file_name: 'some-file.txt',
                  type: 'file',
                },
              ],
            },
          };
          return acc;
        }, {});
      }
    }

    if (command === 'scan') {
      if (!details.parameters) {
        (
          details as unknown as ActionDetails<
            ResponseActionScanOutputContent,
            ResponseActionScanParameters
          >
        ).parameters = {
          path: '/some/folder/to/scan',
        };
      }

      if (!details.outputs || Object.keys(details.outputs).length === 0) {
        (
          details as unknown as ActionDetails<
            ResponseActionScanOutputContent,
            ResponseActionScanParameters
          >
        ).outputs = details.agents.reduce<
          ActionDetails<ResponseActionScanOutputContent, ResponseActionScanParameters>['outputs']
        >((acc = {}, agentId) => {
          acc[agentId] = {
            type: 'json',
            content: {
              code: 'ra_scan_success',
            },
          };

          return acc;
        }, {});
      }
    }

    if (command === 'execute') {
      if (!details.parameters) {
        (
          details as unknown as ActionDetails<
            ResponseActionExecuteOutputContent,
            ResponseActionsExecuteParameters
          >
        ).parameters = {
          command: (overrides.parameters as ResponseActionsExecuteParameters)?.command ?? 'ls -al',
          timeout:
            (overrides.parameters as ResponseActionsExecuteParameters)?.timeout ??
            DEFAULT_EXECUTE_ACTION_TIMEOUT, // 4hrs
        };
      }

      if (!details.outputs || Object.keys(details.outputs).length === 0) {
        (
          details as unknown as ActionDetails<
            ResponseActionExecuteOutputContent,
            ResponseActionsExecuteParameters
          >
        ).outputs = details.agents.reduce<
          ActionDetails<
            ResponseActionExecuteOutputContent,
            ResponseActionsExecuteParameters
          >['outputs']
        >((acc = {}, agentId) => {
          acc[agentId] = this.generateExecuteActionResponseOutput({
            content: {
              output_file_id: getFileDownloadId(details, details.agents[0]),
              ...(overrides.outputs?.[details.agents[0]]?.content ?? {}),
            },
          });
          return acc;
        }, {});
      }
    }

    if (command === 'upload') {
      const uploadActionDetails = details as unknown as ActionDetails<
        ResponseActionUploadOutputContent,
        ResponseActionUploadParameters
      >;

      uploadActionDetails.parameters = {
        file_id: 'file-x-y-z',
        file_name: 'foo.txt',
        file_size: 1234,
        file_sha256: 'file-hash-sha-256',
      };

      uploadActionDetails.outputs = details.agents.reduce<
        ActionDetails<ResponseActionUploadOutputContent, ResponseActionUploadParameters>['outputs']
      >((acc = {}, agentId) => {
        acc[agentId] = {
          type: 'json',
          content: {
            code: 'ra_upload_file-success',
            path: '/path/to/uploaded/file',
            disk_free_space: 1234567,
          },
        };
        return acc;
      }, {});
    }

    if (isProcessesAction(details)) {
      details.outputs = agents.reduce(
        (acc, agentId) => {
          acc[agentId] = {
            type: 'json',
            content: {
              code: 'success',
              entries: this.randomResponseActionProcesses(),
            },
          };

          return acc;
        },
        {} as Required<ActionDetails<GetProcessesActionOutputContent>>['outputs']
      );
    }

    if (isMemoryDumpAction(details)) {
      if (!details.outputs) {
        details.outputs = {};
      }

      const exportProviderId = (overrides.parameters as ResponseActionMemoryDumpParameters)?.export;

      for (const agentId of details.agents) {
        const dumpFileName = 'memory-dump.2025-11-03T16:22:05.365Z.zip';

        details.outputs[agentId] = {
          type: 'json',
          content: {
            code: 'ra_memory-dump-success',
            path: `/home/user/${agentId}/tmp/${dumpFileName}`,
            file_size: 23895729,
            disk_free_space: 1234567000,
            ...(typeof exportProviderId === 'string'
              ? {
                  file_name: dumpFileName,
                  exported: this.generateExportedOutput({
                    export: exportProviderId,
                    path: `${overrides.id ?? details.id}/upload.zip`,
                  }),
                }
              : {}),
            ...(details.parameters?.type === 'raw'
              ? {
                  total_memory_size: 53_000_000,
                  total_bytes_captured: 52_000_000,
                  success_ratio: 52_000_000 / 53_000_000,
                }
              : {}),
            ...(details.parameters?.type === 'kernel'
              ? {
                  dump_executed_from_driver: this.randomChoice([true, false]),
                  user_space_included: this.randomChoice([true, false]),
                }
              : {}),
          },
        };
      }
    }

    if (isRunScriptAction(details)) {
      if (details.isCompleted) {
        if (!details.outputs) {
          details.outputs = {};
        }

        if (details.agentType === 'endpoint') {
          if (!details.parameters) {
            details.parameters = {
              scriptId: 'script-123',
              scriptInput: 'foo',
            };
          }

          for (const agentId of details.agents) {
            details.outputs[agentId] = this.generateExecuteActionResponseOutput({
              content: {
                output_file_id: getFileDownloadId(details, agentId),
              },
            });
          }
        }
      }
    }

    return merge(details, overrides as ActionDetails) as unknown as ActionDetails<
      TOutputContent,
      TParameters
    >;
  }

  /** Generates the output Endpoint reports when a file was uploaded to an export provider instead of Fleet */
  generateExportedOutput(
    overrides: Partial<ResponseActionExportedOutput> = {}
  ): ResponseActionExportedOutput {
    return {
      export: 'azure-1',
      service: 'azure_blob',
      account: 'acct',
      container: 'response-actions',
      path: `${this.seededUUIDv4()}/upload.zip`,
      ...overrides,
    };
  }

  randomGetFileFailureCode(): string {
    return this.randomChoice([
      'ra_get-file_error_canceled',
      'ra_get-file_error_not-found',
      'ra_get-file_error_is-directory',
      'ra_get-file_error_invalid-input',
      'ra_get-file_error_not-permitted',
      'ra_get-file_error_too-big',
      'ra_get-file_error_disk-quota',
      'ra_get-file_error_processing',
      'ra_get-file_error_upload-api-unreachable',
      'ra_get-file_error_upload-timeout',
      'ra_get-file_error_queue-timeout',
      'ra_get-file_error_not-enough-free-space',
      'ra_get-file_error_file-locked',
    ]);
  }

  randomScanFailureCode(): string {
    return this.randomChoice([
      'ra_scan_error_canceled',
      'ra_scan_error_disabled',
      'ra_scan_error_invalid-input',
      'ra_scan_error_not-found',
      'ra_scan_error_queue-quota',
      'ra_scan_error_processing',
      'ra_scan_error_processing-interrupted',
    ]);
  }

  /**
   * Returns a random kill-process code for the "main" process
   */
  randomKillProcessResponseCode(type?: 'error' | 'success'): string {
    const codeList = KILL_PROCESS_RESPONSE_CODES.filter((code) => {
      if (/_descendant_/.test(code)) {
        return false;
      }

      if (!type) {
        return true;
      }

      if (type === 'error') {
        return /_error_/.test(code);
      }

      return /_success_/.test(code);
    });

    return this.randomChoice(codeList);
  }

  /**
   * Returns a random kill-process code for a descendant process
   */
  randomKillProcessDescendantResponseCode(type: 'error' | 'success'): string {
    const codeList = KILL_PROCESS_RESPONSE_CODES.filter((code) => {
      if (!/_descendant_/.test(code)) {
        return false;
      }

      if (type === 'error') {
        return /_error_/.test(code);
      }

      return /_success_/.test(code);
    });

    return this.randomChoice(codeList);
  }

  generateActivityLogAction(
    overrides: DeepPartial<EndpointActivityLogAction>
  ): EndpointActivityLogAction {
    return merge(
      {
        type: ActivityLogItemTypes.ACTION,
        item: {
          id: this.seededUUIDv4(),
          data: this.generate(),
        },
      },
      overrides
    );
  }

  generateActivityLogActionResponse<
    TOutputContent extends EndpointActionResponseDataOutput = EndpointActionResponseDataOutput,
  >(
    overrides: DeepPartial<EndpointActivityLogActionResponse<TOutputContent>>
  ): EndpointActivityLogActionResponse<TOutputContent> {
    return merge(
      {
        type: ActivityLogItemTypes.RESPONSE,
        item: {
          id: this.seededUUIDv4(),
          data: this.generateResponse({ ...(overrides?.item?.data ?? {}) }),
        },
      },
      overrides
    );
  }

  generateAgentPendingActionsSummary(
    overrides: Partial<EndpointPendingActions> = {}
  ): EndpointPendingActions {
    return merge(
      {
        agent_id: this.seededUUIDv4(),
        pending_actions: {
          isolate: 2,
          unisolate: 0,
        },
      },
      overrides
    );
  }

  generateExecuteActionResponseOutput(
    overrides?: DeepPartial<ActionResponseOutput<ResponseActionExecuteOutputContent>>
  ): ActionResponseOutput<ResponseActionExecuteOutputContent> {
    return merge(
      {
        type: 'json',
        content: {
          code: 'ra_execute_success_done',
          stdout: this.randomChoice([
            this.randomString(1280),
            this.randomString(3580),
            `-rw-r--r--    1 elastic  staff      458 Jan 26 09:10 doc.txt\
          -rw-r--r--     1 elastic  staff  298 Feb  2 09:10 readme.md`,
          ]),
          stderr: this.randomChoice([
            this.randomString(1280),
            this.randomString(3580),
            `error line 1\
          error line 2\
          error line 3 that is quite very long and will be truncated, and should not be visible in the UI\
          errorline4thathasalotmoretextthatdoesnotendfortestingpurposesrepeatalotoftexthereandkeepaddingmoreandmoretextwithoutendtheideabeingthatwedonotuseperiodsorcommassothattheconsoleuiisunabletobreakthislinewithoutsomecssrulessowiththislineweshouldbeabletotestthatwithgenerateddata`,
          ]),
          stdout_truncated: true,
          stderr_truncated: true,
          shell_code: 0,
          shell: 'bash',
          cwd: this.randomChoice(['/some/path', '/a-very/long/path'.repeat(30)]),
          output_file_id: 'some-output-file-id',
          output_file_stdout_truncated: this.randomChoice([true, false]),
          output_file_stderr_truncated: this.randomChoice([true, false]),
        },
      },
      overrides
    ) as ActionResponseOutput<ResponseActionExecuteOutputContent>;
  }

  randomFloat(): number {
    return this.random();
  }

  randomN(max: number): number {
    return super.randomN(max);
  }

  generateKillProcessOutputResponse(
    overrides: DeepPartial<ActionResponseOutput<KillProcessActionOutputContent>> = {},
    {
      parameters = { pid: 234 },
      atError = false,
    }: DeepPartial<{
      parameters: ResponseActionParametersWithProcessData;
      atError: boolean;
    }> = {}
  ): ActionResponseOutput<KillProcessActionOutputContent> {
    return merge(
      {
        type: 'json',
        content: {
          code: atError
            ? this.randomKillProcessResponseCode('error')
            : this.randomKillProcessResponseCode('success'),
          ...(!atError
            ? {
                command: this.randomFileSystemPath(),
                pid: parameters.pid || 234,
                ...(parameters?.entity_id ? { entity_id: parameters.entity_id } : {}),
                ...(parameters?.process_name ? { process_name: parameters.process_name } : {}),
                ...((parameters as ResponseActionParametersWithPid).kill_descendants &&
                !overrides.content?.descendants
                  ? {
                      descendants: [
                        {
                          pid: 456,
                          parent_pid: 234,
                          entity_id: 'ksuqwn8364fnbks.456',
                          parent_entity_id: 'ksuqwn8364fnbks.234',
                          command: '456_command.exe',
                          code: 'ra_kill-process_descendant_success_done',
                        },
                        {
                          pid: 567,
                          parent_pid: 456,
                          entity_id: 'ksuqwn8364fnbks.567',
                          parent_entity_id: 'ksuqwn8364fnbks.456',
                          command: '567_command.exe',
                          code: 'ra_kill-process_descendant_success_done',
                        },
                        {
                          pid: 5671,
                          parent_pid: 567,
                          entity_id: 'ksuqwn8364fnbks.5671',
                          parent_entity_id: 'ksuqwn8364fnbks.567',
                          command: '5671_command.exe',
                          code: 'ra_kill-process_descendant_success_done',
                        },
                        {
                          pid: 56711,
                          parent_pid: 5671,
                          entity_id: 'ksuqwn8364fnbks.56711',
                          parent_entity_id: 'ksuqwn8364fnbks.5671',
                          command: '56711_command.exe',
                          code: 'ra_kill-process_descendant_success_done',
                        },
                        {
                          pid: 56712,
                          parent_pid: 5671,
                          entity_id: 'ksuqwn8364fnbks.56712',
                          parent_entity_id: 'ksuqwn8364fnbks.5671',
                          command: '56712_command.exe',
                          code: 'ra_kill-process_descendant_success_done',
                        },
                        {
                          pid: 654,
                          parent_pid: 234,
                          entity_id: 'ksuqwn8364fnbks.654',
                          parent_entity_id: 'ksuqwn8364fnbks.234',
                          command: '654_command.exe',
                          code: 'ra_kill-process_descendant_error_failure',
                        },
                      ],
                    }
                  : {}),
              }
            : {}),
        },
      },
      overrides
    );
  }

  /**
   * Generate a random list of processes descendants
   * @param initialParentPid
   * @param nLevels the number of child levels
   * @param maxChildProcesses - the max number of processes per level.
   */
  createProcessDescendants(
    initialParentPid: number = this.randomN(1000),
    nLevels: number = 5,
    maxChildProcesses: number = 3
  ): KilledProcessDescendant[] {
    const descendants: KilledProcessDescendant[] = [];
    const possibleErrors = [
      'process not found',
      'process cannot be killed',
      'process failed to be killed',
    ];
    let pidSuffix = 1;

    const generateProcess = (
      parentPid: number,
      parentEntityId: string = this.randomString(50)
    ): KilledProcessDescendant => {
      const wasKilled = this.randomChoice([true, false]);
      const command = this.randomFileSystemPath(this.randomN(80));

      return {
        pid: Number(this.randomN(5000).toString().concat(String(pidSuffix++))),
        parent_pid: parentPid,
        entity_id: this.randomString(50),
        parent_entity_id: parentEntityId,
        process_name: command.split('/').pop(),
        command,
        error: wasKilled ? undefined : this.randomChoice(possibleErrors),
        code: wasKilled
          ? this.randomKillProcessDescendantResponseCode('success')
          : this.randomKillProcessDescendantResponseCode('error'),
      };
    };

    const queue: { parentPID: number; parentEntity: string; levels: number }[] = [
      { parentPID: initialParentPid, parentEntity: this.randomString(50), levels: nLevels },
    ];

    while (queue.length > 0) {
      const { parentPID, parentEntity, levels } = queue.shift()!;
      const process = generateProcess(parentPID, parentEntity);
      descendants.push(process);

      const remainingLevels = levels - 1;
      if (remainingLevels > 0) {
        queue.push({
          parentPID: process.pid!,
          parentEntity: process.entity_id!,
          levels: remainingLevels,
        });

        // Now add some siblings at this process level with them having random levels
        // themselves that does not exceed the next level depth
        queue.push(
          ...this.randomArray(maxChildProcesses, () => {
            return {
              parentPID: process.pid!,
              parentEntity: process.entity_id!,
              levels: this.randomN(remainingLevels),
            };
          })
        );
      }
    }

    return descendants;
  }

  randomResponseActionProcesses(n?: number): ProcessesEntry[] {
    const numberOfEntries = n ?? this.randomChoice([20, 30, 40, 50]);
    const entries = [];
    for (let i = 0; i < numberOfEntries; i++) {
      entries.push({
        command: this.randomResponseActionProcessesCommand(),
        pid: this.randomN(1000).toString(),
        entity_id: this.randomString(50),
        user: this.randomUser(),
      });
    }

    return entries;
  }

  protected randomResponseActionProcessesCommand() {
    const commands = [
      '/opt/cmd1',
      '/opt/cmd2',
      '/opt/cmd3/opt/cmd3/opt/cmd3/opt/cmd3/opt/cmd3/opt/cmd3/opt/cmd3/opt/cmd3',
      '/opt/cmd3/opt/cmd3/opt/cmd3/opt/cmd3',
    ];

    return this.randomChoice(commands);
  }

  protected randomResponseActionCommand() {
    return this.randomChoice(RESPONSE_ACTION_API_COMMANDS_NAMES);
  }
}
