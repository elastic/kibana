/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EndpointCapabilities } from '../../../../../../common/endpoint/service/response_actions/constants';
import {
  ENDPOINT_CAPABILITIES,
  GET_FILE_MAX_PATHS,
} from '../../../../../../common/endpoint/service/response_actions/constants';
import type { AppContextTestRender } from '../../../../../common/mock/endpoint';
import { createAppRootMockRenderer } from '../../../../../common/mock/endpoint';
import { responseActionsHttpMocks } from '../../../../mocks/response_actions_http_mocks';
import {
  ConsoleManagerTestComponent,
  getConsoleManagerMockRenderResultQueriesAndActions,
} from '../../../console/components/console_manager/mocks';
import type { GetEndpointConsoleCommandsOptions } from '../../lib/console_commands_definition';
import { getEndpointConsoleCommands } from '../../lib/console_commands_definition';
import React from 'react';
import { enterConsoleCommand, getConsoleSelectorsAndActionMock } from '../../../console/mocks';
import { waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import {
  EXPORT_PROVIDERS_ROUTE,
  GET_FILE_ROUTE,
} from '../../../../../../common/endpoint/constants';
import { getEndpointAuthzInitialStateMock } from '../../../../../../common/endpoint/service/authz/mocks';
import type {
  ActionDetailsApiResponse,
  EndpointPrivileges,
  ResponseActionGetFileOutputContent,
  ResponseActionGetFileParameters,
} from '../../../../../../common/endpoint/types';
import {
  INSUFFICIENT_PRIVILEGES_FOR_COMMAND,
  UPGRADE_AGENT_FOR_RESPONDER,
} from '../../../../../common/translations';
import { endpointActionResponseCodes } from '../../lib/endpoint_action_response_codes';
import { EndpointActionGenerator } from '../../../../../../common/endpoint/data_generators/endpoint_action_generator';

jest.mock('../../../../../common/components/user_privileges');

describe('When using get-file action from response actions console', () => {
  let user: UserEvent;
  let render: (
    capabilities?: EndpointCapabilities[]
  ) => Promise<ReturnType<AppContextTestRender['render']>>;
  let renderResult: ReturnType<AppContextTestRender['render']>;
  let apiMocks: ReturnType<typeof responseActionsHttpMocks>;
  let consoleManagerMockAccess: ReturnType<
    typeof getConsoleManagerMockRenderResultQueriesAndActions
  >;
  let endpointPrivileges: EndpointPrivileges;
  let getConsoleCommandsOptions: GetEndpointConsoleCommandsOptions;
  let mockedContext: AppContextTestRender;

  beforeAll(() => {
    jest.useFakeTimers();
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    // Workaround for timeout via https://github.com/testing-library/user-event/issues/833#issuecomment-1171452841
    user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    mockedContext = createAppRootMockRenderer();

    apiMocks = responseActionsHttpMocks(mockedContext.coreStart.http);
    endpointPrivileges = { ...getEndpointAuthzInitialStateMock(), loading: false };

    getConsoleCommandsOptions = {
      agentType: 'endpoint',
      endpointAgentId: 'a.b.c',
      endpointCapabilities: [...ENDPOINT_CAPABILITIES],
      endpointPrivileges,
      platform: 'linux',
    };

    render = async (capabilities: EndpointCapabilities[] = [...ENDPOINT_CAPABILITIES]) => {
      renderResult = mockedContext.render(
        <ConsoleManagerTestComponent
          registerConsoleProps={() => {
            return {
              consoleProps: {
                'data-test-subj': 'test',
                commands: getEndpointConsoleCommands({
                  ...getConsoleCommandsOptions,
                  endpointCapabilities: capabilities,
                }),
              },
            };
          }}
        />
      );

      consoleManagerMockAccess = getConsoleManagerMockRenderResultQueriesAndActions(
        user,
        renderResult
      );

      await consoleManagerMockAccess.clickOnRegisterNewConsole();
      await consoleManagerMockAccess.openRunningConsole();

      return renderResult;
    };
  });

  it('should show an error if the `get_file` capability is not present in the endpoint', async () => {
    await render([]);
    await enterConsoleCommand(renderResult, user, 'get-file --path="one/two"');

    expect(renderResult.getByTestId('test-validationError-message').textContent).toEqual(
      UPGRADE_AGENT_FOR_RESPONDER('endpoint', 'get-file')
    );
  });

  it('should show an error if the `get-file` is not authorized', async () => {
    endpointPrivileges.canWriteFileOperations = false;
    await render();
    await enterConsoleCommand(renderResult, user, 'get-file --path="one/two"');

    expect(renderResult.getByTestId('test-validationError-message').textContent).toEqual(
      INSUFFICIENT_PRIVILEGES_FOR_COMMAND
    );
  });

  it('should show an error if `get-file` is entered without `--path` argument', async () => {
    await render([]);
    await enterConsoleCommand(renderResult, user, 'get-file');

    expect(renderResult.getByTestId('test-badArgument-message').textContent).toEqual(
      'Missing required arguments: --path'
    );
  });

  it('should show error if `--path` is empty string', async () => {
    await render();
    await enterConsoleCommand(renderResult, user, 'get-file --path=""');

    expect(renderResult.getByTestId('test-badArgument-message').textContent).toEqual(
      'Argument --path must have a value'
    );
  });

  it('should call the `get_file` api with the expected payload', async () => {
    await render();
    await enterConsoleCommand(renderResult, user, 'get-file --path="one/two"');

    await waitFor(() => {
      expect(apiMocks.responseProvider.getFile).toHaveBeenCalledWith({
        body: '{"agent_type":"endpoint","endpoint_ids":["a.b.c"],"parameters":{"path":"one/two"}}',
        path: GET_FILE_ROUTE,
        version: '2023-10-31',
      });
    });
  });

  describe('and multiple `--path` arguments', () => {
    const multiPathCommand = 'get-file --path="one/two" --path="three/four"';
    const capabilitiesWithoutMultiPath = (): EndpointCapabilities[] =>
      ENDPOINT_CAPABILITIES.filter((capability) => capability !== 'get_file_multi_path');

    it('should call the `get_file` api with `paths` when `--path` is used multiple times', async () => {
      await render();
      await enterConsoleCommand(renderResult, user, multiPathCommand);

      await waitFor(() => {
        expect(apiMocks.responseProvider.getFile).toHaveBeenCalledWith({
          body: '{"agent_type":"endpoint","endpoint_ids":["a.b.c"],"parameters":{"paths":["one/two","three/four"]}}',
          path: GET_FILE_ROUTE,
          version: '2023-10-31',
        });
      });
    });

    it('should error if the endpoint does not support the `get_file_multi_path` capability', async () => {
      await render(capabilitiesWithoutMultiPath());
      await enterConsoleCommand(renderResult, user, multiPathCommand);

      expect(renderResult.getByTestId('test-badArgument-message')).toHaveTextContent(
        'Invalid argument value: --path. This version of the Endpoint does not support retrieving multiple paths'
      );
      expect(apiMocks.responseProvider.getFile).not.toHaveBeenCalled();
    });

    it('should still send `path` for a single `--path` when the endpoint does not support multiple paths', async () => {
      await render(capabilitiesWithoutMultiPath());
      await enterConsoleCommand(renderResult, user, 'get-file --path="one/two"');

      await waitFor(() => {
        expect(apiMocks.responseProvider.getFile).toHaveBeenCalledWith({
          body: '{"agent_type":"endpoint","endpoint_ids":["a.b.c"],"parameters":{"path":"one/two"}}',
          path: GET_FILE_ROUTE,
          version: '2023-10-31',
        });
      });
    });

    it('should error if any of the `--path` values is empty', async () => {
      await render();
      await enterConsoleCommand(renderResult, user, 'get-file --path="one/two" --path=""');

      expect(renderResult.getByTestId('test-badArgument-message').textContent).toEqual(
        'Argument --path must have a value'
      );
    });

    it('should error if `--path` is used more than the maximum number of times allowed', async () => {
      await render();
      await enterConsoleCommand(
        renderResult,
        user,
        `get-file ${Array.from(
          { length: GET_FILE_MAX_PATHS + 1 },
          (_, index) => `--path="path/${index}"`
        ).join(' ')}`,
        { paste: true }
      );

      expect(renderResult.getByTestId('test-badArgument-message')).toHaveTextContent(
        `Invalid argument value: --path. Argument can be used at most ${GET_FILE_MAX_PATHS} times`
      );
      expect(apiMocks.responseProvider.getFile).not.toHaveBeenCalled();
    });

    it('should only accept one `--path` for non-endpoint agent types', async () => {
      getConsoleCommandsOptions.agentType = 'sentinel_one';
      await render();
      await enterConsoleCommand(renderResult, user, multiPathCommand);

      expect(renderResult.getByTestId('test-badArgument-message').textContent).toEqual(
        'Argument can only be used once: --path'
      );
    });
  });

  describe('and the `--force` argument is used', () => {
    it('should include `force` in the request body', async () => {
      await render();
      await enterConsoleCommand(renderResult, user, 'get-file --path="one/two" --force');

      await waitFor(() => {
        expect(apiMocks.responseProvider.getFile).toHaveBeenCalledWith({
          body: '{"agent_type":"endpoint","endpoint_ids":["a.b.c"],"parameters":{"path":"one/two","force":true}}',
          path: GET_FILE_ROUTE,
          version: '2023-10-31',
        });
      });
    });

    it('should not include `force` in the request body when `--force` is not used', async () => {
      await render();
      await enterConsoleCommand(renderResult, user, 'get-file --path="one/two"');

      await waitFor(() => {
        expect(apiMocks.responseProvider.getFile).toHaveBeenCalledTimes(1);
      });

      expect(apiMocks.responseProvider.getFile).not.toHaveBeenCalledWith(
        expect.objectContaining({ body: expect.stringContaining('force') })
      );
    });

    it('should display the `--force` argument in the command help', async () => {
      await render();
      await enterConsoleCommand(renderResult, user, 'get-file --help');

      await waitFor(() => {
        expect(renderResult.getByTestId('test-helpOutput')).toHaveTextContent('--force');
      });
    });

    it('should not display the `--force` argument in the command help if the Endpoint does not support the `get_file_force` capability', async () => {
      await render(ENDPOINT_CAPABILITIES.filter((capability) => capability !== 'get_file_force'));
      await enterConsoleCommand(renderResult, user, 'get-file --help');

      await waitFor(() => {
        expect(renderResult.getByTestId('test-helpOutput')).toBeInTheDocument();
      });

      expect(renderResult.getByTestId('test-helpOutput')).not.toHaveTextContent('--force');
    });

    it('should error if `--force` is used and the Endpoint does not support the `get_file_force` capability', async () => {
      await render(ENDPOINT_CAPABILITIES.filter((capability) => capability !== 'get_file_force'));
      await enterConsoleCommand(renderResult, user, 'get-file --path="one/two" --force');

      expect(renderResult.getByTestId('test-badArgument-message')).toHaveTextContent(
        'The following get-file argument is not supported by this command: --force'
      );
      expect(apiMocks.responseProvider.getFile).not.toHaveBeenCalled();
    });

    it('should still allow `get-file` without `--force` when the capability is not supported', async () => {
      await render(ENDPOINT_CAPABILITIES.filter((capability) => capability !== 'get_file_force'));
      await enterConsoleCommand(renderResult, user, 'get-file --path="one/two"');

      await waitFor(() => {
        expect(apiMocks.responseProvider.getFile).toHaveBeenCalledTimes(1);
      });
    });

    it('should error if `--force` is used with a non-endpoint agent type', async () => {
      getConsoleCommandsOptions.agentType = 'sentinel_one';
      await render();
      await enterConsoleCommand(renderResult, user, 'get-file --path="one/two" --force');

      expect(renderResult.getByTestId('test-badArgument-message')).toHaveTextContent(
        'The following get-file argument is not supported by this command: --force'
      );
    });
  });

  describe('and the `--export` argument is used', () => {
    const capabilitiesWithoutFileExport = (): EndpointCapabilities[] =>
      ENDPOINT_CAPABILITIES.filter((capability) => capability !== 'file_export');

    beforeEach(() => {
      mockedContext.setExperimentalFlag({ responseActionsEndpointFileExport: true });
    });

    it('should send the selected storage provider as `parameters.export`', async () => {
      await render();
      await enterConsoleCommand(renderResult, user, 'get-file --path="one/two" --export', {
        inputOnly: true,
      });

      await waitFor(() => {
        expect(apiMocks.responseProvider.exportProviders).toHaveBeenCalledWith({
          path: EXPORT_PROVIDERS_ROUTE,
          query: { agentId: 'a.b.c' },
          version: '1',
        });
      });
      await waitFor(() =>
        user.click(renderResult.getAllByTestId('exportProviderSelector-get-file-0-provider')[1])
      );
      await waitFor(() => {
        expect(
          renderResult.queryByTestId('exportProviderSelector-get-file-0-popoverPanel')
        ).toBeNull();
      });
      getConsoleSelectorsAndActionMock(renderResult, user).submitCommand();

      await waitFor(() => {
        expect(apiMocks.responseProvider.getFile).toHaveBeenCalledWith({
          body: '{"agent_type":"endpoint","endpoint_ids":["a.b.c"],"parameters":{"path":"one/two","export":"azure-2"}}',
          path: GET_FILE_ROUTE,
          version: '2023-10-31',
        });
      });
    });

    it('should not include `export` in the request body when `--export` is not used', async () => {
      await render();
      await enterConsoleCommand(renderResult, user, 'get-file --path="one/two"');

      await waitFor(() => {
        expect(apiMocks.responseProvider.getFile).toHaveBeenCalledWith({
          body: '{"agent_type":"endpoint","endpoint_ids":["a.b.c"],"parameters":{"path":"one/two"}}',
          path: GET_FILE_ROUTE,
          version: '2023-10-31',
        });
      });
    });

    it('should error if no storage provider is selected', async () => {
      await render();
      await enterConsoleCommand(renderResult, user, 'get-file --path="one/two" --export');

      expect(renderResult.getByTestId('test-badArgument-message').textContent).toEqual(
        'Argument --export must have a value'
      );
      expect(apiMocks.responseProvider.getFile).not.toHaveBeenCalled();
    });

    it('should display the `--export` argument in the command help', async () => {
      await render();
      await enterConsoleCommand(renderResult, user, 'get-file --help');

      await waitFor(() => {
        expect(renderResult.getByTestId('test-helpOutput')).toHaveTextContent('--export');
      });
      expect(renderResult.getByTestId('test-helpOutput')).toHaveTextContent(
        "Export the file to a storage provider from the host's Elastic Defend policy instead of downloading it through Elastic Security"
      );
    });

    it.each([
      {
        title: 'the feature flag is off',
        setup: () =>
          mockedContext.setExperimentalFlag({ responseActionsEndpointFileExport: false }),
        capabilities: undefined,
      },
      {
        title: 'the Endpoint does not support the `file_export` capability',
        setup: () => {},
        capabilities: capabilitiesWithoutFileExport(),
      },
      {
        title: 'the agent type is not endpoint',
        setup: () => {
          getConsoleCommandsOptions.agentType = 'sentinel_one';
        },
        capabilities: undefined,
      },
    ])('should not display or accept `--export` when $title', async ({ setup, capabilities }) => {
      setup();
      await render(capabilities);
      await enterConsoleCommand(renderResult, user, 'get-file --help');

      await waitFor(() => {
        expect(renderResult.getByTestId('test-helpOutput')).toBeInTheDocument();
      });
      expect(renderResult.getByTestId('test-helpOutput')).not.toHaveTextContent('--export');

      await enterConsoleCommand(renderResult, user, 'get-file --path="one/two" --export');

      expect(renderResult.getByTestId('test-badArgument-message')).toHaveTextContent(
        'The following get-file argument is not supported by this command: --export'
      );
      expect(apiMocks.responseProvider.getFile).not.toHaveBeenCalled();
      expect(apiMocks.responseProvider.exportProviders).not.toHaveBeenCalled();
    });
  });

  it('should only accept one `--comment`', async () => {
    await render();
    await enterConsoleCommand(
      renderResult,
      user,
      'get-file --path="one/two" --comment "one" --comment "two"'
    );

    expect(renderResult.getByTestId('test-badArgument-message').textContent).toEqual(
      'Argument can only be used once: --comment'
    );
  });

  it('should display pending status while action is not yet complete', async () => {
    apiMocks.responseProvider.actionDetails.mockReturnValue({
      data: new EndpointActionGenerator('seed').generateActionDetails({
        command: 'get-file',
        agents: ['a.b.c'],
        isCompleted: false,
        wasSuccessful: false,
        agentState: {
          'a.b.c': { isCompleted: false, wasSuccessful: false },
        },
      }),
    });

    const { getByTestId } = await render();
    await enterConsoleCommand(renderResult, user, 'get-file --path="one/two"');

    await waitFor(() => {
      expect(apiMocks.responseProvider.actionDetails).toHaveBeenCalled();
    });

    await waitFor(() => {
      expect(getByTestId('getFile-pending')).toBeTruthy();
    });

    expect(getByTestId('getFile-actionResult-hostStatus')).toHaveTextContent('get-file is pending');
  });

  it('should display download link once action completes', async () => {
    apiMocks.responseProvider.actionDetails.mockReturnValue({
      data: new EndpointActionGenerator('seed').generateActionDetails({
        command: 'get-file',
        agents: ['a.b.c'],
      }),
    });

    const { getByTestId } = await render();
    await enterConsoleCommand(renderResult, user, 'get-file --path="one/two"');

    await waitFor(() => {
      expect(apiMocks.responseProvider.actionDetails).toHaveBeenCalled();
    });

    await waitFor(() => {
      expect(getByTestId('getFile-success')).toBeTruthy();
    });

    expect(getByTestId('getFile-actionResult-hostStatus')).toHaveTextContent(
      'get-file completed successfully'
    );

    await waitFor(() => {
      expect(
        getByTestId('getFile-actionResult-getFileResults-getFileDownloadLink').textContent
      ).toEqual(
        'Click here to download(ZIP file passcode: elastic).Files are periodically deleted to clear storage space. Download and save file locally if needed.'
      );
    });
  });

  it('should display where the file was uploaded to instead of a download link once an exported action completes', async () => {
    const exportedTestId = 'getFile-actionResult-getFileResults-exportedFileResult';
    const exportedAction = new EndpointActionGenerator('seed').generateActionDetails<
      ResponseActionGetFileOutputContent,
      ResponseActionGetFileParameters
    >({
      command: 'get-file',
      agents: ['a.b.c'],
      parameters: { path: 'one/two', export: 'azure-1' },
    });
    // The console renders the action returned by the create API while it waits for the details
    apiMocks.responseProvider.getFile.mockReturnValue({ data: exportedAction });
    apiMocks.responseProvider.actionDetails.mockReturnValue({ data: exportedAction });

    const { getByTestId, queryByTestId } = await render();
    await enterConsoleCommand(renderResult, user, 'get-file --path="one/two"');

    await waitFor(() => {
      expect(getByTestId('getFile-success')).toBeTruthy();
    });

    expect(getByTestId(`${exportedTestId}-provider`)).toHaveTextContent('azure-1');
    expect(getByTestId(`${exportedTestId}-type`)).toHaveTextContent('Azure Blob Storage');
    expect(getByTestId(`${exportedTestId}-account`)).toHaveTextContent('acct');
    expect(getByTestId(`${exportedTestId}-container`)).toHaveTextContent('response-actions');
    expect(getByTestId(`${exportedTestId}-path`)).toHaveTextContent('123/upload.zip');
    expect(getByTestId(`${exportedTestId}-passcodeMessage`)).toHaveTextContent(
      '(ZIP file passcode: elastic).'
    );
    expect(queryByTestId('getFile-actionResult-getFileResults-getFileDownloadLink')).toBeNull();
    expect(apiMocks.responseProvider.fileInfo).not.toHaveBeenCalled();
  });

  it.each([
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
  ])('should show detailed error if get-file failure returned code: %s', async (outputCode) => {
    const pendingDetailResponse = apiMocks.responseProvider.actionDetails({
      path: '/api/endpoint/action/a.b.c',
    }) as ActionDetailsApiResponse<ResponseActionGetFileOutputContent>;

    pendingDetailResponse.data.command = 'get-file';
    pendingDetailResponse.data.wasSuccessful = false;
    pendingDetailResponse.data.errors = ['not found'];
    pendingDetailResponse.data.agentState = {
      'agent-a': {
        isExpired: false,
        isCompleted: true,
        wasSuccessful: false,
        wasCanceled: false,
        errors: ['not found'],
        completedAt: new Date().toISOString(),
      },
    };
    pendingDetailResponse.data.outputs = {
      'agent-a': {
        type: 'json',
        content: {
          code: outputCode,
        } as unknown as ResponseActionGetFileOutputContent,
      },
    };
    apiMocks.responseProvider.actionDetails.mockReturnValue(pendingDetailResponse);
    await render();
    await enterConsoleCommand(renderResult, user, 'get-file --path one');

    await waitFor(() => {
      expect(renderResult.getByTestId('getFile-actionFailure').textContent).toMatch(
        // RegExp below taken from: https://github.com/sindresorhus/escape-string-regexp/blob/main/index.js
        new RegExp(endpointActionResponseCodes[outputCode].replace(/[|\\{}()[\]^$+*?.]/g, '\\$&'))
      );
    });

    expect(renderResult.getByTestId('getFile-actionResult-hostStatus')).toHaveTextContent(
      'get-file failed'
    );
    expect(
      renderResult.getByTestId(
        'getFile-actionResult-getFileResults-failure-response-action-failure-info'
      )
    ).toHaveTextContent(endpointActionResponseCodes[outputCode]);
  });

  describe('And agent type is SentinelOne', () => {
    beforeEach(() => {
      getConsoleCommandsOptions.agentType = 'sentinel_one';
    });

    it('should call API with `agent_type` set to `sentinel_one`', async () => {
      await render();
      await enterConsoleCommand(renderResult, user, 'get-file --path="one/two"');

      await waitFor(() => {
        expect(apiMocks.responseProvider.getFile).toHaveBeenCalledWith({
          body: '{"agent_type":"sentinel_one","endpoint_ids":["a.b.c"],"parameters":{"path":"one/two"}}',
          path: GET_FILE_ROUTE,
          version: '2023-10-31',
        });
      });
    });

    it('should not look at `capabilities` to determine compatibility', async () => {
      await render([]);
      await enterConsoleCommand(renderResult, user, 'get-file --path="one/two"');

      await waitFor(() => {
        expect(apiMocks.responseProvider.getFile).toHaveBeenCalled();
      });
      expect(renderResult.queryByTestId('test-validationError-message')).toBeNull();
    });

    it('should display pending message', async () => {
      apiMocks.responseProvider.getFile.mockDelay.mockImplementation(
        () => new Promise((r) => setTimeout(r, 100))
      );
      await render();
      await enterConsoleCommand(renderResult, user, 'get-file --path="one/two"');

      await waitFor(() => {
        expect(renderResult.getByTestId('getFile-pending'));
      });
    });
  });
});
