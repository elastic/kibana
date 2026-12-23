/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import type { FleetActionRequest } from '@kbn/fleet-plugin/server/services/actions';
import { v4 as uuidv4 } from 'uuid';
import type { Mutable } from 'utility-types';
import { isResponseActionCancelable } from '../../../../../../common/endpoint/service/response_actions/is_response_action_cancelable';
import { getActionDetailsById } from '../../action_details_by_id';
import type { CustomScriptsRequestQueryParams } from '../../../../../../common/api/endpoint/custom_scripts/get_custom_scripts_route';
import type { MemoryDumpActionRequestBody } from '../../../../../../common/api/endpoint/actions/response_actions/memory_dump';
import type { CancelActionRequestBody } from '../../../../../../common/api/endpoint/actions/response_actions/cancel';
import { CustomHttpRequestError } from '../../../../../utils/custom_http_request_error';
import { getActionRequestExpiration } from '../../utils';
import { ResponseActionsClientError, ResponseActionsUnsupportedCapabilityError } from '../errors';
import { stringify } from '../../../../utils/stringify';
import { getExportPath } from '../../../../../../common/endpoint/service/response_actions/export_providers';
import { getExportProviders } from '../../../../../../common/endpoint/models/export_providers';
import { validateExportProviderSettings } from '../../../../../fleet_integration/handlers/validate_export_providers';
import { EndpointIntegrationFleetError } from '../../../../../fleet_integration/handlers/errors';
import { createExportCredentials } from '../../export_providers/create_export_credentials';
import {
  getExportInputConfig,
  getInvalidExportProvidersMessage,
} from '../../export_providers/get_export_providers_for_agent';
import { catchAndWrapError } from '../../../../utils';
import type { HapiReadableStream } from '../../../../../types';
import type {
  ResponseActionsApiCommandNames,
  ResponseActionAgentType,
  EndpointCapabilities,
} from '../../../../../../common/endpoint/service/response_actions/constants';
import type {
  ExecuteActionRequestBody,
  GetProcessesRequestBody,
  IsolationRouteRequestBody,
  ResponseActionGetFileRequestBody,
  UploadActionApiRequestBody,
  ResponseActionsRequestBody,
  ScanActionRequestBody,
  SuspendProcessRequestBody,
  KillProcessRequestBody,
  UnisolationRouteRequestBody,
  RunScriptActionRequestBody,
  EndpointRunScriptActionRequestParams,
} from '../../../../../../common/api/endpoint';
import {
  ResponseActionsClientImpl,
  type ResponseActionsClientValidateRequestResponse,
  type ResponseActionsClientWriteActionRequestToEndpointIndexOptions,
} from '../lib/base_response_actions_client';
import type {
  ActionDetails,
  HostMetadata,
  GetProcessesActionOutputContent,
  KillProcessActionOutputContent,
  ResponseActionExecuteOutputContent,
  ResponseActionGetFileOutputContent,
  ResponseActionGetFileParameters,
  ResponseActionParametersWithProcessData,
  ResponseActionsExecuteParameters,
  ResponseActionUploadOutputContent,
  ResponseActionUploadParameters,
  SuspendProcessActionOutputContent,
  LogsEndpointAction,
  UploadedFileInfo,
  ResponseActionScanParameters,
  ResponseActionScanOutputContent,
  ResponseActionMemoryDumpOutputContent,
  ResponseActionMemoryDumpParameters,
  ResponseActionRunScriptOutputContent,
  ResponseActionRunScriptParameters,
  ResponseActionCancelOutputContent,
  ResponseActionCancelParameters,
  EndpointScript,
  EndpointActionDataParameterTypes,
  ResponseActionScriptsApiResponse,
  ExportProvider,
  PolicyData,
} from '../../../../../../common/endpoint/types';
import type {
  CommonResponseActionMethodOptions,
  GetFileDownloadMethodResponse,
  OmitUnsupportedAttributes,
} from '../lib/types';
import { DEFAULT_EXECUTE_ACTION_TIMEOUT } from '../../../../../../common/endpoint/service/response_actions/constants';

/**
 * What `export` adds to a get-file / memory-dump action: nothing when it isn't set, `error` when the
 * export can't be dispatched, else all the other fields
 */
interface PreparedExport {
  error?: string;
  exportPath?: string;
  /** The `expiration` of the Fleet action and the action request document, which the SAS lifetime is derived from */
  expiration?: string;
  credentials?: { sas: string };
}

const getInvalidAgentsWarning = (invalidAgents: string[]) =>
  invalidAgents.length
    ? `The following agent ids are not valid: ${JSON.stringify(
        invalidAgents
      )} and will not be included in action request`
    : '';

export class EndpointActionsClient extends ResponseActionsClientImpl {
  protected readonly agentType: ResponseActionAgentType = 'endpoint';

