/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { actionsClientMock } from '@kbn/actions-plugin/server/mocks';

import type { CasesClientArgs } from '../types';

import { getConnectors, get, update, create } from './client';
import { createCasesClientInternalMock, createCasesClientMockArgs } from '../mocks';
import {
  MAX_CUSTOM_FIELDS_PER_CASE,
  MAX_SUPPORTED_CONNECTORS_RETURNED,
  MAX_TEMPLATES_LENGTH,
  OBSERVABLE_TYPE_AGENT_ID,
  OBSERVABLE_TYPE_IPV4,
} from '../../../common/constants';
import { ConnectorTypes } from '../../../common';
import type { TemplatesConfiguration } from '../../../common/types/domain';
import { CustomFieldTypes } from '../../../common/types/domain';
import type { ConfigurationRequest } from '../../../common/types/api';
import {
  createMockConnectorType,
  createMockConnectorFindResult,
} from '@kbn/actions-plugin/server/application/connector/mocks';
import { Operations } from '../../authorization';
import { ConfigSchema } from '../../config';
import type { CaseError } from '../../common/error';

describe('client', () => {
  const clientArgs = createCasesClientMockArgs();
  const casesClientInternal = createCasesClientInternalMock();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('getConnectors', () => {
    const logger = loggingSystemMock.createLogger();
    const actionsClient = actionsClientMock.create();

    const args = { actionsClient, logger } as unknown as CasesClientArgs;

    const actionTypes = [
      createMockConnectorType({
        id: '.jira',
        name: '1',
        supportedFeatureIds: ['alerting', 'cases'],
      }),
      createMockConnectorType({
        id: '.servicenow',
        name: '2',
        supportedFeatureIds: ['alerting', 'cases'],
      }),
      createMockConnectorType({
        id: '.unsupported',
        name: '3',
        supportedFeatureIds: ['alerting'],
      }),
      createMockConnectorType({
        id: '.swimlane',
        name: 'swimlane',
        enabledInLicense: false,
        supportedFeatureIds: ['alerting', 'cases'],
      }),
    ];

    const connectors = [
      createMockConnectorFindResult({
        id: '1',
        actionTypeId: '.jira',
        name: '1',
        config: {},
        referencedByCount: 1,
      }),
      createMockConnectorFindResult({
        id: '2',
        actionTypeId: '.servicenow',
        name: '2',
        config: {},
        referencedByCount: 1,
      }),
      createMockConnectorFindResult({
        id: '3',
        actionTypeId: '.unsupported',
        name: '3',
        referencedByCount: 1,
      }),
    ];

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('remove unsupported connectors', async () => {
      actionsClient.listTypes.mockImplementation(async () => actionTypes);
      actionsClient.getAll.mockImplementation(async () => connectors);

      expect(await getConnectors(args)).toEqual([
        {
          id: '1',
          actionTypeId: '.jira',
          name: '1',
          config: {},
          isPreconfigured: false,
          isDeprecated: false,
          isSystemAction: false,
          referencedByCount: 1,
          isConnectorTypeDeprecated: false,
        },
        {
          id: '2',
          actionTypeId: '.servicenow',
          name: '2',
          config: {},
          isPreconfigured: false,
          isSystemAction: false,
          isDeprecated: false,
          referencedByCount: 1,
          isConnectorTypeDeprecated: false,
        },
      ]);
    });

    it('returns preconfigured connectors', async () => {
      actionsClient.listTypes.mockImplementation(async () => actionTypes);
      actionsClient.getAll.mockImplementation(async () => [
        ...connectors,
        {
          id: '4',
          actionTypeId: '.servicenow',
          name: 'sn-preconfigured',
          config: {},
          isPreconfigured: true,
          isDeprecated: false,
          isSystemAction: false,
          referencedByCount: 1,
          isConnectorTypeDeprecated: false,
        },
      ]);

      expect(await getConnectors(args)).toEqual([
        {
          id: '1',
          actionTypeId: '.jira',
          name: '1',
          config: {},
          isPreconfigured: false,
          isDeprecated: false,
          isSystemAction: false,
          referencedByCount: 1,
          isConnectorTypeDeprecated: false,
        },
        {
          id: '2',
          actionTypeId: '.servicenow',
          name: '2',
          config: {},
          isPreconfigured: false,
          isDeprecated: false,
          isSystemAction: false,
          referencedByCount: 1,
          isConnectorTypeDeprecated: false,
        },
        {
          id: '4',
          actionTypeId: '.servicenow',
          name: 'sn-preconfigured',
          config: {},
          isPreconfigured: true,
          isSystemAction: false,
          isDeprecated: false,
          referencedByCount: 1,
          isConnectorTypeDeprecated: false,
        },
      ]);
    });

    it('filter out connectors that are unsupported by the current license', async () => {
      actionsClient.listTypes.mockImplementation(async () => actionTypes);
      actionsClient.getAll.mockImplementation(async () => [
        ...connectors,
        {
          id: '4',
          actionTypeId: '.swimlane',
          name: 'swimlane',
          config: {},
          isPreconfigured: false,
          isDeprecated: false,
          isSystemAction: false,
          referencedByCount: 1,
          isConnectorTypeDeprecated: false,
        },
      ]);

      expect(await getConnectors(args)).toEqual([
        {
          id: '1',
          actionTypeId: '.jira',
          name: '1',
          config: {},
          isPreconfigured: false,
          isDeprecated: false,
          isSystemAction: false,
          referencedByCount: 1,
          isConnectorTypeDeprecated: false,
        },
        {
          id: '2',
          actionTypeId: '.servicenow',
          name: '2',
          config: {},
          isPreconfigured: false,
          isDeprecated: false,
          isSystemAction: false,
          referencedByCount: 1,
          isConnectorTypeDeprecated: false,
        },
      ]);
    });

    it('limits connectors returned to 1000', async () => {
      actionsClient.listTypes.mockImplementation(async () => actionTypes.slice(0, 1));
      actionsClient.getAll.mockImplementation(async () =>
        Array(MAX_SUPPORTED_CONNECTORS_RETURNED + 1).fill(connectors[0])
      );

      expect((await getConnectors(args)).length).toEqual(MAX_SUPPORTED_CONNECTORS_RETURNED);
    });
  });

  describe('get', () => {
    it('throws with excess fields', async () => {
      await expect(
        // @ts-expect-error: excess attribute
        get({ owner: 'cases', foo: 'bar' }, clientArgs, casesClientInternal)
      ).rejects.toThrow('Excess keys are not allowed');
    });
  });

  describe('update', () => {
    it('throws with excess fields', async () => {
      await expect(
        // @ts-expect-error: excess attribute
        update('test-id', { version: 'test-version', foo: 'bar' }, clientArgs, casesClientInternal)
      ).rejects.toThrow('Excess keys are not allowed');
    });

    it(`throws when trying to update more than ${MAX_CUSTOM_FIELDS_PER_CASE} custom fields`, async () => {
      await expect(
        update(
          'test-id',
          {
            version: 'test-version',
            customFields: new Array(MAX_CUSTOM_FIELDS_PER_CASE + 1).fill({
              key: 'foobar',
              label: 'text',
              type: CustomFieldTypes.TEXT,
              required: false,
            }),
          },
          clientArgs,
          casesClientInternal
        )
      ).rejects.toThrow(
        `Failed to get patch configure in route: Error: customFields: The length of the field customFields is too long. Array must be of length <= ${MAX_CUSTOM_FIELDS_PER_CASE}.`
      );
    });

    it('throws when there are duplicated custom field keys in the request', async () => {
      await expect(
        update(
          'test-id',
          {
            version: 'test-version',
            customFields: [
              {
                key: 'duplicated_key',
                label: 'text',
                type: CustomFieldTypes.TEXT,
                required: false,
              },
              {
                key: 'duplicated_key',
                label: 'text',
                type: CustomFieldTypes.TEXT,
                required: false,
              },
            ],
          },
          clientArgs,
          casesClientInternal
        )
      ).rejects.toThrow(
        'Failed to get patch configure in route: Error: Invalid duplicated customFields keys in request: duplicated_key'
      );
    });

    it('throws when trying to updated the type of a custom field', async () => {
      clientArgs.services.caseConfigureService.get.mockResolvedValue({
        // @ts-ignore: these are all the attributes needed for the test
        attributes: {
          customFields: [
            {
              key: 'wrong_type_key',
              label: 'text',
              type: CustomFieldTypes.TOGGLE,
              required: false,
            },
          ],
        },
      });

      await expect(
        update(
          'test-id',
          {
            version: 'test-version',
            customFields: [
              {
                key: 'wrong_type_key',
                label: 'text label',
                type: CustomFieldTypes.TEXT,
                required: false,
              },
            ],
          },
          clientArgs,
          casesClientInternal
        )
      ).rejects.toThrow(
        'Failed to get patch configure in route: Error: Invalid custom field types in request for the following labels: "text label"'
      );
    });

    describe('templates', () => {
      it(`does not throw error when trying to update templates`, async () => {
        clientArgs.services.caseConfigureService.get.mockResolvedValue({
          // @ts-ignore: these are all the attributes needed for the test
          attributes: {
            customFields: [],
            connector: {
              id: 'none',
              name: 'none',
              type: ConnectorTypes.none,
              fields: null,
            },
            closure_type: 'close-by-user',
            owner: 'cases',
            templates: [],
            extractObservables: true,
          },
          version: 'test-version',
        });

        clientArgs.services.caseConfigureService.patch.mockResolvedValue({
          id: 'test-id',
          type: 'cases-configure',
          version: 'test-version',
          namespaces: ['default'],
          references: [],
          attributes: {
            templates: [
              {
                key: 'template_1',
                name: 'template 1',
                description: 'test',
                tags: ['foo', 'bar'],
                caseFields: {
                  title: 'Case title',
                  description: 'This is test desc',
                  tags: ['sample-1'],
                  assignees: [],
                  customFields: [],
                  category: null,
                },
              },
            ],
            created_at: '2019-11-25T21:54:48.952Z',
            created_by: {
              full_name: 'elastic',
              email: 'testemail@elastic.co',
              username: 'elastic',
            },
            updated_at: '2019-11-25T21:54:48.952Z',
            updated_by: {
              full_name: 'elastic',
              email: 'testemail@elastic.co',
              username: 'elastic',
            },
            observableTypes: [],
            workflowTags: [],
          },
        });

        await expect(
          update(
            'test-id',
            {
              version: 'test-version',
              templates: [
                {
                  key: 'template_1',
                  name: 'template 1',
                  description: 'test',
                  tags: ['foo', 'bar'],
                  caseFields: {
                    title: 'Case title',
                    description: 'This is test desc',
                    tags: ['sample-1'],
                    assignees: [],
                    customFields: [],
                    category: null,
                  },
                },
              ],
            },
            clientArgs,
            casesClientInternal
          )
        ).resolves.not.toThrow();
      });

      it(`does not throw error when trying to update to empty templates`, async () => {
        clientArgs.services.caseConfigureService.get.mockResolvedValue({
          // @ts-ignore: these are all the attributes needed for the test
          attributes: {
            customFields: [],
            connector: {
              id: 'none',
              name: 'none',
              type: ConnectorTypes.none,
              fields: null,
            },
            closure_type: 'close-by-user',
            owner: 'cases',
            templates: [
              {
                key: 'template_1',
                name: 'template 1',
                description: 'test',
                tags: ['foo', 'bar'],
                caseFields: {
                  title: 'Case title',
                  description: 'This is test desc',
                  tags: ['sample-1'],
                  assignees: [],
                  customFields: [],
                  category: null,
                },
              },
            ],
            observableTypes: [],
            extractObservables: true,
            workflowTags: [],
          },
          version: 'test-version',
        });

        clientArgs.services.caseConfigureService.patch.mockResolvedValue({
          id: 'test-id',
          type: 'cases-configure',
          version: 'test-version',
          namespaces: ['default'],
          references: [],
          attributes: {
            observableTypes: [],
            workflowTags: [],
            templates: [],
            created_at: '2019-11-25T21:54:48.952Z',
            created_by: {
              full_name: 'elastic',
              email: 'testemail@elastic.co',
              username: 'elastic',
            },
            updated_at: '2019-11-25T21:54:48.952Z',
            updated_by: {
              full_name: 'elastic',
              email: 'testemail@elastic.co',
              username: 'elastic',
            },
          },
        });

        await expect(
          update(
            'test-id',
            {
              version: 'test-version',
              templates: [],
            },
            clientArgs,
            casesClientInternal
          )
        ).resolves.not.toThrow();
      });

      it(`throws when trying to update more than ${MAX_TEMPLATES_LENGTH} templates`, async () => {
        await expect(
          update(
            'test-id',
            {
              version: 'test-version',
              templates: new Array(MAX_TEMPLATES_LENGTH + 1).fill({
                key: 'template_1',
                name: 'template 1',
                caseFields: null,
              }),
            },
            clientArgs,
            casesClientInternal
          )
        ).rejects.toThrow(
          `Failed to get patch configure in route: Error: templates: The length of the field templates is too long. Array must be of length <= ${MAX_TEMPLATES_LENGTH}.`
        );
      });

      it('throws when there are duplicated template keys in the request', async () => {
        await expect(
          update(
            'test-id',
            {
              version: 'test-version',
              templates: [
                {
                  key: 'template_1',
                  name: 'template 1',
                  description: 'test',
                  tags: ['foo', 'bar'],
                  caseFields: null,
                },
                {
                  key: 'template_1',
                  name: 'template 2',
                  tags: [],
                  caseFields: {
                    title: 'Case title',
                  },
                },
              ],
            },
            clientArgs,
            casesClientInternal
          )
        ).rejects.toThrow(
          'Failed to get patch configure in route: Error: Invalid duplicated templates keys in request: template_1'
        );
      });

      describe('customFields', () => {
        it('throws when template has duplicated custom field keys in the request', async () => {
          clientArgs.services.caseConfigureService.get.mockResolvedValue({
            // @ts-ignore: these are all the attributes needed for the test
            attributes: {
              customFields: [
                {
                  key: 'custom_field_key_1',
                  label: 'text label',
                  type: CustomFieldTypes.TEXT,
                  required: false,
                },
              ],
              templates: [
                {
                  key: 'template_1',
                  name: 'template 1',
                  description: 'this is test description',
                  caseFields: {
                    customFields: [
                      {
                        key: 'custom_field_key_1',
                        type: CustomFieldTypes.TEXT,
                        value: 'custom field value 1',
                      },
                    ],
                  },
                },
              ],
            },
          });

          await expect(
            update(
              'test-id',
              {
                version: 'test-version',
                customFields: [
                  {
                    key: 'custom_field_key_1',
                    label: 'text label',
                    type: CustomFieldTypes.TEXT,
                    required: false,
                  },
                ],
                templates: [
                  {
                    key: 'template_1',
                    name: 'template 1',
                    description: 'test',
                    caseFields: {
                      customFields: [
                        {
                          key: 'custom_field_key_1',
                          type: CustomFieldTypes.TEXT,
                          value: 'custom field value 1',
                        },
                        {
                          key: 'custom_field_key_1',
                          type: CustomFieldTypes.TEXT,
                          value: 'custom field value 2',
                        },
                      ],
                    },
                  },
                ],
              },
              clientArgs,
              casesClientInternal
            )
          ).rejects.toThrow(
            `Failed to get patch configure in route: Error: Invalid duplicated templates[0]'s customFields keys in request: custom_field_key_1`
          );
        });

        it('throws when template has customField with invalid type in the request', async () => {
          clientArgs.services.caseConfigureService.get.mockResolvedValue({
            // @ts-ignore: these are all the attributes needed for the test
            attributes: {
              customFields: [
                {
                  key: 'custom_field_key_1',
                  label: 'text label',
                  type: CustomFieldTypes.TEXT,
                  required: false,
                },
              ],
              templates: [
                {
                  key: 'template_1',
                  name: 'template 1',
                  description: 'this is test description',
                  caseFields: {
                    customFields: [
                      {
                        key: 'custom_field_key_1',
                        type: CustomFieldTypes.TEXT,
                        value: 'custom field value 1',
                      },
                    ],
                  },
                },
              ],
            },
          });

          await expect(
            update(
              'test-id',
              {
                version: 'test-version',
                customFields: [
                  {
                    key: 'custom_field_key_1',
                    label: 'text label',
                    type: CustomFieldTypes.TEXT,
                    required: false,
                  },
                ],
                templates: [
                  {
                    key: 'template_1',
                    name: 'template 1',
                    description: 'this is test description',
                    caseFields: {
                      customFields: [
                        {
                          key: 'custom_field_key_1',
                          type: CustomFieldTypes.TOGGLE,
                          value: true,
                        },
                      ],
                    },
                  },
                ],
              },
              clientArgs,
              casesClientInternal
            )
          ).rejects.toThrow(
            'Failed to get patch configure in route: Error: The following custom fields have the wrong type in the request: "text label"'
          );
        });

        it('adds new custom field to template when configuration custom fields have new custom field', async () => {
          clientArgs.services.caseConfigureService.get.mockResolvedValue({
            // @ts-ignore: these are all the attributes needed for the test
            attributes: {
              connector: {
                id: 'none',
                name: 'none',
                type: ConnectorTypes.none,
                fields: null,
              },
              customFields: [],
              templates: [],
              closure_type: 'close-by-user',
              owner: 'cases',
              extractObservables: true,
            },
            id: 'test-id',
            version: 'test-version',
          });

          await update(
            'test-id',
            {
              version: 'test-version',
              customFields: [
                {
                  key: 'custom_field_key_1',
                  label: 'text label',
                  type: CustomFieldTypes.TEXT,
                  required: false,
                  defaultValue: 'custom field 1 default value 1',
                },
              ],
              templates: [
                {
                  key: 'template_1',
                  name: 'template 1',
                  description: 'this is test description',
                  caseFields: null,
                },
              ],
            },
            clientArgs,
            casesClientInternal
          );

          expect(clientArgs.services.caseConfigureService.patch).toHaveBeenCalledWith({
            configurationId: 'test-id',
            originalConfiguration: {
              attributes: {
                closure_type: 'close-by-user',
                connector: {
                  fields: null,
                  id: 'none',
                  name: 'none',
                  type: '.none',
                },
                customFields: [],
                extractObservables: true,
                owner: 'cases',
                templates: [],
              },
              id: 'test-id',
              version: 'test-version',
            },
            unsecuredSavedObjectsClient: expect.anything(),
            updatedAttributes: {
              customFields: [
                {
                  key: 'custom_field_key_1',
                  label: 'text label',
                  type: CustomFieldTypes.TEXT,
                  required: false,
                  defaultValue: 'custom field 1 default value 1',
                },
              ],
              templates: [
                {
                  caseFields: {
                    customFields: [
                      {
                        key: 'custom_field_key_1',
                        type: CustomFieldTypes.TEXT,
                        value: 'custom field 1 default value 1',
                      },
                    ],
                  },
                  description: 'this is test description',
                  key: 'template_1',
                  name: 'template 1',
                },
              ],
              updated_at: expect.anything(),
              updated_by: expect.anything(),
            },
          });
        });

        it('updates default value of existing custom fields in the configuration correctly', async () => {
          clientArgs.services.caseConfigureService.get.mockResolvedValue({
            // @ts-ignore: these are all the attributes needed for the test
            attributes: {
              connector: {
                id: 'none',
                name: 'none',
                type: ConnectorTypes.none,
                fields: null,
              },
              customFields: [
                {
                  key: 'custom_field_key_1',
                  label: 'text label',
                  type: CustomFieldTypes.TEXT,
                  required: false,
                  defaultValue: 'custom field 1 default value 1',
                },
              ],
              templates: [
                {
                  key: 'template_1',
                  name: 'template 1',
                  description: 'this is test description',
                  caseFields: {
                    customFields: [
                      {
                        key: 'custom_field_key_1',
                        type: CustomFieldTypes.TEXT,
                        value: 'custom field 1 default value 1',
                      },
                    ],
                  },
                },
              ],
              closure_type: 'close-by-user',
              owner: 'cases',
              extractObservables: true,
            },
            id: 'test-id',
            version: 'test-version',
          });

          await update(
            'test-id',
            {
              version: 'test-version',
              customFields: [
                {
                  key: 'custom_field_key_1',
                  label: 'text label',
                  type: CustomFieldTypes.TEXT,
                  required: false,
                  defaultValue: 'updated default value!!',
                },
              ],
              templates: [
                {
                  key: 'template_1',
                  name: 'template 1',
                  description: 'this is test description',
                  caseFields: {
                    customFields: [
                      {
                        key: 'custom_field_key_1',
                        type: CustomFieldTypes.TEXT,
                        value: 'custom field 1 default value 1',
                      },
                    ],
                  },
                },
              ],
            },
            clientArgs,
            casesClientInternal
          );

          expect(clientArgs.services.caseConfigureService.patch).toHaveBeenCalledWith({
            configurationId: 'test-id',
            originalConfiguration: {
              attributes: {
                closure_type: 'close-by-user',
                connector: {
                  fields: null,
                  id: 'none',
                  name: 'none',
                  type: '.none',
                },
                extractObservables: true,
                owner: 'cases',
                customFields: [
                  {
                    key: 'custom_field_key_1',
                    label: 'text label',
                    type: CustomFieldTypes.TEXT,
                    required: false,
                    defaultValue: 'custom field 1 default value 1',
                  },
                ],
                templates: [
                  {
                    key: 'template_1',
                    name: 'template 1',
                    description: 'this is test description',
                    caseFields: {
                      customFields: [
                        {
                          key: 'custom_field_key_1',
                          type: CustomFieldTypes.TEXT,
                          value: 'custom field 1 default value 1',
                        },
                      ],
                    },
                  },
                ],
              },
              id: 'test-id',
              version: 'test-version',
            },
            unsecuredSavedObjectsClient: expect.anything(),
            updatedAttributes: {
              customFields: [
                {
                  key: 'custom_field_key_1',
                  label: 'text label',
                  type: CustomFieldTypes.TEXT,
                  required: false,
                  defaultValue: 'updated default value!!',
                },
              ],
              templates: [
                {
                  caseFields: {
                    customFields: [
                      {
                        key: 'custom_field_key_1',
                        type: CustomFieldTypes.TEXT,
                        value: 'custom field 1 default value 1',
                      },
                    ],
                  },
                  description: 'this is test description',
                  key: 'template_1',
                  name: 'template 1',
                },
              ],
              updated_at: expect.anything(),
              updated_by: expect.anything(),
            },
          });
        });

        it('removes custom field from template when there are no customFields in the request', async () => {
          clientArgs.services.caseConfigureService.get.mockResolvedValue({
            // @ts-ignore: these are all the attributes needed for the test
            attributes: {
              connector: {
                id: 'none',
                name: 'none',
                type: ConnectorTypes.none,
                fields: null,
              },
              customFields: [],
              templates: [],
              closure_type: 'close-by-user',
              owner: 'cases',
              extractObservables: true,
            },
            id: 'test-id',
            version: 'test-version',
          });

          await update(
            'test-id',
            {
              version: 'test-version',
              customFields: [],
              templates: [
                {
                  key: 'template_1',
                  name: 'template 1',
                  description: 'this is test description',
                  caseFields: {
                    customFields: [
                      {
                        key: 'custom_field_key_1',
                        type: CustomFieldTypes.TEXT,
                        value: 'custom field value 1',
                      },
                    ],
                  },
                },
              ],
            },
            clientArgs,
            casesClientInternal
          );

          expect(clientArgs.services.caseConfigureService.patch).toHaveBeenCalledWith({
            configurationId: 'test-id',
            originalConfiguration: {
              attributes: {
                closure_type: 'close-by-user',
                connector: {
                  fields: null,
                  id: 'none',
                  name: 'none',
                  type: '.none',
                },
                customFields: [],
                extractObservables: true,
                owner: 'cases',
                templates: [],
              },
              id: 'test-id',
              version: 'test-version',
            },
            unsecuredSavedObjectsClient: expect.anything(),
            updatedAttributes: {
              customFields: [],
              templates: [
                {
                  key: 'template_1',
                  name: 'template 1',
                  description: 'this is test description',
                  caseFields: {
                    customFields: [],
                  },
                },
              ],
              updated_at: expect.anything(),
              updated_by: expect.anything(),
            },
          });
        });

        it('removes deleted custom field from template correctly', async () => {
          clientArgs.services.caseConfigureService.get.mockResolvedValue({
            // @ts-ignore: these are all the attributes needed for the test
            attributes: {
              connector: {
                id: 'none',
                name: 'none',
                type: ConnectorTypes.none,
                fields: null,
              },
              customFields: [
                {
                  key: 'custom_field_key_1',
                  label: 'text label',
                  type: CustomFieldTypes.TEXT,
                  required: false,
                },
              ],
              templates: [
                {
                  key: 'template_1',
                  name: 'template 1',
                  description: 'this is test description',
                  caseFields: {
                    customFields: [
                      {
                        key: 'custom_field_key_1',
                        type: CustomFieldTypes.TEXT,
                        value: 'custom field value 1',
                      },
                    ],
                  },
                },
              ],
              closure_type: 'close-by-user',
              owner: 'cases',
              observableTypes: [],
              extractObservables: true,
              workflowTags: [],
            },
            id: 'test-id',
            version: 'test-version',
          });

          await update(
            'test-id',
            {
              version: 'test-version',
              customFields: [],
              templates: [
                {
                  key: 'template_1',
                  name: 'template 1',
                  description: 'this is test description',
                  caseFields: {
                    customFields: [
                      {
                        key: 'custom_field_key_1',
                        type: CustomFieldTypes.TEXT,
                        value: 'updated value',
                      },
                    ],
                  },
                },
              ],
            },
            clientArgs,
            casesClientInternal
          );

          expect(clientArgs.services.caseConfigureService.patch).toHaveBeenCalledWith({
            configurationId: 'test-id',
            originalConfiguration: {
              attributes: {
                closure_type: 'close-by-user',
                connector: {
                  fields: null,
                  id: 'none',
                  name: 'none',
                  type: '.none',
                },
                customFields: [
                  {
                    key: 'custom_field_key_1',
                    label: 'text label',
                    required: false,
                    type: 'text',
                  },
                ],
                extractObservables: true,
                owner: 'cases',
                templates: [
                  {
                    caseFields: {
                      customFields: [
                        {
                          key: 'custom_field_key_1',
                          type: 'text',
                          value: 'custom field value 1',
                        },
                      ],
                    },
                    description: 'this is test description',
                    key: 'template_1',
                    name: 'template 1',
                  },
                ],
                observableTypes: [],
                workflowTags: [],
              },
              id: 'test-id',
              version: 'test-version',
            },
            unsecuredSavedObjectsClient: expect.anything(),
            updatedAttributes: {
              customFields: [],
              templates: [
                {
                  caseFields: {
                    customFields: [],
                  },
                  description: 'this is test description',
                  key: 'template_1',
                  name: 'template 1',
                },
              ],
              updated_at: expect.anything(),
              updated_by: expect.anything(),
            },
          });
        });

        describe('when the request omits templates', () => {
          const storedTemplate = {
            key: 'template_1',
            name: 'template 1',
            description: 'this is test description',
            caseFields: {
              customFields: [
                {
                  key: 'custom_field_key_1',
                  type: CustomFieldTypes.TEXT,
                  value: 'custom field value 1',
                },
              ],
            },
          };

          beforeEach(() => {
            clientArgs.services.caseConfigureService.get.mockResolvedValue({
              attributes: {
                connector: {
                  id: 'none',
                  name: 'none',
                  type: ConnectorTypes.none,
                  fields: null,
                },
                customFields: [
                  {
                    key: 'custom_field_key_1',
                    label: 'text label',
                    type: CustomFieldTypes.TEXT,
                    required: false,
                  },
                ],
                templates: [storedTemplate],
                closure_type: 'close-by-user',
                owner: 'cases',
                extractObservables: true,
              },
              id: 'test-id',
              version: 'test-version',
            } as never);
          });

          it('does not overwrite the stored templates when customFields are omitted too', async () => {
            await update(
              'test-id',
              { version: 'test-version', workflowTags: ['tag-1'] },
              clientArgs,
              casesClientInternal
            );

            expect(clientArgs.services.caseConfigureService.patch).toHaveBeenCalledWith(
              expect.objectContaining({
                updatedAttributes: {
                  workflowTags: ['tag-1'],
                  updated_at: expect.anything(),
                  updated_by: expect.anything(),
                },
              })
            );
          });

          it('removes deleted custom fields from the stored templates', async () => {
            await update(
              'test-id',
              { version: 'test-version', customFields: [] },
              clientArgs,
              casesClientInternal
            );

            expect(clientArgs.services.caseConfigureService.patch).toHaveBeenCalledWith(
              expect.objectContaining({
                updatedAttributes: {
                  customFields: [],
                  templates: [{ ...storedTemplate, caseFields: { customFields: [] } }],
                  updated_at: expect.anything(),
                  updated_by: expect.anything(),
                },
              })
            );
          });
        });
      });

      describe('assignees', () => {
        it('throws if the user does not have the correct license while adding assignees in template ', async () => {
          clientArgs.services.licensingService.isAtLeastPlatinum.mockResolvedValue(false);
          clientArgs.services.caseConfigureService.get.mockResolvedValue({
            // @ts-ignore: these are all the attributes needed for the test
            attributes: {
              templates: [
                {
                  key: 'template_1',
                  name: 'template 1',
                  description: 'this is test description',
                  tags: ['foo', 'bar'],
                  caseFields: null,
                },
              ],
            },
          });

          await expect(
            update(
              'test-id',
              {
                version: 'test-version',
                templates: [
                  {
                    key: 'template_1',
                    name: 'template 1',
                    description: 'this is test description',
                    tags: ['foo', 'bar'],
                    caseFields: {
                      assignees: [{ uid: '1' }],
                    },
                  },
                ],
              },
              clientArgs,
              casesClientInternal
            )
          ).rejects.toThrow(
            'Failed to get patch configure in route: Error: In order to assign users to cases, you must be subscribed to an Elastic Platinum license'
          );
        });
      });

      describe('observableTypes', () => {
        it('throws when trying to set duplicate observableTypes', async () => {
          clientArgs.services.licensingService.isAtLeastPlatinum.mockResolvedValue(true);

          await expect(
            update(
              'test-id',
              {
                version: 'test-version',
                observableTypes: [
                  {
                    key: 'e638af17-ebb6-4678-a937-b734bffee36a',
                    label: OBSERVABLE_TYPE_IPV4.label,
                  },
                ],
              },
              clientArgs,
              casesClientInternal
            )
          ).rejects.toThrow(
            'Failed to get patch configure in route: Error: Invalid duplicated observable types in request: ipv4'
          );
        });

        describe('observableTypeSettings', () => {
          const storedSettings = [
            { key: OBSERVABLE_TYPE_AGENT_ID.key, paths: [{ path: 'agent.id', enabled: false }] },
            { key: 'employee-id', paths: [{ path: 'user.employee_id', enabled: true }] },
          ];

          beforeEach(() => {
            clientArgs.services.caseConfigureService.get.mockResolvedValue({
              attributes: {
                connector: { id: 'none', name: 'none', type: ConnectorTypes.none, fields: null },
                customFields: [],
                templates: [],
                closure_type: 'close-by-user',
                owner: 'securitySolution',
                extractObservables: true,
                observableTypes: [{ key: 'employee-id', label: 'Employee ID' }],
                observableTypeSettings: storedSettings,
              },
              id: 'test-id',
              version: 'test-version',
            } as never);
            clientArgs.services.caseConfigureService.patch.mockResolvedValue({
              id: 'test-id',
              type: 'cases-configure',
              version: 'test-version',
              namespaces: ['default'],
              references: [],
              attributes: {
                connector: { id: 'none', name: 'none', type: ConnectorTypes.none, fields: null },
                customFields: [],
                templates: [],
                closure_type: 'close-by-user',
                owner: 'cases',
                extractObservables: true,
                observableTypes: [{ key: 'employee-id', label: 'Employee ID' }],
                observableTypeSettings: storedSettings,
                workflowTags: [],
                created_at: '2022-01-01T00:00:00.000Z',
                created_by: { email: null, full_name: null, username: null },
                updated_at: '2022-01-01T00:00:00.000Z',
                updated_by: { email: null, full_name: null, username: null },
              },
            } as never);
          });

          it('authorizes the stored owner before it checks the settings against the stored types', async () => {
            clientArgs.authorization.ensureAuthorized.mockRejectedValueOnce(
              new Error('Unauthorized to update a configuration')
            );

            const result = update(
              'test-id',
              { version: 'test-version', observableTypeSettings: [{ key: 'unknown-type' }] },
              clientArgs,
              casesClientInternal
            );

            await expect(result).rejects.toThrow('Unauthorized to update a configuration');
            await expect(result).rejects.not.toThrow('does not exist');
            expect(clientArgs.authorization.ensureAuthorized).toHaveBeenCalledWith({
              operation: Operations.updateConfiguration,
              entities: [{ owner: 'securitySolution', id: 'test-id' }],
            });
            expect(clientArgs.services.caseConfigureService.patch).not.toHaveBeenCalled();
          });

          it('throws when a settings entry has no built-in or custom type', async () => {
            await expect(
              update(
                'test-id',
                { version: 'test-version', observableTypeSettings: [{ key: 'unknown-type' }] },
                clientArgs,
                casesClientInternal
              )
            ).rejects.toThrow(
              'Failed to get patch configure in route: Error: Invalid observable type settings in request: observable type unknown-type does not exist'
            );
          });

          it('throws when a built-in observable type has a value pattern', async () => {
            await expect(
              update(
                'test-id',
                {
                  version: 'test-version',
                  observableTypeSettings: [{ key: OBSERVABLE_TYPE_IPV4.key, valuePattern: '^a$' }],
                },
                clientArgs,
                casesClientInternal
              )
            ).rejects.toThrow(
              `Failed to get patch configure in route: Error: Invalid observable type settings in request: built-in observable type ${OBSERVABLE_TYPE_IPV4.key} cannot have a value pattern`
            );
          });

          it('validates the settings against the stored custom types when the request omits them', async () => {
            const observableTypeSettings = [
              {
                key: 'employee-id',
                valuePattern: '^E\\d{6}$',
                paths: [{ path: 'user.employee_id', enabled: true, excludedValues: ['E000000'] }],
              },
            ];

            await update(
              'test-id',
              { version: 'test-version', observableTypeSettings },
              clientArgs,
              casesClientInternal
            );

            expect(clientArgs.services.caseConfigureService.patch).toHaveBeenCalledWith(
              expect.objectContaining({
                updatedAttributes: expect.objectContaining({ observableTypeSettings }),
              })
            );
          });

          it('validates the settings against the custom types in the request', async () => {
            await expect(
              update(
                'test-id',
                {
                  version: 'test-version',
                  observableTypes: [],
                  observableTypeSettings: [{ key: 'employee-id' }],
                },
                clientArgs,
                casesClientInternal
              )
            ).rejects.toThrow(
              'Failed to get patch configure in route: Error: Invalid observable type settings in request: observable type employee-id does not exist'
            );
          });

          it('removes the settings of a custom type that the request deletes', async () => {
            await update(
              'test-id',
              { version: 'test-version', observableTypes: [] },
              clientArgs,
              casesClientInternal
            );

            expect(clientArgs.services.caseConfigureService.patch).toHaveBeenCalledWith(
              expect.objectContaining({
                updatedAttributes: expect.objectContaining({
                  observableTypes: [],
                  observableTypeSettings: [storedSettings[0]],
                }),
              })
            );
          });

          it('does not write the settings when pruning removes no entry', async () => {
            await update(
              'test-id',
              {
                version: 'test-version',
                observableTypes: [{ key: 'employee-id', label: 'Employee ID' }],
              },
              clientArgs,
              casesClientInternal
            );

            expect(
              clientArgs.services.caseConfigureService.patch.mock.calls[0][0].updatedAttributes
            ).not.toHaveProperty('observableTypeSettings');
          });

          it('does not write settings for a configuration that the service returns with empty settings', async () => {
            // The service returns `[]` for a saved object that has no settings attribute.
            clientArgs.services.caseConfigureService.get.mockResolvedValue({
              attributes: {
                connector: { id: 'none', name: 'none', type: ConnectorTypes.none, fields: null },
                customFields: [],
                templates: [],
                closure_type: 'close-by-user',
                owner: 'cases',
                extractObservables: true,
                observableTypes: [{ key: 'employee-id', label: 'Employee ID' }],
                observableTypeSettings: [],
              },
              id: 'test-id',
              version: 'test-version',
            } as never);

            await update(
              'test-id',
              { version: 'test-version', observableTypes: [] },
              clientArgs,
              casesClientInternal
            );

            expect(
              clientArgs.services.caseConfigureService.patch.mock.calls[0][0].updatedAttributes
            ).not.toHaveProperty('observableTypeSettings');
          });

          it('does not change the settings when the request omits the observable types', async () => {
            await update(
              'test-id',
              { version: 'test-version', extractObservables: false },
              clientArgs,
              casesClientInternal
            );

            expect(
              clientArgs.services.caseConfigureService.patch.mock.calls[0][0].updatedAttributes
            ).not.toHaveProperty('observableTypeSettings');
          });
        });
      });

      describe('global field definitions', () => {
        beforeEach(() => {
          // Reset config so mutations in one test don't leak into the next.
          clientArgs.config = ConfigSchema.validate({});
          // clearAllMocks does not drop implementations — reset the ones this
          // block overrides so mockResolvedValue calls don't leak across tests.
          clientArgs.services.fieldDefinitionsService.getFieldDefinitionSavedObjects
            .mockReset()
            .mockResolvedValue([]);
          clientArgs.services.fieldDefinitionsService.createFieldDefinition.mockReset();
        });

        const baseGetResult = {
          // @ts-ignore: these are all the attributes needed for the test
          attributes: {
            customFields: [],
            connector: {
              id: 'none',
              name: 'none',
              type: ConnectorTypes.none,
              fields: null,
            },
            closure_type: 'close-by-user',
            owner: 'securitySolutionFixture',
            templates: [],
            extractObservables: true,
          },
          version: 'test-version',
        };

        const basePatchResult = {
          id: 'test-id',
          type: 'cases-configure',
          version: 'test-version',
          namespaces: ['default'],
          references: [],
          attributes: {
            customFields: [
              {
                key: 'my_text',
                label: 'My Text',
                type: CustomFieldTypes.TEXT,
                required: false,
              },
            ],
            templates: [],
            created_at: '2019-11-25T21:54:48.952Z',
            created_by: {
              full_name: 'elastic',
              email: 'testemail@elastic.co',
              username: 'elastic',
            },
            updated_at: '2019-11-25T21:54:48.952Z',
            updated_by: {
              full_name: 'elastic',
              email: 'testemail@elastic.co',
              username: 'elastic',
            },
            observableTypes: [],
            workflowTags: [],
          },
        };

        it('ensures linked definitions even when the templates flag is disabled (live sync decoupled)', async () => {
          clientArgs.config = { ...clientArgs.config, templates: { enabled: false } };
          clientArgs.services.caseConfigureService.get.mockResolvedValue(baseGetResult as never);
          clientArgs.services.caseConfigureService.patch.mockResolvedValue(
            basePatchResult as never
          );

          await update(
            'test-id',
            {
              version: 'test-version',
              customFields: [
                { key: 'my_text', label: 'My Text', type: CustomFieldTypes.TEXT, required: false },
              ],
            },
            clientArgs,
            casesClientInternal
          );

          expect(
            clientArgs.services.fieldDefinitionsService.getFieldDefinitionSavedObjects
          ).toHaveBeenCalledWith('securitySolutionFixture');
          expect(
            clientArgs.services.fieldDefinitionsService.createFieldDefinition
          ).toHaveBeenCalled();
        });

        it('creates a linked global field definition (friendly name, deterministic id, legacyKey) before persisting', async () => {
          clientArgs.config = { ...clientArgs.config, templates: { enabled: true } };
          clientArgs.services.caseConfigureService.get.mockResolvedValue(baseGetResult as never);
          clientArgs.services.caseConfigureService.patch.mockResolvedValue(
            basePatchResult as never
          );

          await update(
            'test-id',
            {
              version: 'test-version',
              customFields: [
                { key: 'my_text', label: 'My Text', type: CustomFieldTypes.TEXT, required: false },
              ],
            },
            clientArgs,
            casesClientInternal
          );

          expect(
            clientArgs.services.fieldDefinitionsService.createFieldDefinition
          ).toHaveBeenCalledWith(
            expect.objectContaining({
              name: 'my_text',
              owner: 'securitySolutionFixture',
              isGlobal: true,
            }),
            expect.objectContaining({
              id: expect.any(String),
              legacyKey: 'my_text',
            })
          );
        });

        it('does not create a field definition when a def with the same name already exists', async () => {
          clientArgs.config = { ...clientArgs.config, templates: { enabled: true } };
          clientArgs.services.caseConfigureService.get.mockResolvedValue(baseGetResult as never);
          clientArgs.services.caseConfigureService.patch.mockResolvedValue(
            basePatchResult as never
          );
          clientArgs.services.fieldDefinitionsService.getFieldDefinitionSavedObjects.mockResolvedValue(
            [
              {
                id: 'fd-1',
                type: 'cases-field-definition',
                references: [],
                attributes: {
                  fieldDefinitionId: 'fd-1',
                  name: 'my_text',
                  owner: 'securitySolutionFixture',
                  definition: 'name: my_text\nlabel: My Text\ntype: keyword\ncontrol: INPUT_TEXT\n',
                  isGlobal: true,
                  legacyKey: 'my_text',
                },
              },
            ] as never
          );

          await update(
            'test-id',
            {
              version: 'test-version',
              customFields: [
                { key: 'my_text', label: 'My Text', type: CustomFieldTypes.TEXT, required: false },
              ],
            },
            clientArgs,
            casesClientInternal
          );

          expect(
            clientArgs.services.fieldDefinitionsService.createFieldDefinition
          ).not.toHaveBeenCalled();
        });

        it('skips linkage validation entirely when the patch omits customFields (e.g. a connector-only edit)', async () => {
          // A patch that never touches customFields must not re-validate the pre-existing set —
          // otherwise an unrelated edit (connector-only here) would fail if an existing v1 field's
          // linkage had since gone stale, blocking the operator's most natural repair path.
          clientArgs.config = { ...clientArgs.config, templates: { enabled: true } };
          clientArgs.services.caseConfigureService.get.mockResolvedValue({
            ...baseGetResult,
            attributes: {
              ...baseGetResult.attributes,
              customFields: [
                { key: 'my_text', label: 'My Text', type: CustomFieldTypes.TEXT, required: false },
              ],
            },
          } as never);
          clientArgs.services.caseConfigureService.patch.mockResolvedValue(
            basePatchResult as never
          );

          await update(
            'test-id',
            {
              version: 'test-version',
              connector: {
                id: 'none',
                name: 'none',
                type: ConnectorTypes.none,
                fields: null,
              },
            },
            clientArgs,
            casesClientInternal
          );

          expect(
            clientArgs.services.fieldDefinitionsService.getFieldDefinitionSavedObjects
          ).not.toHaveBeenCalled();
          expect(
            clientArgs.services.fieldDefinitionsService.createFieldDefinition
          ).not.toHaveBeenCalled();
          expect(clientArgs.services.caseConfigureService.patch).toHaveBeenCalled();
        });

        it('fails the configuration update when createFieldDefinition fails (definition-before-config)', async () => {
          clientArgs.config = { ...clientArgs.config, templates: { enabled: true } };
          clientArgs.services.caseConfigureService.get.mockResolvedValue(baseGetResult as never);
          clientArgs.services.caseConfigureService.patch.mockResolvedValue(
            basePatchResult as never
          );
          clientArgs.services.fieldDefinitionsService.createFieldDefinition.mockRejectedValueOnce(
            new Error('SO write error')
          );

          await expect(
            update(
              'test-id',
              {
                version: 'test-version',
                customFields: [
                  {
                    key: 'my_text',
                    label: 'My Text',
                    type: CustomFieldTypes.TEXT,
                    required: false,
                  },
                ],
              },
              clientArgs,
              casesClientInternal
            )
          ).rejects.toThrow('SO write error');

          // The configuration must never be persisted without its linked definitions.
          expect(clientArgs.services.caseConfigureService.patch).not.toHaveBeenCalled();
        });
      });
    });

    describe('extractObservables owner rule', () => {
      const blockedOwners = ['cases', 'observability'];

      const getTemplate = (
        key: string,
        extractObservables: boolean
      ): TemplatesConfiguration[0] => ({
        key,
        name: key,
        caseFields: { settings: { syncAlerts: true, extractObservables } },
      });

      const mockStoredConfiguration = ({
        owner,
        extractObservables,
        templates = [],
      }: {
        owner: string;
        extractObservables: boolean;
        templates?: TemplatesConfiguration;
      }) => {
        clientArgs.services.caseConfigureService.get.mockResolvedValue({
          id: 'test-id',
          version: 'test-version',
          attributes: {
            connector: { id: 'none', name: 'none', type: ConnectorTypes.none, fields: null },
            closure_type: 'close-by-user',
            owner,
            customFields: [],
            templates,
            observableTypes: [],
            extractObservables,
            workflowTags: [],
            created_at: '2019-11-25T21:54:48.952Z',
            created_by: { full_name: 'elastic', email: 'test@test.com', username: 'elastic' },
            updated_at: null,
            updated_by: null,
          },
        } as never);
        clientArgs.services.caseConfigureService.patch.mockResolvedValue({
          id: 'test-id',
          version: 'test-version',
          attributes: {},
        } as never);
      };

      const getRejection = async (promise: Promise<unknown>): Promise<CaseError> => {
        try {
          await promise;
        } catch (error) {
          return error;
        }
        throw new Error('Expected the update to be rejected');
      };

      beforeEach(() => {
        clientArgs.services.caseConfigureService.patch.mockReset();
      });

      it.each(blockedOwners)(
        'rejects a change from false to true with a 400 for the %s owner',
        async (owner) => {
          mockStoredConfiguration({ owner, extractObservables: false });

          const error = await getRejection(
            update(
              'test-id',
              { version: 'test-version', extractObservables: true },
              clientArgs,
              casesClientInternal
            )
          );

          expect(error.message).toContain(
            `Setting extractObservables to true is not allowed for the "${owner}" owner`
          );
          expect(error.boomify().output.statusCode).toBe(400);
          expect(clientArgs.services.caseConfigureService.patch).not.toHaveBeenCalled();
        }
      );

      it.each(blockedOwners)('rejects a new template with true for the %s owner', async (owner) => {
        mockStoredConfiguration({ owner, extractObservables: false });

        const error = await getRejection(
          update(
            'test-id',
            { version: 'test-version', templates: [getTemplate('template_1', true)] },
            clientArgs,
            casesClientInternal
          )
        );

        expect(error.boomify().output.statusCode).toBe(400);
        expect(clientArgs.services.caseConfigureService.patch).not.toHaveBeenCalled();
      });

      it('rejects a template that changes from false to true', async () => {
        mockStoredConfiguration({
          owner: 'cases',
          extractObservables: false,
          templates: [getTemplate('template_1', false)],
        });

        const error = await getRejection(
          update(
            'test-id',
            { version: 'test-version', templates: [getTemplate('template_1', true)] },
            clientArgs,
            casesClientInternal
          )
        );

        expect(error.boomify().output.statusCode).toBe(400);
        expect(clientArgs.services.caseConfigureService.patch).not.toHaveBeenCalled();
      });

      it('rejects a new template with true when another template already stores true', async () => {
        mockStoredConfiguration({
          owner: 'cases',
          extractObservables: false,
          templates: [getTemplate('template_1', true)],
        });

        const error = await getRejection(
          update(
            'test-id',
            {
              version: 'test-version',
              templates: [getTemplate('template_1', true), getTemplate('template_2', true)],
            },
            clientArgs,
            casesClientInternal
          )
        );

        expect(error.boomify().output.statusCode).toBe(400);
        expect(clientArgs.services.caseConfigureService.patch).not.toHaveBeenCalled();
      });

      it('does not write mappings or field definitions when the update is rejected', async () => {
        mockStoredConfiguration({ owner: 'cases', extractObservables: false });

        await getRejection(
          update(
            'test-id',
            {
              version: 'test-version',
              extractObservables: true,
              connector: { id: 'none', name: 'none', type: ConnectorTypes.none, fields: null },
              customFields: [
                { key: 'my_text', label: 'My Text', type: CustomFieldTypes.TEXT, required: false },
              ],
            },
            clientArgs,
            casesClientInternal
          )
        );

        expect(casesClientInternal.configuration.updateMappings).not.toHaveBeenCalled();
        expect(casesClientInternal.configuration.createMappings).not.toHaveBeenCalled();
        expect(
          clientArgs.services.fieldDefinitionsService.createFieldDefinition
        ).not.toHaveBeenCalled();
        expect(clientArgs.services.caseConfigureService.patch).not.toHaveBeenCalled();
      });

      it.each(blockedOwners)('accepts a value of false for the %s owner', async (owner) => {
        mockStoredConfiguration({
          owner,
          extractObservables: false,
          templates: [getTemplate('template_1', false)],
        });

        await update(
          'test-id',
          {
            version: 'test-version',
            extractObservables: false,
            templates: [getTemplate('template_1', false)],
          },
          clientArgs,
          casesClientInternal
        );

        expect(clientArgs.services.caseConfigureService.patch).toHaveBeenCalled();
      });

      it.each(blockedOwners)(
        'accepts a request that keeps a stored true for the %s owner',
        async (owner) => {
          mockStoredConfiguration({
            owner,
            extractObservables: true,
            templates: [getTemplate('template_1', true)],
          });

          await update(
            'test-id',
            {
              version: 'test-version',
              extractObservables: true,
              templates: [getTemplate('template_1', true)],
            },
            clientArgs,
            casesClientInternal
          );

          expect(clientArgs.services.caseConfigureService.patch).toHaveBeenCalled();
        }
      );

      it('accepts a patch that does not send extractObservables or templates', async () => {
        mockStoredConfiguration({ owner: 'cases', extractObservables: true });

        await update('test-id', { version: 'test-version' }, clientArgs, casesClientInternal);

        expect(clientArgs.services.caseConfigureService.patch).toHaveBeenCalled();
      });

      it.each(blockedOwners)(
        'rejects a non-empty observableTypeSettings with a 400 for the %s owner',
        async (owner) => {
          mockStoredConfiguration({ owner, extractObservables: false });

          const error = await getRejection(
            update(
              'test-id',
              {
                version: 'test-version',
                observableTypeSettings: [{ key: OBSERVABLE_TYPE_IPV4.key }],
              },
              clientArgs,
              casesClientInternal
            )
          );

          expect(error.message).toContain(
            `Setting observableTypeSettings is not allowed for the "${owner}" owner`
          );
          expect(error.boomify().output.statusCode).toBe(400);
          expect(clientArgs.services.caseConfigureService.patch).not.toHaveBeenCalled();
        }
      );

      it.each(blockedOwners)(
        'accepts an empty observableTypeSettings for the %s owner',
        async (owner) => {
          mockStoredConfiguration({ owner, extractObservables: false });

          await update(
            'test-id',
            { version: 'test-version', observableTypeSettings: [] },
            clientArgs,
            casesClientInternal
          );

          expect(clientArgs.services.caseConfigureService.patch).toHaveBeenCalled();
        }
      );

      it('accepts a non-empty observableTypeSettings for the securitySolution owner', async () => {
        mockStoredConfiguration({ owner: 'securitySolution', extractObservables: false });

        await update(
          'test-id',
          {
            version: 'test-version',
            observableTypeSettings: [{ key: OBSERVABLE_TYPE_IPV4.key }],
          },
          clientArgs,
          casesClientInternal
        );

        expect(clientArgs.services.caseConfigureService.patch).toHaveBeenCalled();
      });

      it('accepts a change from false to true for the securitySolution owner', async () => {
        mockStoredConfiguration({ owner: 'securitySolution', extractObservables: false });

        await update(
          'test-id',
          {
            version: 'test-version',
            extractObservables: true,
            templates: [getTemplate('template_1', true)],
          },
          clientArgs,
          casesClientInternal
        );

        expect(clientArgs.services.caseConfigureService.patch).toHaveBeenCalled();
      });
    });
  });

  describe('create', () => {
    const baseRequest = {
      connector: {
        id: 'none',
        name: 'none',
        type: ConnectorTypes.none,
        fields: null,
      },
      closure_type: 'close-by-user',
      owner: 'securitySolutionFixture',
    } as ConfigurationRequest;

    it(`throws when trying to create more than ${MAX_CUSTOM_FIELDS_PER_CASE} custom fields`, async () => {
      await expect(
        create(
          {
            ...baseRequest,
            customFields: new Array(MAX_CUSTOM_FIELDS_PER_CASE + 1).fill({
              key: 'foobar',
              label: 'text',
              type: CustomFieldTypes.TEXT,
              required: false,
            }),
          },
          clientArgs,
          casesClientInternal
        )
      ).rejects.toThrow(
        `Failed to create case configuration: Error: customFields: The length of the field customFields is too long. Array must be of length <= ${MAX_CUSTOM_FIELDS_PER_CASE}.`
      );
    });

    it('throws when there are duplicated keys in the request', async () => {
      await expect(
        create(
          {
            ...baseRequest,
            customFields: [
              {
                key: 'duplicated_key',
                label: 'text',
                type: CustomFieldTypes.TEXT,
                required: false,
              },
              {
                key: 'duplicated_key',
                label: 'text',
                type: CustomFieldTypes.TEXT,
                required: false,
              },
            ],
          },
          clientArgs,
          casesClientInternal
        )
      ).rejects.toThrow(
        'Failed to create case configuration: Error: Invalid duplicated customFields keys in request: duplicated_key'
      );
    });

    describe('templates', () => {
      it(`throws when trying to create more than ${MAX_TEMPLATES_LENGTH} templates`, async () => {
        await expect(
          create(
            {
              ...baseRequest,
              templates: new Array(MAX_TEMPLATES_LENGTH + 1).fill({
                key: 'template_1',
                name: 'template 1',
                description: 'test',
                caseFields: null,
              }),
            },
            clientArgs,
            casesClientInternal
          )
        ).rejects.toThrow(
          `Failed to create case configuration: Error: templates: The length of the field templates is too long. Array must be of length <= ${MAX_TEMPLATES_LENGTH}.`
        );
      });

      it('throws when there are duplicated template keys in the request', async () => {
        await expect(
          create(
            {
              ...baseRequest,
              templates: [
                {
                  key: 'duplicated_key',
                  name: 'template 1',
                  description: 'test',
                  caseFields: null,
                },
                {
                  key: 'duplicated_key',
                  name: 'template 2',
                  description: 'test',
                  tags: [],
                  caseFields: {
                    title: 'Case title',
                  },
                },
              ],
            },
            clientArgs,
            casesClientInternal
          )
        ).rejects.toThrow(
          'Failed to create case configuration: Error: Invalid duplicated templates keys in request: duplicated_key'
        );
      });

      describe('customFields', () => {
        it('does not throw error when creating template with correct custom fields', async () => {
          const customFields = [
            {
              key: 'custom_field_key_1',
              type: CustomFieldTypes.TEXT,
              label: 'custom field 1',
              required: true,
            },
          ];
          const templates: TemplatesConfiguration = [
            {
              key: 'template_1',
              name: 'template 1',
              description: 'test',
              tags: ['foo', 'bar'],
              caseFields: {
                customFields: [
                  {
                    key: 'custom_field_key_1',
                    type: CustomFieldTypes.TEXT,
                    value: 'custom field value 1',
                  },
                ],
              },
            },
          ];

          clientArgs.services.caseConfigureService.find.mockResolvedValueOnce({
            page: 1,
            per_page: 20,
            total: 1,
            saved_objects: [
              {
                id: 'test-id',
                type: 'cases-configure',
                version: 'test-version',
                namespaces: ['default'],
                references: [],
                attributes: {
                  ...baseRequest,
                  customFields,
                  templates,
                  created_at: '2019-11-25T21:54:48.952Z',
                  created_by: {
                    full_name: 'elastic',
                    email: 'testemail@elastic.co',
                    username: 'elastic',
                  },
                  updated_at: null,
                  updated_by: null,
                  observableTypes: [],
                  extractObservables: true,
                  workflowTags: [],
                },
                score: 0,
              },
            ],
            pit_id: undefined,
          });

          clientArgs.services.caseConfigureService.post.mockResolvedValue({
            id: 'test-id',
            type: 'cases-configure',
            version: 'test-version',
            namespaces: ['default'],
            references: [],
            attributes: {
              ...baseRequest,
              customFields,
              templates,
              created_at: '2019-11-25T21:54:48.952Z',
              created_by: {
                full_name: 'elastic',
                email: 'testemail@elastic.co',
                username: 'elastic',
              },
              updated_at: null,
              updated_by: null,
              observableTypes: [],
              extractObservables: true,
              workflowTags: [],
            },
          });

          await expect(
            create(
              {
                ...baseRequest,
                customFields,
                templates,
              },
              clientArgs,
              casesClientInternal
            )
          ).resolves.not.toThrow();
        });

        it('throws error when there are no customFields but template has custom fields in the request', async () => {
          await expect(
            create(
              {
                ...baseRequest,
                templates: [
                  {
                    key: 'template_1',
                    name: 'template 1',
                    description: 'this is test description',
                    tags: ['foo', 'bar'],
                    caseFields: {
                      customFields: [
                        {
                          key: 'custom_field_key_1',
                          type: CustomFieldTypes.TEXT,
                          value: 'custom field value 1',
                        },
                      ],
                    },
                  },
                ],
              },
              clientArgs,
              casesClientInternal
            )
          ).rejects.toThrow(
            'Failed to create case configuration: Error: No custom fields configured.'
          );
        });

        it('throws when template has duplicated custom field keys in the request', async () => {
          await expect(
            create(
              {
                ...baseRequest,
                customFields: [
                  {
                    key: 'custom_field_key_1',
                    type: CustomFieldTypes.TEXT,
                    label: 'custom field 1',
                    required: true,
                  },
                ],
                templates: [
                  {
                    key: 'template_1',
                    name: 'template 1',
                    description: 'test',
                    tags: ['foo', 'bar'],
                    caseFields: {
                      customFields: [
                        {
                          key: 'custom_field_key_1',
                          type: CustomFieldTypes.TEXT,
                          value: 'custom field value 1',
                        },
                        {
                          key: 'custom_field_key_1',
                          type: CustomFieldTypes.TEXT,
                          value: 'custom field value 2',
                        },
                      ],
                    },
                  },
                ],
              },
              clientArgs,
              casesClientInternal
            )
          ).rejects.toThrow(
            `Failed to create case configuration: Error: Invalid duplicated templates[0]'s customFields keys in request: custom_field_key_1`
          );
        });

        it('throw error when there are new customFields in the request but template does not have custom fields', async () => {
          await expect(
            create(
              {
                ...baseRequest,
                customFields: [
                  {
                    key: 'custom_field_key_1',
                    type: CustomFieldTypes.TEXT,
                    label: 'custom field 1',
                    required: true,
                  },
                ],
                templates: [
                  {
                    key: 'template_1',
                    name: 'template 1',
                    description: 'this is test description',
                    caseFields: null,
                  },
                ],
              },
              clientArgs,
              casesClientInternal
            )
          ).rejects.toThrow(
            'Failed to create case configuration: Error: No custom fields added to template.'
          );
        });

        it('throws when template has customField with invalid type in the request', async () => {
          await expect(
            create(
              {
                ...baseRequest,
                customFields: [
                  {
                    key: 'custom_field_key_1',
                    type: CustomFieldTypes.TEXT,
                    label: 'custom field 1',
                    required: true,
                  },
                ],
                templates: [
                  {
                    key: 'template_1',
                    name: 'template 1',
                    description: 'this is test description',
                    caseFields: {
                      customFields: [
                        {
                          key: 'custom_field_key_1',
                          type: CustomFieldTypes.TOGGLE,
                          value: true,
                        },
                      ],
                    },
                  },
                ],
              },
              clientArgs,
              casesClientInternal
            )
          ).rejects.toThrow(
            'Failed to create case configuration: Error: The following custom fields have the wrong type in the request: "custom field 1"'
          );
        });
      });

      describe('assignees', () => {
        it('throws if the user does not have the correct license while adding assignees in template ', async () => {
          clientArgs.services.licensingService.isAtLeastPlatinum.mockResolvedValue(false);

          await expect(
            create(
              {
                ...baseRequest,
                templates: [
                  {
                    key: 'template_1',
                    name: 'template 1',
                    description: 'this is test description',
                    tags: [],
                    caseFields: {
                      assignees: [{ uid: '1' }],
                    },
                  },
                ],
              },
              clientArgs,
              casesClientInternal
            )
          ).rejects.toThrow(
            'Failed to create case configuration: Error: In order to assign users to cases, you must be subscribed to an Elastic Platinum license'
          );
        });
      });

      describe('observableTypes', () => {
        it('throws when trying to set duplicate observableTypes', async () => {
          clientArgs.services.licensingService.isAtLeastPlatinum.mockResolvedValue(true);

          await expect(
            create(
              {
                ...baseRequest,
                observableTypes: [
                  {
                    key: 'e638af17-ebb6-4678-a937-b734bffee36a',
                    label: OBSERVABLE_TYPE_IPV4.label,
                  },
                ],
              },
              clientArgs,
              casesClientInternal
            )
          ).rejects.toThrow(
            'Failed to create case configuration: Error: Invalid duplicated observable types in request: ipv4'
          );
        });

        it('throws when a settings entry has no built-in or custom type', async () => {
          await expect(
            create(
              {
                ...baseRequest,
                observableTypes: [{ key: 'employee-id', label: 'Employee ID' }],
                observableTypeSettings: [{ key: 'unknown-type' }],
              },
              clientArgs,
              casesClientInternal
            )
          ).rejects.toThrow(
            'Failed to create case configuration: Error: Invalid observable type settings in request: observable type unknown-type does not exist'
          );
        });

        it('stores the observable type settings', async () => {
          clientArgs.services.caseConfigureService.find.mockResolvedValue({
            saved_objects: [],
          } as never);
          clientArgs.services.caseConfigureService.post.mockResolvedValue({
            id: 'test-id',
            type: 'cases-configure',
            version: 'test-version',
            attributes: {
              connector: { id: 'none', name: 'none', type: ConnectorTypes.none, fields: null },
              closure_type: 'close-by-user',
              owner: 'securitySolutionFixture',
              customFields: [],
              templates: [],
              observableTypes: [],
              extractObservables: true,
              workflowTags: [],
              created_at: '2019-11-25T21:54:48.952Z',
              created_by: { full_name: 'elastic', email: 'test@test.com', username: 'elastic' },
              updated_at: null,
              updated_by: null,
            },
          } as never);
          const observableTypes = [{ key: 'employee-id', label: 'Employee ID' }];
          const observableTypeSettings = [
            { key: OBSERVABLE_TYPE_AGENT_ID.key, paths: [{ path: 'agent.id', enabled: false }] },
            { key: 'employee-id', paths: [{ path: 'user.employee_id', enabled: true }] },
          ];

          await create(
            { ...baseRequest, observableTypes, observableTypeSettings },
            clientArgs,
            casesClientInternal
          );

          expect(clientArgs.services.caseConfigureService.post).toHaveBeenCalledWith(
            expect.objectContaining({
              attributes: expect.objectContaining({ observableTypes, observableTypeSettings }),
            })
          );
        });
      });
    });

    describe('global field definitions', () => {
      beforeEach(() => {
        // Reset config so mutations in one test don't leak into the next.
        clientArgs.config = ConfigSchema.validate({});
        // clearAllMocks does not drop implementations — reset the ones this
        // block overrides so mockResolvedValue calls don't leak across tests.
        clientArgs.services.fieldDefinitionsService.getFieldDefinitionSavedObjects
          .mockReset()
          .mockResolvedValue([]);
        clientArgs.services.fieldDefinitionsService.createFieldDefinition.mockReset();
      });

      const validPostResult = {
        id: 'test-id',
        type: 'cases-configure',
        version: 'test-version',
        attributes: {
          connector: { id: 'none', name: 'none', type: ConnectorTypes.none, fields: null },
          closure_type: 'close-by-user',
          owner: 'securitySolutionFixture',
          customFields: [
            { key: 'my_text', label: 'My Text', type: CustomFieldTypes.TEXT, required: false },
          ],
          templates: [],
          observableTypes: [],
          extractObservables: true,
          workflowTags: [],
          created_at: '2019-11-25T21:54:48.952Z',
          created_by: { full_name: 'elastic', email: 'test@test.com', username: 'elastic' },
          updated_at: null,
          updated_by: null,
        },
      };

      beforeEach(() => {
        clientArgs.services.caseConfigureService.find.mockResolvedValue({
          saved_objects: [],
        } as never);
        // @ts-ignore: partial SO shape is sufficient for the test
        clientArgs.services.caseConfigureService.post.mockResolvedValue(validPostResult as never);
      });

      it('ensures linked definitions even when the templates flag is disabled (live sync decoupled)', async () => {
        clientArgs.config = { ...clientArgs.config, templates: { enabled: false } };
        await create(
          {
            ...baseRequest,
            customFields: [
              { key: 'my_text', label: 'My Text', type: CustomFieldTypes.TEXT, required: false },
            ],
          },
          clientArgs,
          casesClientInternal
        );

        expect(
          clientArgs.services.fieldDefinitionsService.getFieldDefinitionSavedObjects
        ).toHaveBeenCalledWith('securitySolutionFixture');
        expect(
          clientArgs.services.fieldDefinitionsService.createFieldDefinition
        ).toHaveBeenCalled();
      });

      it('creates a linked global field definition (friendly name, deterministic id, legacyKey) before persisting', async () => {
        clientArgs.config = { ...clientArgs.config, templates: { enabled: true } };

        await create(
          {
            ...baseRequest,
            customFields: [
              { key: 'my_text', label: 'My Text', type: CustomFieldTypes.TEXT, required: false },
            ],
          },
          clientArgs,
          casesClientInternal
        );

        expect(
          clientArgs.services.fieldDefinitionsService.createFieldDefinition
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            name: 'my_text',
            owner: 'securitySolutionFixture',
            isGlobal: true,
          }),
          expect.objectContaining({
            id: expect.any(String),
            legacyKey: 'my_text',
          })
        );
      });

      it('does not create a field definition when one with the same name already exists', async () => {
        clientArgs.config = { ...clientArgs.config, templates: { enabled: true } };
        clientArgs.services.fieldDefinitionsService.getFieldDefinitionSavedObjects.mockResolvedValue(
          [
            {
              id: 'fd-1',
              type: 'cases-field-definition',
              references: [],
              attributes: {
                fieldDefinitionId: 'fd-1',
                name: 'my_text',
                owner: 'securitySolutionFixture',
                definition: 'name: my_text\nlabel: My Text\ntype: keyword\ncontrol: INPUT_TEXT\n',
                isGlobal: true,
                legacyKey: 'my_text',
              },
            },
          ] as never
        );

        await create(
          {
            ...baseRequest,
            customFields: [
              { key: 'my_text', label: 'My Text', type: CustomFieldTypes.TEXT, required: false },
            ],
          },
          clientArgs,
          casesClientInternal
        );

        expect(
          clientArgs.services.fieldDefinitionsService.createFieldDefinition
        ).not.toHaveBeenCalled();
      });

      it('fails the configuration create when createFieldDefinition fails (definition-before-config)', async () => {
        clientArgs.config = { ...clientArgs.config, templates: { enabled: true } };
        clientArgs.services.fieldDefinitionsService.createFieldDefinition.mockRejectedValueOnce(
          new Error('SO write error')
        );

        await expect(
          create(
            {
              ...baseRequest,
              customFields: [
                { key: 'my_text', label: 'My Text', type: CustomFieldTypes.TEXT, required: false },
              ],
            },
            clientArgs,
            casesClientInternal
          )
        ).rejects.toThrow('SO write error');

        // The configuration must never be persisted without its linked definitions.
        expect(clientArgs.services.caseConfigureService.post).not.toHaveBeenCalled();
      });

      it('leaves an existing configuration untouched when the linked-definition ensure fails (no delete-before-validate)', async () => {
        // REGRESSION (the bug this guards): create used to delete the existing configuration
        // BEFORE running the fatal ensureGlobalFieldDefinitions check. A definition-cap,
        // malformed-link, or definition-write failure then left the caller with no
        // configuration at all.
        clientArgs.config = { ...clientArgs.config, templates: { enabled: true } };
        clientArgs.services.caseConfigureService.find.mockResolvedValue({
          saved_objects: [
            { id: 'existing-config-id', attributes: { owner: 'securitySolutionFixture' } },
          ],
        } as never);
        clientArgs.services.fieldDefinitionsService.createFieldDefinition.mockRejectedValueOnce(
          new Error('definition limit reached')
        );

        await expect(
          create(
            {
              ...baseRequest,
              customFields: [
                { key: 'my_text', label: 'My Text', type: CustomFieldTypes.TEXT, required: false },
              ],
            },
            clientArgs,
            casesClientInternal
          )
        ).rejects.toThrow('definition limit reached');

        // The pre-existing configuration must survive the failed replacement.
        expect(clientArgs.services.caseConfigureService.delete).not.toHaveBeenCalled();
        expect(clientArgs.services.caseConfigureService.post).not.toHaveBeenCalled();
      });

      it('replaces an existing configuration only after the linked-definition ensure succeeds (ensure → delete → post)', async () => {
        clientArgs.config = { ...clientArgs.config, templates: { enabled: true } };
        clientArgs.services.caseConfigureService.find.mockResolvedValue({
          saved_objects: [
            { id: 'existing-config-id', attributes: { owner: 'securitySolutionFixture' } },
          ],
        } as never);

        await create(
          {
            ...baseRequest,
            customFields: [
              { key: 'my_text', label: 'My Text', type: CustomFieldTypes.TEXT, required: false },
            ],
          },
          clientArgs,
          casesClientInternal
        );

        // Successful replacement still deletes the old configuration and posts the new one…
        expect(clientArgs.services.caseConfigureService.delete).toHaveBeenCalledWith(
          expect.objectContaining({ configurationId: 'existing-config-id' })
        );
        expect(clientArgs.services.caseConfigureService.post).toHaveBeenCalled();

        // …and the ensure ran strictly before the destructive delete.
        const ensureOrder =
          clientArgs.services.fieldDefinitionsService.createFieldDefinition.mock
            .invocationCallOrder[0];
        const deleteOrder =
          clientArgs.services.caseConfigureService.delete.mock.invocationCallOrder[0];
        expect(ensureOrder).toBeLessThan(deleteOrder);
      });
    });

    describe('extractObservables owner rule', () => {
      const blockedOwners = ['cases', 'observability'];

      const getTemplate = (
        key: string,
        extractObservables: boolean
      ): TemplatesConfiguration[0] => ({
        key,
        name: key,
        caseFields: { settings: { syncAlerts: true, extractObservables } },
      });

      const getRejection = async (promise: Promise<unknown>): Promise<CaseError> => {
        try {
          await promise;
        } catch (error) {
          return error;
        }
        throw new Error('Expected the create to be rejected');
      };

      beforeEach(() => {
        clientArgs.config = ConfigSchema.validate({});
        clientArgs.services.caseConfigureService.find.mockReset().mockResolvedValue({
          saved_objects: [{ id: 'existing-config-id', attributes: { owner: 'cases' } }],
        } as never);
        clientArgs.services.caseConfigureService.delete.mockReset();
        clientArgs.services.caseConfigureService.post.mockReset().mockResolvedValue({
          id: 'test-id',
          type: 'cases-configure',
          version: 'test-version',
          attributes: {
            connector: { id: 'none', name: 'none', type: ConnectorTypes.none, fields: null },
            closure_type: 'close-by-user',
            owner: 'cases',
            customFields: [],
            templates: [],
            observableTypes: [],
            extractObservables: false,
            workflowTags: [],
            created_at: '2019-11-25T21:54:48.952Z',
            created_by: { full_name: 'elastic', email: 'test@test.com', username: 'elastic' },
            updated_at: null,
            updated_by: null,
          },
        } as never);
      });

      it.each(blockedOwners)(
        'rejects extractObservables true with a 400 for the %s owner',
        async (owner) => {
          const error = await getRejection(
            create(
              { ...baseRequest, owner, extractObservables: true },
              clientArgs,
              casesClientInternal
            )
          );

          expect(error.message).toContain(
            `Setting extractObservables to true is not allowed for the "${owner}" owner`
          );
          expect(error.boomify().output.statusCode).toBe(400);
        }
      );

      it.each(blockedOwners)(
        'rejects a template with extractObservables true for the %s owner',
        async (owner) => {
          const error = await getRejection(
            create(
              { ...baseRequest, owner, templates: [getTemplate('template_1', true)] },
              clientArgs,
              casesClientInternal
            )
          );

          expect(error.boomify().output.statusCode).toBe(400);
        }
      );

      it.each(blockedOwners)(
        'rejects a non-empty observableTypeSettings with a 400 for the %s owner',
        async (owner) => {
          const error = await getRejection(
            create(
              {
                ...baseRequest,
                owner,
                observableTypeSettings: [{ key: OBSERVABLE_TYPE_IPV4.key }],
              },
              clientArgs,
              casesClientInternal
            )
          );

          expect(error.message).toContain(
            `Setting observableTypeSettings is not allowed for the "${owner}" owner`
          );
          expect(error.boomify().output.statusCode).toBe(400);
          expect(clientArgs.services.caseConfigureService.delete).not.toHaveBeenCalled();
          expect(clientArgs.services.caseConfigureService.post).not.toHaveBeenCalled();
        }
      );

      it.each(blockedOwners)(
        'accepts an empty observableTypeSettings for the %s owner',
        async (owner) => {
          await create(
            { ...baseRequest, owner, observableTypeSettings: [] },
            clientArgs,
            casesClientInternal
          );

          expect(clientArgs.services.caseConfigureService.post).toHaveBeenCalledTimes(1);
        }
      );

      it('does not delete the existing configuration or write when the request is rejected', async () => {
        await getRejection(
          create(
            { ...baseRequest, owner: 'cases', extractObservables: true },
            clientArgs,
            casesClientInternal
          )
        );

        expect(clientArgs.services.caseConfigureService.delete).not.toHaveBeenCalled();
        expect(clientArgs.services.caseConfigureService.post).not.toHaveBeenCalled();
        expect(
          clientArgs.services.fieldDefinitionsService.createFieldDefinition
        ).not.toHaveBeenCalled();
      });

      it.each(blockedOwners)(
        'accepts false and an omitted value for the %s owner',
        async (owner) => {
          await create(
            {
              ...baseRequest,
              owner,
              extractObservables: false,
              templates: [getTemplate('template_1', false)],
            },
            clientArgs,
            casesClientInternal
          );
          await create({ ...baseRequest, owner }, clientArgs, casesClientInternal);

          expect(clientArgs.services.caseConfigureService.post).toHaveBeenCalledTimes(2);
        }
      );

      it('stores false when the value is omitted for an owner that cannot auto-extract', async () => {
        await create({ ...baseRequest, owner: 'cases' }, clientArgs, casesClientInternal);

        expect(clientArgs.services.caseConfigureService.post).toHaveBeenCalledWith(
          expect.objectContaining({
            attributes: expect.objectContaining({ extractObservables: false }),
          })
        );
      });

      it('accepts true for the securitySolution owner', async () => {
        await create(
          {
            ...baseRequest,
            owner: 'securitySolution',
            extractObservables: true,
            templates: [getTemplate('template_1', true)],
          },
          clientArgs,
          casesClientInternal
        );

        expect(clientArgs.services.caseConfigureService.post).toHaveBeenCalled();
      });
    });
  });
});