  protected async fetchAgentPolicyInfo(
    agentIds: string[]
  ): Promise<LogsEndpointAction['agent']['policy']> {
    const cacheKey = `fetchAgentPolicyInfo:${agentIds.sort().join('#')}`;
    const cacheResponse = this.cache.get<LogsEndpointAction['agent']['policy']>(cacheKey);

    if (cacheResponse) {
      this.log.debug(
        () => `Cached agent policy info. found - returning it:\n${stringify(cacheResponse)}`
      );
      return cacheResponse;
    }

    const agentPolicyInfo = await this.fetchFleetInfoForAgents(agentIds);

    this.cache.set(cacheKey, agentPolicyInfo);
    return agentPolicyInfo;
  }

  private async checkAgentIds(ids: string[]): Promise<{
    valid: string[];
    invalid: string[];
    allValid: boolean;
    hosts: HostMetadata[];
  }> {
    const uniqueIds = [...new Set(ids)];
    const foundEndpointHosts = await this.options.endpointService
      .getEndpointMetadataService(this.options.spaceId)
      .getMetadataForEndpoints(uniqueIds);
    const validIds = foundEndpointHosts.map((endpoint: HostMetadata) => endpoint.elastic.agent.id);
    const invalidIds = ids.filter((id) => !validIds.includes(id));

    if (invalidIds.length) {
      this.log.warn(getInvalidAgentsWarning(invalidIds));
    }

    return {
      valid: validIds,
      invalid: invalidIds,
      allValid: invalidIds.length === 0,
      hosts: foundEndpointHosts,
    };
  }

  protected async validateRequest(
    actionRequest: ResponseActionsClientWriteActionRequestToEndpointIndexOptions<any, any, any>
  ): Promise<ResponseActionsClientValidateRequestResponse> {
    // Get-file/Memory Dump: `export` is gated by a feature flag. (The Endpoint capability that it
    // requires is checked up front in `validateCommandCapabilities()`.)
    if (
      (actionRequest.command === 'get-file' || actionRequest.command === 'memory-dump') &&
      actionRequest.parameters?.export !== undefined
    ) {
      if (!this.options.endpointService.experimentalFeatures.responseActionsEndpointFileExport) {
        return {
          isValid: false,
          error: new ResponseActionsClientError(
            `${actionRequest.command} \`export\` parameter is not enabled`,
            400
          ),
        };
      }

      // An exported file goes to a single blob, so it cannot be shared by several hosts in one
      // action (also checked by the route schemas, which don't cover the other callers of this client)
      if (actionRequest.endpoint_ids.length > 1) {
        return {
          isValid: false,
          error: new ResponseActionsClientError(
            `${actionRequest.command} \`export\` supports one host per request`,
            400
          ),
        };
      }
    }

    // Memory Dump: ensure that agents/Endpoint support this command
    if (actionRequest.command === 'memory-dump') {
      const memDumpType = actionRequest.parameters.type;

      // Memory Dump `raw` type is gated behind a feature flag
      if (
        memDumpType === 'raw' &&
        !this.options.endpointService.experimentalFeatures.responseActionsEndpointMemoryDumpRaw
      ) {
        return {
          isValid: false,
          error: new ResponseActionsClientError('memory-dump `raw` type is not enabled', 400),
        };
      }

      const endpointMetadata = await this.options.endpointService
        .getEndpointMetadataService(this.options.spaceId)
        .findHostMetadataForFleetAgents(actionRequest.endpoint_ids);

      const unsupportedAgents: string[] = [];

      for (const endpointMeta of endpointMetadata) {
        if (
          (memDumpType === 'kernel' &&
            !endpointMeta.Endpoint.capabilities?.includes('memdump_kernel')) ||
          (memDumpType === 'process' &&
            !endpointMeta.Endpoint.capabilities?.includes('memdump_process')) ||
          (memDumpType === 'raw' && !endpointMeta.Endpoint.capabilities?.includes('memdump_raw'))
        ) {
          unsupportedAgents.push(
            `${endpointMeta.agent.id} (agent v.${endpointMeta.agent.version})`
          );
        }
      }

      if (unsupportedAgents.length > 0) {
        return {
          isValid: false,
          error: new ResponseActionsClientError(
            `The following agent IDs do not support memory dump: ${unsupportedAgents.join(' | ')}`
          ),
        };
      }
    }

    // Kill Process: `kill_descendants` is gated by a feature flag. (The Endpoint capability that it
    // requires is checked up front in `validateCommandCapabilities()`.)
    if (
      actionRequest.command === 'kill-process' &&
      actionRequest.parameters?.kill_descendants === true &&
      !this.options.endpointService.experimentalFeatures
        .responseActionsEndpointKillProcessDescendants
    ) {
      return {
        isValid: false,
        error: new ResponseActionsClientError(
          'kill-process `kill_descendants` parameter is not enabled',
          400
        ),
      };
    }

    if (actionRequest.command === 'runscript') {
      let scriptDetails: EndpointScript;

      try {
        scriptDetails = await this.fetchScript(actionRequest.parameters.scriptId);
      } catch (error) {
        return { isValid: false, error };
      }

      if (scriptDetails.requiresInput && !(actionRequest.parameters.scriptInput ?? '').trim()) {
        return {
          isValid: false,
          error: new ResponseActionsClientError(
            `The script [${scriptDetails.name}] requires arguments to be specified.`
          ),
        };
      }
    }

    if (actionRequest.command === 'cancel') {
      try {
        const actionToCancel = await getActionDetailsById(
          this.options.endpointService,
          this.options.spaceId,
          actionRequest.parameters.id
        );

        if (actionToCancel.agentType !== 'endpoint') {
          throw new ResponseActionsClientError(
            `Action [${actionRequest.parameters.id} / ${actionToCancel.command} / ${actionToCancel.agentType}] agent type is not 'endpoint'`,
            400
          );
        }

        for (const endpointId of actionRequest.endpoint_ids) {
          if (!actionToCancel.agents.includes(endpointId)) {
            throw new ResponseActionsClientError(
              `Endpoint [${endpointId}] is not associated with action [${actionToCancel.id}]`,
              400
            );
          }

          // Check to ensure that this endpoint's response is still pending
          if (actionToCancel.agentState[endpointId].isCompleted) {
            throw new ResponseActionsClientError(
              `Action [${actionRequest.parameters.id}] is already completed for agent [${endpointId}] and cannot be canceled.`,
              400
            );
          }
        }

        if (!isResponseActionCancelable(actionToCancel.command, this.agentType)) {
          throw new ResponseActionsClientError(
            `[${actionToCancel.command}] response action cannot be canceled.`,
            400
          );
        }

        // Ensure this endpoint supports `cancel`
        const endpointDetails = await this.options.endpointService
          .getEndpointMetadataService(this.options.spaceId)
          .getMetadataForEndpoints(actionRequest.endpoint_ids);

        for (const endpointMeta of endpointDetails) {
          if (!endpointMeta.Endpoint.capabilities?.includes('cancel')) {
            throw new ResponseActionsClientError(
              `Endpoint [${endpointMeta.host.hostname || endpointMeta.host.name} / ${
                endpointMeta.agent.id
              }] running [v${endpointMeta.agent.version}] does not support cancel action.`,
              400
            );
          }
        }
      } catch (error) {
        return { isValid: false, error };
      }
    }

    return super.validateRequest(actionRequest);
  }

  /**
   * Returns an error if the request uses command parameters that require Endpoint capabilities
   * which one or more of the target hosts do not report. Every required capability is checked (ex.
   * get-file with both `force` and `export`) and the error lists each one that is not supported.
   *
   * This intentionally uses the host metadata that was already retrieved when the agent IDs were
   * checked (instead of querying for it again) and is only called once per request. Re-running it
   * from `validateRequest()` (which also runs when the action request document is written, after the
   * action was already dispatched via Fleet) could yield a different answer if the metadata
   * changes in between (ex. while an Endpoint is being upgraded) and leave a dispatched action
   * without its Endpoint action request document.
   */
  private validateCommandCapabilities(
    command: ResponseActionsApiCommandNames,
    actionReq: ResponseActionsRequestBody,
    hosts: HostMetadata[]
  ): ResponseActionsClientError | undefined {
    // `parameters` is a union of every command's parameters
    const parameters = (actionReq.parameters ?? {}) as Record<string, unknown>;
    const requirements: Array<{ capability: EndpointCapabilities; unsupportedMessage: string }> =
      [];

    if (command === 'kill-process' && parameters.kill_descendants === true) {
      requirements.push({
        capability: 'kill_process_descendants',
        unsupportedMessage: 'killing process descendents',
      });
    }

    if (command === 'get-file') {
      if (parameters.force === true) {
        // `force` (read a locked file from a volume snapshot) is supported on Windows only
        requirements.push({
          capability: 'get_file_force',
          unsupportedMessage: 'the get-file `force` parameter (Windows only)',
        });
      }

      // `paths` (retrieve multiple files in one action)
      if (parameters.paths !== undefined) {
        requirements.push({
          capability: 'get_file_multi_path',
          unsupportedMessage: 'the get-file `paths` parameter',
        });
      }
    }

    if ((command === 'get-file' || command === 'memory-dump') && parameters.export !== undefined) {
      requirements.push({
        capability: 'file_export',
        unsupportedMessage: 'exporting files to external storage',
      });
    }

    const errorMessages = requirements.flatMap(({ capability, unsupportedMessage }) => {
      const unsupportedAgents = hosts
        .filter((endpointMeta) => !endpointMeta.Endpoint.capabilities?.includes(capability))
        .map(
          (endpointMeta) =>
            `${endpointMeta.agent.id} / ${endpointMeta.host.hostname} (Agent v.${endpointMeta.agent.version})`
        );

      return unsupportedAgents.length > 0
        ? [
            `The following agent IDs do not support ${unsupportedMessage}: ${unsupportedAgents.join(
              ', '
            )}`,
          ]
        : [];
    });

    if (errorMessages.length > 0) {
      return new ResponseActionsUnsupportedCapabilityError(errorMessages.join('. '));
    }
  }

  /**
   * Checks the export providers of the host's Elastic Defend policy (with the Fleet callback
   * validators) and the `export` provider of a get-file / memory-dump request against them, and
   * returns the blob path, the Fleet action expiration and the SAS for that blob.
   * Failures the user can fix are returned as `{ error }` (reported like the capability errors);
   * anything else is thrown as is.
   *
   * Runs once per request, from `handleResponseAction()`: `validateRequest()` also runs when the
   * action request document is written, after the action was dispatched.
   */
  private async prepareExport({
    command,
    actionReq,
    actionId,
    agentId,
  }: {
    command: ResponseActionsApiCommandNames;
    actionReq: Pick<ResponseActionsRequestBody, 'parameters'>;
    actionId: string;
    agentId: string;
  }): Promise<PreparedExport> {
    const { parameters } = actionReq;
    const exportProviderId = parameters && 'export' in parameters ? parameters.export : undefined;

    if (
      (command !== 'get-file' && command !== 'memory-dump') ||
      typeof exportProviderId !== 'string'
    ) {
      return {};
    }

    const exportPath = getExportPath(actionId);

    // The same (cached) agent policy info `validateRequest()` loaded and the request document records
    const [agentPolicyInfo] = await this.fetchAgentPolicyInfo([agentId]);

    if (!agentPolicyInfo) {
      return { error: `Agent [${agentId}] is not assigned to an agent policy` };
    }

    const { spaceId } = this.options;
    const fleetServices = this.options.endpointService.getInternalFleetServices(spaceId);
    // `getByIDs()`, not `get()`: `get()` reports every error other than not found as a bad request.
    // Core's `bulkGet` reports a failed `_mget` item as not found too, so a failed read here looks
    // like a missing policy (no SAS is signed either way).
    const [packagePolicy] = await fleetServices.packagePolicy
      .getByIDs(
        fleetServices.savedObjects.createInternalScopedSoClient({ spaceId }),
        [agentPolicyInfo.integrationPolicyId],
        { ignoreMissing: true }
      )
      .catch(catchAndWrapError);

    if (!packagePolicy) {
      return {
        error: `No Elastic Defend integration policy found for agent policy [${agentPolicyInfo.agentPolicyId}]`,
      };
    }

    const policy = packagePolicy as PolicyData;
    let inputConfig: PolicyData['inputs'][0]['config'];

    // A policy can be written without the Elastic Defend Fleet callback checks (e.g. through the
    // API or the saved objects API), so the input shape, any `compiled_input`, the `overrides` and
    // the whole input config are checked again: never sign a SAS for a provider Endpoint could
    // read differently.
    try {
      inputConfig = getExportInputConfig(policy);
      validateExportProviderSettings(inputConfig);
    } catch (error) {
      if (!(error instanceof EndpointIntegrationFleetError)) {
        throw error;
      }

      return { error: getInvalidExportProvidersMessage(agentId, error.message) };
    }

    const provider: ExportProvider | undefined = getExportProviders(inputConfig.policy.value).find(
      (candidate) => candidate.id === exportProviderId
    );

    if (!provider) {
      return {
        error: `Export provider [${exportProviderId}] was not found in the Elastic Defend policy of agent [${agentId}]`,
      };
    }

    if (!this.options.endpointService.getExportProviderKeyClient().isEncryptionAvailable()) {
      return {
        error: `Kibana can't read the storage account key: set xpack.encryptedSavedObjects.encryptionKey`,
      };
    }

    const expiration = getActionRequestExpiration();
    const credentials = await createExportCredentials({
      endpointService: this.options.endpointService,
      packagePolicyId: policy.id,
      provider,
      exportPath,
      actionExpiration: expiration,
    });

    if (!credentials) {
      // The key route refuses managed policies, so the Storage providers tab can't help there
      const keyAdvice = policy.is_managed
        ? "The Elastic Defend policy is managed by an external orchestration solution, so its storage account keys can't be set in Kibana"
        : 'Set the key on the Storage providers tab of the Elastic Defend policy';

      return {
        error: `Export provider [${exportProviderId}] has no usable storage account key. ${keyAdvice}`,
      };
    }

    return { exportPath, expiration, credentials: { sas: credentials.sas } };
  }

  private async handleResponseAction<
    TOptions extends ResponseActionsRequestBody = ResponseActionsRequestBody,
    TResponse extends ActionDetails = ActionDetails,
    TMethodOptions extends CommonResponseActionMethodOptions = CommonResponseActionMethodOptions,
  >(
    command: ResponseActionsApiCommandNames,
    actionReq: TOptions,
    options?: TMethodOptions
  ): Promise<TResponse> {
    const validatedAgents = await this.checkAgentIds(actionReq.endpoint_ids);
    const actionId = uuidv4();
    const { error: requestValidationError } = await this.validateRequest({
      ...actionReq,
      command,
      endpoint_ids: validatedAgents.valid || [],
    });
    const validationError =
      requestValidationError ??
      this.validateCommandCapabilities(command, actionReq, validatedAgents.hosts);
    const { hosts, ruleName, ruleId, error } = this.getMethodOptions<TMethodOptions>(options);
    let actionError: string | undefined = validationError?.message || error;
    let actionRequestMeta: Record<string, unknown> | undefined;
    let preparedExport: PreparedExport = {};

    if (!actionError) {
      preparedExport = await this.prepareExport({
        command,
        actionReq,
        actionId,
        agentId: validatedAgents.valid[0],
      });
      actionError = preparedExport.error;
    }

    if (actionError && !this.options.isAutomated) {
      if (validationError instanceof ResponseActionsUnsupportedCapabilityError) {
        throw validationError;
      }

      throw new ResponseActionsClientError(actionError, 400);
    }

    const parameters = preparedExport.exportPath
      ? { ...actionReq.parameters, export_path: preparedExport.exportPath }
      : actionReq.parameters;

    // Dispatch action to Endpoint using Fleet
    if (!actionError) {
      let actionParams = parameters;

      // For runscript, we pass allow some additional data to the Endpoint which does
      // not come from the action request
      if (command === 'runscript') {
        const runscriptActionParams = actionParams as EndpointRunScriptActionRequestParams;
        const scriptDetails = await this.fetchScript(runscriptActionParams.scriptId);
        const scriptInfo = {
          file_id: scriptDetails.fileId,
          file_sha256: scriptDetails.fileHash,
          file_name: scriptDetails.fileName,
          file_size: scriptDetails.fileSize,
          path_to_executable: scriptDetails.pathToExecutable,
        };

        actionParams = {
          ...actionParams,
          ...scriptInfo,
        };

        // For reference and because the file information is not stored in the Action Request list of `parameters`,
        // we store the script info. in the action request `meta` field.
        actionRequestMeta = {
          ...(actionRequestMeta ?? {}),
          ...scriptInfo,
        };

        // Prepend the script name to the `comment` field for reference
        const scriptNameComment = `(Script name: ${scriptDetails.name} / File name: ${scriptDetails.fileName})`;

        if (!(actionReq.comment ?? '').startsWith(scriptNameComment)) {
          (actionReq as Mutable<TOptions>).comment = `${scriptNameComment}${
            actionReq.comment ? ` ${actionReq.comment}` : ''
          }`;
        }
      }

      try {
        await this.dispatchActionViaFleet({
          actionId,
          agents: validatedAgents.valid,
          data: {
            command,
            comment: actionReq.comment,
            parameters: actionParams as EndpointActionDataParameterTypes,
          },
          expiration: preparedExport.expiration,
          credentials: preparedExport.credentials,
        });
      } catch (e) {
        // If not in Automated mode, then just throw, else save the error and write
        // it to the Endpoint Action request doc
        if (!this.options.isAutomated) {
          throw e;
        }

        actionError = e.message;
      }
    }

    // Append warning message to comment if there are invalid agents
    const commentMessage = actionReq.comment ? actionReq.comment : '';
    const warningMessage = `(WARNING: ${getInvalidAgentsWarning(validatedAgents.invalid)})`;
    const comment = validatedAgents.invalid.length
      ? commentMessage
        ? `${commentMessage}. ${warningMessage}`
        : warningMessage
      : actionReq.comment;

    // Write action to endpoint index
    await this.writeActionRequestToEndpointIndex({
      ...actionReq,
      endpoint_ids: validatedAgents.valid,
      error: actionError,
      ruleId,
      ruleName,
      hosts,
      actionId,
      command,
      comment,
      meta: actionRequestMeta,
      parameters,
      // Exports only: the Fleet action's, which the SAS lifetime is derived from
      expiration: preparedExport.expiration,
    } as ResponseActionsClientWriteActionRequestToEndpointIndexOptions);

    // Update cases
    await this.updateCases({
      command,
      actionId,
      comment,
      caseIds: actionReq.case_ids,
      alertIds: actionReq.alert_ids,
      hosts: validatedAgents.valid.map((hostId) => {
        return {
          hostId,
          hostname:
            validatedAgents.hosts.find((host) => host.agent.id === hostId)?.host.hostname ??
            hosts?.[hostId].name ??
            '',
        };
      }),
    });

    // We bypass space validation when retrieving the action details to ensure that if a failed
    // action was created, and it did not contain the agent policy information (and space is enabled)
    // we don't trigger an error.
    return this.fetchActionDetails<TResponse>(actionId, true);
  }

  private async dispatchActionViaFleet({
    actionId = uuidv4(),
    agents,
    data,
    expiration = getActionRequestExpiration(),
    credentials,
  }: Pick<FleetActionRequest, 'agents'> & {
    actionId?: string;
    data: LogsEndpointAction['EndpointActions']['data'];
    expiration?: string;
    /** Fleet action only (signed), never the action request document */
    credentials?: PreparedExport['credentials'];
  }): Promise<FleetActionRequest> {
    const [messageSigningService, fleetActionsService] = await Promise.all([
      this.options.endpointService.getMessageSigningService(),
      this.options.endpointService.getFleetActionsClient(),
    ]);
    const fleetActionDoc: FleetActionRequest = {
      '@timestamp': new Date().toISOString(),
      input_type: 'endpoint',
      type: 'INPUT_ACTION',
      timeout: 300, // 5 minutes
      expiration,
      user_id: this.options.username,
      action_id: actionId || uuidv4(),
      agents,
      // Casting needed because Fleet type definition, which accepts any object, but was not defined using `any`
      data: (credentials
        ? { ...data, credentials }
        : data) as unknown as FleetActionRequest['data'],
    };
    const signedAction = await messageSigningService.sign(fleetActionDoc);

    fleetActionDoc.signed = {
      data: signedAction.data.toString('base64'),
      signature: signedAction.signature,
    };

    // `signed.data` is the base64 of the whole document, SAS included
    if (credentials) {
      this.log.debug(
        `Signed Fleet endpoint action request:\n${stringify({
          ...fleetActionDoc,
          data: { ...fleetActionDoc.data, credentials: '[redacted]' },
          signed: fleetActionDoc.signed && { ...fleetActionDoc.signed, data: '[redacted]' },
        })}`
      );
    } else {
      this.log.debug(`Signed Fleet endpoint action request:\n${stringify(fleetActionDoc)}`);
    }

    return fleetActionsService.create(fleetActionDoc).catch((err) => {
      const error = new ResponseActionsClientError(
        `Attempt to create Fleet [${
          data.command
        }] response action request for agents [${agents.join(', ')}] failed with: ${err.message}`,
        500,
        // The Elasticsearch error keeps the serialized request, SAS included, and gets logged
        credentials ? undefined : err
      );
      this.log.error(error);
      throw error;
    });
  }

  protected async fetchScript(scriptId: string): Promise<EndpointScript> {
    const cacheKey = `script:${scriptId}`;
    const cacheResponse = this.cache.get<EndpointScript>(cacheKey);

    if (cacheResponse) {
      this.log.debug(
        () => `Cached script details found for script id [${scriptId}] - returning it`
      );

      return cacheResponse;
    }

    const scriptsLibraryClient = this.options.endpointService.getScriptsLibraryClient(
      this.options.spaceId,
      this.options.username
    );
    const scriptDetails = await scriptsLibraryClient.get(scriptId);

    this.cache.set(cacheKey, scriptDetails);

    return scriptDetails;
  }

  async isolate(
    actionRequest: IsolationRouteRequestBody,
    options: CommonResponseActionMethodOptions = {}
  ): Promise<ActionDetails> {
    return this.handleResponseAction<IsolationRouteRequestBody, ActionDetails>(
      'isolate',
      actionRequest,
      options
    );
  }

  async release(
    actionRequest: UnisolationRouteRequestBody,
    options: CommonResponseActionMethodOptions = {}
  ): Promise<ActionDetails> {
    return this.handleResponseAction<UnisolationRouteRequestBody, ActionDetails>(
      'unisolate',
      actionRequest,
      options
    );
  }

  async killProcess(
    actionRequest: KillProcessRequestBody,
    options: CommonResponseActionMethodOptions = {}
  ): Promise<
    ActionDetails<KillProcessActionOutputContent, ResponseActionParametersWithProcessData>
  > {
    return this.handleResponseAction<
      KillProcessRequestBody,
      ActionDetails<KillProcessActionOutputContent, ResponseActionParametersWithProcessData>
    >('kill-process', actionRequest, options);
  }

  async suspendProcess(
    actionRequest: SuspendProcessRequestBody,
    options: CommonResponseActionMethodOptions = {}
  ): Promise<
    ActionDetails<SuspendProcessActionOutputContent, ResponseActionParametersWithProcessData>
  > {
    return this.handleResponseAction<
      SuspendProcessRequestBody,
      ActionDetails<SuspendProcessActionOutputContent, ResponseActionParametersWithProcessData>
    >('suspend-process', actionRequest, options);
  }

  async runningProcesses(
    actionRequest: GetProcessesRequestBody,
    options: CommonResponseActionMethodOptions = {}
  ): Promise<ActionDetails<GetProcessesActionOutputContent>> {
    return this.handleResponseAction<
      GetProcessesRequestBody,
      ActionDetails<GetProcessesActionOutputContent>
    >('running-processes', actionRequest, options);
  }

  async getFile(
    actionRequest: ResponseActionGetFileRequestBody,
    options: CommonResponseActionMethodOptions = {}
  ): Promise<ActionDetails<ResponseActionGetFileOutputContent, ResponseActionGetFileParameters>> {
    let actionRequestToSend = actionRequest;

    // `force` is only sent to the Endpoint when it is `true`. Omitting `force: false` avoids sending
    // a parameter that older Endpoints (without the `get_file_force` capability) don't know about.
    if ('force' in actionRequest.parameters && actionRequest.parameters.force !== true) {
      const { force: _force, ...parametersWithoutForce } = actionRequest.parameters;

      actionRequestToSend = { ...actionRequest, parameters: parametersWithoutForce };
    }

    return this.handleResponseAction<
      ResponseActionGetFileRequestBody,
      ActionDetails<ResponseActionGetFileOutputContent, ResponseActionGetFileParameters>
    >('get-file', actionRequestToSend, options);
  }

  async execute(
    actionRequest: ExecuteActionRequestBody,
    options: CommonResponseActionMethodOptions = {}
  ): Promise<ActionDetails<ResponseActionExecuteOutputContent, ResponseActionsExecuteParameters>> {
    let actionRequestWithDefaults = actionRequest;

    // Default for `timeout` applied here if not defined on request
    if (!actionRequestWithDefaults.parameters.timeout) {
      actionRequestWithDefaults = {
        ...actionRequest,
        parameters: {
          ...actionRequest.parameters,
          timeout: DEFAULT_EXECUTE_ACTION_TIMEOUT,
        },
      };
    }

    return this.handleResponseAction<
      ExecuteActionRequestBody,
      ActionDetails<ResponseActionExecuteOutputContent, ResponseActionsExecuteParameters>
    >('execute', actionRequestWithDefaults, options);
  }

  async scan(
    actionRequest: ScanActionRequestBody,
    options: CommonResponseActionMethodOptions = {}
  ): Promise<ActionDetails<ResponseActionScanOutputContent, ResponseActionScanParameters>> {
    return this.handleResponseAction<
      ScanActionRequestBody,
      ActionDetails<ResponseActionScanOutputContent, ResponseActionScanParameters>
    >('scan', actionRequest, options);
  }

  async upload(
    actionRequest: UploadActionApiRequestBody,
    options: CommonResponseActionMethodOptions = {}
  ): Promise<ActionDetails<ResponseActionUploadOutputContent, ResponseActionUploadParameters>> {
    const fleetFiles = await this.options.endpointService.getFleetToHostFilesClient();
    const fileStream = actionRequest.file as HapiReadableStream;
    const { file: _, parameters: userParams, ...actionPayload } = actionRequest;
    const uploadParameters: ResponseActionUploadParameters = {
      ...userParams,
      file_id: '',
      file_name: '',
      file_sha256: '',
      file_size: 0,
    };

    const createdFile = await fleetFiles.create(fileStream, actionPayload.endpoint_ids);

    uploadParameters.file_id = createdFile.id;
    uploadParameters.file_name = createdFile.name;
    uploadParameters.file_sha256 = createdFile.sha256;
    uploadParameters.file_size = createdFile.size;

    const createFileActionOptions = {
      ...actionPayload,
      parameters: uploadParameters,
      command: 'upload' as ResponseActionsApiCommandNames,
    };

    try {
      const createdAction = await this.handleResponseAction<
        typeof createFileActionOptions,
        ActionDetails<ResponseActionUploadOutputContent, ResponseActionUploadParameters>
      >('upload', createFileActionOptions, options);

      // Update the file meta to include the action id, and if any errors (unlikely),
      // then just log them and still allow api to return success since the action has
      // already been created and potentially dispatched to Endpoint. Action ID is not
      // needed by the Endpoint or fleet-server's API, so no need to fail here
      try {
        await fleetFiles.update(uploadParameters.file_id, { actionId: createdAction.id });
      } catch (e) {
        this.log.warn(`Attempt to update File meta with Action ID failed: ${e.message}`, e);
      }

      return createdAction;
    } catch (err) {
      if (uploadParameters.file_id) {
        // Try to delete the created file since creating the action threw an error
        try {
          await fleetFiles.delete(uploadParameters.file_id);
        } catch (e) {
          this.log.error(
            `Attempt to clean up file id [${uploadParameters.file_id}] (after action creation was unsuccessful) failed; ${e.message}`,
            e
          );
        }
      }

      throw err;
    }
  }

  async memoryDump(
    actionRequest: OmitUnsupportedAttributes<MemoryDumpActionRequestBody>,
    options?: CommonResponseActionMethodOptions
  ): Promise<
    ActionDetails<ResponseActionMemoryDumpOutputContent, ResponseActionMemoryDumpParameters>
  > {
    if (!this.options.endpointService.experimentalFeatures.responseActionsEndpointMemoryDump) {
      throw new ResponseActionsClientError('Memory dump operation is not enabled', 400);
    }

    return this.handleResponseAction<
      MemoryDumpActionRequestBody,
      ActionDetails<ResponseActionMemoryDumpOutputContent, ResponseActionMemoryDumpParameters>
    >('memory-dump', actionRequest, options);
  }

  async cancel(
    actionRequest: OmitUnsupportedAttributes<CancelActionRequestBody>,
    options?: CommonResponseActionMethodOptions
  ): Promise<ActionDetails<ResponseActionCancelOutputContent, ResponseActionCancelParameters>> {
    if (!this.options.endpointService.experimentalFeatures.responseActionsEndpointCancel) {
      throw new ResponseActionsClientError('Elastic Defend cancel operation is not enabled', 400);
    }

    return this.handleResponseAction<
      CancelActionRequestBody,
      ActionDetails<ResponseActionCancelOutputContent, ResponseActionCancelParameters>
    >('cancel', actionRequest, options);
  }

  async runscript(
    actionRequest: OmitUnsupportedAttributes<RunScriptActionRequestBody>,
    options?: CommonResponseActionMethodOptions
  ): Promise<
    ActionDetails<ResponseActionRunScriptOutputContent, ResponseActionRunScriptParameters>
  > {
    if (
      !this.options.endpointService.experimentalFeatures.responseActionsEndpointRunScript ||
      (this.options.isAutomated &&
        !this.options.endpointService.experimentalFeatures
          .responseActionsEndpointAutomatedRunScript)
    ) {
      throw new ResponseActionsClientError(
        'Elastic Defend runscript operation is not enabled',
        400
      );
    }

    let runscriptActionRequestParams = actionRequest;

    // Apply default for `timeout` if not set on request payload
    if (
      !(runscriptActionRequestParams.parameters as EndpointRunScriptActionRequestParams).timeout
    ) {
      runscriptActionRequestParams = {
        ...runscriptActionRequestParams,
        parameters: {
          ...runscriptActionRequestParams.parameters,
          timeout: DEFAULT_EXECUTE_ACTION_TIMEOUT,
        },
      };
    }

    return this.handleResponseAction<
      RunScriptActionRequestBody,
      ActionDetails<ResponseActionRunScriptOutputContent, ResponseActionRunScriptParameters>
    >('runscript', runscriptActionRequestParams, options);
  }

  async getCustomScripts({
    osType,
  }: Omit<
    CustomScriptsRequestQueryParams,
    'agentType'
  > = {}): Promise<ResponseActionScriptsApiResponse> {
    if (
      !this.options.endpointService.experimentalFeatures.responseActionsEndpointRunScript ||
      !this.options.endpointService.experimentalFeatures.responseActionsScriptLibraryManagement
    ) {
      throw new ResponseActionsClientError(
        'Elastic Defend runscript operation is not enabled',
        400
      );
    }

    const scriptsClient = this.options.endpointService.getScriptsLibraryClient(
      this.options.spaceId,
      this.options.username
    );

    const scriptList = await scriptsClient.list({
      sortField: 'name',
      sortDirection: 'asc',
      pageSize: 10_000,
      kuery: osType ? `platform: "${osType}"` : undefined,
    });

    return {
      data: scriptList.data.map((script) => {
        return {
          id: script.id,
          name: script.name,
          description: script.description ?? '',
          meta: script,
        };
      }),
    };
  }

  async getFileDownload(actionId: string, fileId: string): Promise<GetFileDownloadMethodResponse> {
    await this.ensureValidActionId(actionId);

    const fleetFiles = await this.options.endpointService.getFleetFromHostFilesClient();
    const file = await fleetFiles.get(fileId);

    if (file.actionId !== actionId) {
      throw new CustomHttpRequestError(`Invalid file id [${fileId}] for action [${actionId}]`, 400);
    }

    return fleetFiles.download(fileId);
  }

  async getFileInfo(actionId: string, fileId: string): Promise<UploadedFileInfo> {
    await this.ensureValidActionId(actionId);

    const fleetFiles = await this.options.endpointService.getFleetFromHostFilesClient();
    const {
      name,
      id,
      mimeType,
      size,
      status,
      created,
      agents,
      actionId: fileActionId,
    } = await fleetFiles.get(fileId);

    if (fileActionId !== actionId) {
      throw new ResponseActionsClientError(
        `Invalid file ID. File [${fileId}] not associated with action ID [${actionId}]`
      );
    }

    return {
      name,
      id,
      mimeType,
      size,
      status,
      created,
      actionId,
      agentId: agents[0],
      agentType: this.agentType,
    };
  }
}
