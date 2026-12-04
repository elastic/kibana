/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import {
  CaseSeverity,
  ConnectorTypes,
  CustomFieldTypes,
} from '@kbn/cases-plugin/common/types/domain';
import type { ConfigurationPatchRequest } from '@kbn/cases-plugin/common/types/api';
import {
  CASE_CONFIGURE_SAVED_OBJECT,
  MAX_LENGTH_PER_WORKFLOW_TAG,
  MAX_OBSERVABLE_TYPE_PATHS,
  OBSERVABLE_TYPE_AGENT_ID,
} from '@kbn/cases-plugin/common/constants';
import { ALERTING_CASES_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server/src/saved_objects_index_pattern';
import { ObjectRemover as ActionsRemover } from '../../../../../alerting_api_integration/common/lib';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';

import {
  removeServerGeneratedPropertiesFromSavedObject,
  getConfigurationOutput,
  deleteConfiguration,
  createConfiguration,
  updateConfiguration,
  getConfigurationRequest,
  getConfiguration,
} from '../../../../common/lib/api';
import {
  secOnly,
  obsOnlyRead,
  secOnlyRead,
  noKibanaPrivileges,
  globalRead,
  obsSecRead,
  superUser,
} from '../../../../common/lib/authentication/users';

export default ({ getService }: FtrProviderContext): void => {
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const es = getService('es');

  describe('patch_configure', () => {
    const actionsRemover = new ActionsRemover(supertest);

    afterEach(async () => {
      await deleteConfiguration(es);
      await actionsRemover.removeAll();
    });

    it('should patch a configuration', async () => {
      const configuration = await createConfiguration(supertest);
      const newConfiguration = await updateConfiguration(supertest, configuration.id, {
        closure_type: 'close-by-pushing',
        version: configuration.version,
      });

      const data = removeServerGeneratedPropertiesFromSavedObject(newConfiguration);
      expect(data).to.eql({ ...getConfigurationOutput(true), closure_type: 'close-by-pushing' });
    });

    it('should patch extractObservables from true to false', async () => {
      const configuration = await createConfiguration(
        supertest,
        getConfigurationRequest({ overrides: { extractObservables: true } })
      );
      expect(configuration.extractObservables).to.be(true);

      const updated = await updateConfiguration(supertest, configuration.id, {
        extractObservables: false,
        version: configuration.version,
      });

      expect(updated.extractObservables).to.be(false);
    });

    describe('extractObservables owner rule', () => {
      const ownersThatCannotAutoExtract = ['cases', 'observability'];
      const getExpectedError = (owner: string) => ({
        error: 'Bad Request',
        message: `Setting extractObservables to true is not allowed for the "${owner}" owner. Only owners that support automatic observable extraction can enable it.`,
        statusCode: 400,
      });

      const getTemplate = (extractObservables: boolean) => ({
        key: 'template_1',
        name: 'Template 1',
        caseFields: { settings: { syncAlerts: true, extractObservables } },
      });

      /**
       * The API can no longer create these values, so the old data is written directly.
       * The write changes the version, so callers must read the configuration again.
       * The document id has no space prefix, so this helper works only in the default space.
       */
      const storeExtractObservablesTrue = async (configurationId: string) => {
        await es.update({
          index: ALERTING_CASES_SAVED_OBJECT_INDEX,
          id: `${CASE_CONFIGURE_SAVED_OBJECT}:${configurationId}`,
          doc: {
            [CASE_CONFIGURE_SAVED_OBJECT]: {
              extractObservables: true,
              templates: [getTemplate(true)],
            },
          },
          refresh: true,
        });
      };

      const getStoredConfiguration = async (owner: string) => {
        const [configuration] = await getConfiguration({ supertest, query: { owner } });
        return configuration;
      };

      for (const owner of ownersThatCannotAutoExtract) {
        describe(`owner ${owner}`, () => {
          it('rejects a change from false to true with a 400 and keeps the stored value', async () => {
            const configuration = await createConfiguration(
              supertest,
              getConfigurationRequest({ overrides: { owner } })
            );

            const response = await updateConfiguration(
              supertest,
              configuration.id,
              { extractObservables: true, version: configuration.version },
              400
            );

            expect(response).to.eql(getExpectedError(owner));
            expect((await getStoredConfiguration(owner)).extractObservables).to.be(false);
          });

          it('rejects a new template with extractObservables true and keeps the stored templates', async () => {
            const configuration = await createConfiguration(
              supertest,
              getConfigurationRequest({ overrides: { owner } })
            );

            const response = await updateConfiguration(
              supertest,
              configuration.id,
              { templates: [getTemplate(true)], version: configuration.version },
              400
            );

            expect(response).to.eql(getExpectedError(owner));
            expect((await getStoredConfiguration(owner)).templates).to.eql([]);
          });

          it('rejects a template that changes from false to true', async () => {
            const configuration = await createConfiguration(
              supertest,
              getConfigurationRequest({ overrides: { owner, templates: [getTemplate(false)] } })
            );

            const response = await updateConfiguration(
              supertest,
              configuration.id,
              { templates: [getTemplate(true)], version: configuration.version },
              400
            );

            expect(response).to.eql(getExpectedError(owner));
          });

          it('rejects a new template key with true even when the stored configuration has true', async () => {
            const { id } = await createConfiguration(
              supertest,
              getConfigurationRequest({ overrides: { owner, templates: [getTemplate(false)] } })
            );
            await storeExtractObservablesTrue(id);
            const stored = await getStoredConfiguration(owner);

            const response = await updateConfiguration(
              supertest,
              id,
              {
                templates: [
                  getTemplate(true),
                  { ...getTemplate(true), key: 'template_2', name: 'Template 2' },
                ],
                version: stored.version,
              },
              400
            );

            expect(response).to.eql(getExpectedError(owner));
          });

          it('accepts a request that keeps the stored true', async () => {
            const { id } = await createConfiguration(
              supertest,
              getConfigurationRequest({ overrides: { owner, templates: [getTemplate(false)] } })
            );
            await storeExtractObservablesTrue(id);
            const stored = await getStoredConfiguration(owner);
            expect(stored.extractObservables).to.be(true);

            const updated = await updateConfiguration(supertest, id, {
              extractObservables: true,
              templates: [getTemplate(true)],
              closure_type: 'close-by-pushing',
              version: stored.version,
            });

            expect(updated.extractObservables).to.be(true);
            expect(updated.closure_type).to.be('close-by-pushing');
          });

          it('accepts a patch that does not send extractObservables or templates', async () => {
            const { id } = await createConfiguration(
              supertest,
              getConfigurationRequest({ overrides: { owner } })
            );
            await storeExtractObservablesTrue(id);
            const stored = await getStoredConfiguration(owner);

            const updated = await updateConfiguration(supertest, id, {
              closure_type: 'close-by-pushing',
              version: stored.version,
            });

            expect(updated.extractObservables).to.be(true);
          });

          it('accepts a change from true to false', async () => {
            const { id } = await createConfiguration(
              supertest,
              getConfigurationRequest({ overrides: { owner } })
            );
            await storeExtractObservablesTrue(id);
            const stored = await getStoredConfiguration(owner);

            const updated = await updateConfiguration(supertest, id, {
              extractObservables: false,
              templates: [getTemplate(false)],
              version: stored.version,
            });

            expect(updated.extractObservables).to.be(false);
          });

          it('rejects a non-empty observableTypeSettings with a 400 and keeps the stored settings', async () => {
            const configuration = await createConfiguration(
              supertest,
              getConfigurationRequest({ overrides: { owner } })
            );

            const response = await updateConfiguration(
              supertest,
              configuration.id,
              {
                observableTypeSettings: [{ key: OBSERVABLE_TYPE_AGENT_ID.key }],
                version: configuration.version,
              },
              400
            );

            expect(response).to.eql({
              error: 'Bad Request',
              message: `Setting observableTypeSettings is not allowed for the "${owner}" owner. Only owners that support automatic observable extraction can set it.`,
              statusCode: 400,
            });
            expect((await getStoredConfiguration(owner)).observableTypeSettings).to.eql([]);
          });

          it('accepts an empty observableTypeSettings', async () => {
            const configuration = await createConfiguration(
              supertest,
              getConfigurationRequest({ overrides: { owner } })
            );

            const updated = await updateConfiguration(supertest, configuration.id, {
              observableTypeSettings: [],
              version: configuration.version,
            });

            expect(updated.observableTypeSettings).to.eql([]);
          });
        });
      }

      describe('owner securitySolution', () => {
        it('accepts a change from false to true, also in a template', async () => {
          const configuration = await createConfiguration(
            supertest,
            getConfigurationRequest({
              overrides: { owner: 'securitySolution', extractObservables: false },
            })
          );

          const updated = await updateConfiguration(supertest, configuration.id, {
            extractObservables: true,
            templates: [getTemplate(true)],
            version: configuration.version,
          });

          expect(updated.extractObservables).to.be(true);
        });
      });
    });

    it('should patch a configuration with customFields', async () => {
      const customFields = [
        {
          key: 'text_field_1',
          label: '#1',
          type: CustomFieldTypes.TEXT,
          required: true,
        },
        {
          key: 'toggle_field_1',
          label: '#2',
          type: CustomFieldTypes.TOGGLE,
          required: false,
        },
        {
          key: 'text_field_2',
          label: '#3',
          type: CustomFieldTypes.TEXT,
          required: true,
          defaultValue: 'foobar',
        },
        {
          key: 'toggle_field_2',
          label: '#4',
          type: CustomFieldTypes.TOGGLE,
          required: false,
          defaultValue: true,
        },
      ] as ConfigurationPatchRequest['customFields'];
      const configuration = await createConfiguration(supertest);
      const newConfiguration = await updateConfiguration(supertest, configuration.id, {
        version: configuration.version,
        customFields,
      });

      const data = removeServerGeneratedPropertiesFromSavedObject(newConfiguration);
      expect(data).to.eql({ ...getConfigurationOutput(true), customFields });
    });

    it('should patch a configuration with observableTypes', async () => {
      const observableTypes = [
        {
          key: '50d4d08c-12b4-4055-a343-b303e0ab3724',
          label: 'type 1',
        },
      ] as ConfigurationPatchRequest['observableTypes'];
      const configuration = await createConfiguration(supertest);
      expect(configuration.observableTypes.length).to.be(0);

      const updatedConfiguration = await updateConfiguration(supertest, configuration.id, {
        version: configuration.version,
        observableTypes,
      });

      expect(updatedConfiguration.observableTypes.length).to.be.greaterThan(0);
      expect(updatedConfiguration.observableTypes[0].key).to.equal(observableTypes?.[0].key);
      expect(updatedConfiguration.observableTypes[0].label).to.equal(observableTypes?.[0].label);
    });

    it('should not patch a configuration with duplicated observableTypes', async () => {
      const observableTypes = [
        {
          key: '50d4d08c-12b4-4055-a343-b303e0ab3724',
          label: 'duplicate',
        },
        {
          key: 'fc3ff698-589a-44fd-bbc4-ffaa0b7211f7',
          label: 'duplicate',
        },
      ] as ConfigurationPatchRequest['observableTypes'];
      const configuration = await createConfiguration(supertest);

      await updateConfiguration(
        supertest,
        configuration.id,
        {
          version: configuration.version,
          observableTypes,
        },
        400
      );
    });

    describe('observable type settings', () => {
      const customType = { key: 'employee-id', label: 'Employee ID' };
      const builtinSettings = {
        key: OBSERVABLE_TYPE_AGENT_ID.key,
        paths: [{ path: 'agent.id', enabled: false, excludedValues: ['static-id'] }],
      };
      const customSettings = {
        key: 'employee-id',
        valuePattern: '^E\\d{6}$',
        paths: [{ path: 'user.employee_id', enabled: true }],
      };
      const observableTypeSettings = [builtinSettings, customSettings];

      it('should patch a configuration with the settings of a built-in and a custom type', async () => {
        const configuration = await createConfiguration(supertest);

        const updatedConfiguration = await updateConfiguration(supertest, configuration.id, {
          version: configuration.version,
          observableTypes: [customType],
          observableTypeSettings,
        });

        expect(updatedConfiguration.observableTypes).to.eql([customType]);
        expect(updatedConfiguration.observableTypeSettings).to.eql(observableTypeSettings);

        const [persisted] = await getConfiguration({ supertest });
        expect(persisted.observableTypes).to.eql([customType]);
        expect(persisted.observableTypeSettings).to.eql(observableTypeSettings);
      });

      it('should validate the settings against the stored custom types', async () => {
        const configuration = await createConfiguration(
          supertest,
          getConfigurationRequest({ overrides: { observableTypes: [customType] } })
        );

        const updatedConfiguration = await updateConfiguration(supertest, configuration.id, {
          version: configuration.version,
          observableTypeSettings: [customSettings],
        });

        expect(updatedConfiguration.observableTypeSettings).to.eql([customSettings]);
      });

      it('should replace the whole settings array and not merge entries by key', async () => {
        const configuration = await createConfiguration(
          supertest,
          getConfigurationRequest({
            overrides: { observableTypes: [customType], observableTypeSettings },
          })
        );

        const updatedConfiguration = await updateConfiguration(supertest, configuration.id, {
          version: configuration.version,
          observableTypeSettings: [customSettings],
        });

        expect(updatedConfiguration.observableTypeSettings).to.eql([customSettings]);

        const [persisted] = await getConfiguration({ supertest });
        expect(persisted.observableTypeSettings).to.eql([customSettings]);
      });

      it('should keep the settings when another attribute is patched', async () => {
        const configuration = await createConfiguration(
          supertest,
          getConfigurationRequest({
            overrides: { observableTypes: [customType], observableTypeSettings },
          })
        );

        await updateConfiguration(supertest, configuration.id, {
          version: configuration.version,
          closure_type: 'close-by-pushing',
        });

        const [persisted] = await getConfiguration({ supertest });
        expect(persisted.observableTypeSettings).to.eql(observableTypeSettings);
      });

      it('should remove the settings of a custom type that the request deletes', async () => {
        const configuration = await createConfiguration(
          supertest,
          getConfigurationRequest({
            overrides: { observableTypes: [customType], observableTypeSettings },
          })
        );

        const updatedConfiguration = await updateConfiguration(supertest, configuration.id, {
          version: configuration.version,
          observableTypes: [],
        });

        expect(updatedConfiguration.observableTypes).to.eql([]);
        expect(updatedConfiguration.observableTypeSettings).to.eql([builtinSettings]);
      });

      const rejectedRequests: Array<[string, Record<string, unknown>[], string]> = [
        [
          'a key that is not a built-in or a custom type',
          [{ key: 'unknown-type' }],
          'does not exist',
        ],
        [
          'a value pattern on a built-in type',
          [{ key: OBSERVABLE_TYPE_AGENT_ID.key, valuePattern: '^a$' }],
          'cannot have a value pattern',
        ],
        [
          'a value pattern that RE2 does not support',
          [{ ...customSettings, valuePattern: '(?=E)\\d+' }],
          'is not valid RE2 syntax',
        ],
        [
          `more than ${MAX_OBSERVABLE_TYPE_PATHS} fields in one entry`,
          [
            {
              ...customSettings,
              paths: Array.from({ length: MAX_OBSERVABLE_TYPE_PATHS + 1 }, (_, i) => ({
                path: `user.field_${i}`,
                enabled: true,
              })),
            },
          ],
          'The length of the field paths is too long',
        ],
        [
          'duplicated fields in one entry',
          [
            {
              key: OBSERVABLE_TYPE_AGENT_ID.key,
              paths: [
                { path: 'agent.id', enabled: true },
                { path: 'agent.id', enabled: false },
              ],
            },
          ],
          'has duplicated paths',
        ],
      ];

      for (const [name, settings, expectedMessage] of rejectedRequests) {
        it(`should not patch a configuration with ${name}`, async () => {
          const configuration = await createConfiguration(supertest);

          const response = (await updateConfiguration(
            supertest,
            configuration.id,
            {
              version: configuration.version,
              observableTypes: [customType],
              observableTypeSettings:
                settings as ConfigurationPatchRequest['observableTypeSettings'],
            },
            400
          )) as unknown as { message: string };

          expect(response.message.includes(expectedMessage)).to.be(true);
        });
      }
    });

    it('should patch a configuration with workflowTags', async () => {
      const configuration = await createConfiguration(supertest);
      expect(configuration.workflowTags).to.eql([]);

      const updatedConfiguration = await updateConfiguration(supertest, configuration.id, {
        version: configuration.version,
        workflowTags: ['soc-triage'],
      });

      expect(updatedConfiguration.workflowTags).to.eql(['soc-triage']);
    });

    it('should preserve workflowTags when patching other attributes', async () => {
      const configuration = await createConfiguration(
        supertest,
        getConfigurationRequest({ overrides: { workflowTags: ['soc-triage'] } })
      );

      await updateConfiguration(supertest, configuration.id, {
        version: configuration.version,
        closure_type: 'close-by-pushing',
      });

      const [persisted] = await getConfiguration({ supertest });
      expect(persisted.workflowTags).to.eql(['soc-triage']);
    });

    it('should preserve templates when patching only workflowTags', async () => {
      const templates = [
        {
          key: 'test_template_1',
          name: 'First test template',
          description: 'This is a first test template',
          tags: ['foo'],
          caseFields: { title: 'Case from template', tags: ['sample'] },
        },
      ];

      const configuration = await createConfiguration(
        supertest,
        getConfigurationRequest({
          overrides: { templates: templates as ConfigurationPatchRequest['templates'] },
        })
      );

      await updateConfiguration(supertest, configuration.id, {
        version: configuration.version,
        workflowTags: ['soc-triage'],
      });

      const [persisted] = await getConfiguration({ supertest });
      expect(persisted.workflowTags).to.eql(['soc-triage']);
      expect(persisted.templates).to.eql(configuration.templates);
    });

    it('should clear workflowTags when patched with an empty array', async () => {
      const configuration = await createConfiguration(
        supertest,
        getConfigurationRequest({ overrides: { workflowTags: ['soc-triage'] } })
      );

      const updatedConfiguration = await updateConfiguration(supertest, configuration.id, {
        version: configuration.version,
        workflowTags: [],
      });

      expect(updatedConfiguration.workflowTags).to.eql([]);
    });

    it('should not patch a configuration with a workflow tag that is too long', async () => {
      const configuration = await createConfiguration(supertest);

      await updateConfiguration(
        supertest,
        configuration.id,
        {
          version: configuration.version,
          workflowTags: ['a'.repeat(MAX_LENGTH_PER_WORKFLOW_TAG + 1)],
        },
        400
      );
    });

    it('should update mapping when changing connector', async () => {
      const configuration = await createConfiguration(supertest);
      await updateConfiguration(supertest, configuration.id, {
        connector: {
          id: 'serviceNowITSM',
          name: 'ServiceNow ITSM',
          type: ConnectorTypes.serviceNowITSM,
          fields: null,
        },
        version: configuration.version,
      });
      const newConfiguration = await getConfiguration({ supertest });

      expect(configuration.mappings).to.eql([]);
      expect(newConfiguration[0].mappings).to.eql([
        {
          action_type: 'overwrite',
          source: 'title',
          target: 'short_description',
        },
        {
          action_type: 'overwrite',
          source: 'description',
          target: 'description',
        },
        {
          action_type: 'append',
          source: 'comments',
          target: 'work_notes',
        },
      ]);
    });

    it('should patch a configuration with templates', async () => {
      const customFieldsConfiguration = [
        {
          key: 'text_field_1',
          type: CustomFieldTypes.TEXT,
          label: 'Text field 1',
          required: true,
        },
        {
          key: 'toggle_field_1',
          label: '#2',
          type: CustomFieldTypes.TOGGLE,
          required: false,
        },
      ];

      const mockTemplates = [
        {
          key: 'test_template_1',
          name: 'First test template',
          description: 'This is a first test template',
          tags: ['foo', 'bar'],
          caseFields: null,
        },
        {
          key: 'test_template_2',
          name: 'Second test template',
          description: 'This is a second test template',
          caseFields: {
            title: 'Case with sample template 2',
            description: 'case desc',
            severity: CaseSeverity.LOW,
            category: null,
            tags: ['sample-4'],
            assignees: [],
            customFields: [
              {
                key: 'text_field_1',
                type: CustomFieldTypes.TEXT,
                value: 'this is a text field value',
              },
              {
                key: 'toggle_field_1',
                value: true,
                type: CustomFieldTypes.TOGGLE,
              },
            ],
            connector: {
              id: 'none',
              name: 'My Connector',
              type: ConnectorTypes.none,
              fields: null,
            },
          },
        },
        {
          key: 'test_template_3',
          name: 'Third test template',
          description: 'This is a third test template',
          tags: [],
          caseFields: {
            title: 'Case with sample template 3',
            tags: ['sample-3'],
          },
        },
      ];

      const configuration = await createConfiguration(supertest, {
        ...getConfigurationRequest(),
        customFields: customFieldsConfiguration as ConfigurationPatchRequest['customFields'],
      });

      const newConfiguration = await updateConfiguration(supertest, configuration.id, {
        version: configuration.version,
        customFields: customFieldsConfiguration,
        templates: mockTemplates as ConfigurationPatchRequest['templates'],
      });

      const data = removeServerGeneratedPropertiesFromSavedObject(newConfiguration);
      expect(data).to.eql({
        ...getConfigurationOutput(true),
        customFields: customFieldsConfiguration as ConfigurationPatchRequest['customFields'],
        templates: [
          {
            ...mockTemplates[0],
            caseFields: {
              customFields: [
                {
                  key: 'text_field_1',
                  type: CustomFieldTypes.TEXT,
                  value: null,
                },
                {
                  key: 'toggle_field_1',
                  value: false,
                  type: CustomFieldTypes.TOGGLE,
                },
              ],
            },
          },
          { ...mockTemplates[1] },
          {
            ...mockTemplates[2],
            caseFields: {
              ...mockTemplates[2].caseFields,
              customFields: [
                {
                  key: 'text_field_1',
                  type: CustomFieldTypes.TEXT,
                  value: null,
                },
                {
                  key: 'toggle_field_1',
                  value: false,
                  type: CustomFieldTypes.TOGGLE,
                },
              ],
            },
          },
        ] as ConfigurationPatchRequest['templates'],
      });
    });

    it('should remove custom fields from templates', async () => {
      const customFieldsConfiguration = [
        {
          key: 'text_field_1',
          type: CustomFieldTypes.TEXT,
          label: 'Text field 1',
          required: true,
        },
        {
          key: 'toggle_field_1',
          label: '#2',
          type: CustomFieldTypes.TOGGLE,
          required: false,
        },
        {
          key: 'number_field_1',
          label: 'Number field 1',
          type: CustomFieldTypes.NUMBER,
          required: false,
        },
      ];

      const templates = [
        {
          key: 'test_template_2',
          name: 'Second test template',
          description: 'This is a second test template',
          caseFields: {
            title: 'Case with sample template 2',
            description: 'case desc',
            severity: CaseSeverity.LOW,
            category: null,
            tags: ['sample-4'],
            assignees: [],
            customFields: [
              {
                key: 'text_field_1',
                type: CustomFieldTypes.TEXT,
                value: 'this is a text field value',
              },
              {
                key: 'toggle_field_1',
                value: true,
                type: CustomFieldTypes.TOGGLE,
              },
              {
                key: 'number_field_1',
                value: 123,
                type: CustomFieldTypes.NUMBER,
              },
            ],
            connector: {
              id: 'none',
              name: 'My Connector',
              type: ConnectorTypes.none,
              fields: null,
            },
          },
        },
      ];

      const configuration = await createConfiguration(supertest, {
        ...getConfigurationRequest(),
        customFields: customFieldsConfiguration as ConfigurationPatchRequest['customFields'],
      });

      // delete custom fields
      const newConfiguration = await updateConfiguration(supertest, configuration.id, {
        version: configuration.version,
        customFields: [],
        templates: templates as ConfigurationPatchRequest['templates'],
      });

      const data = removeServerGeneratedPropertiesFromSavedObject(newConfiguration);
      expect(data).to.eql({
        ...getConfigurationOutput(true),
        customFields: [],
        templates: [
          { ...templates[0], caseFields: { ...templates[0].caseFields, customFields: [] } },
        ],
      });
    });

    describe('validation', () => {
      it('should not patch a configuration with unsupported connector type', async () => {
        const configuration = await createConfiguration(supertest);
        await updateConfiguration(
          supertest,
          configuration.id,
          // @ts-expect-error
          getConfigurationRequest({ type: '.unsupported' }),
          400
        );
      });

      it('should not patch a configuration with unsupported connector fields', async () => {
        const configuration = await createConfiguration(supertest);
        await updateConfiguration(
          supertest,
          configuration.id,
          // @ts-expect-error
          getConfigurationRequest({ type: '.jira', fields: { unsupported: 'value' } }),
          400
        );
      });

      it('should handle patch request when there is no configuration', async () => {
        const error = await updateConfiguration(
          supertest,
          'not-exist',
          { closure_type: 'close-by-pushing', version: 'no-version' },
          404
        );

        expect(error).to.eql({
          error: 'Not Found',
          message: 'Saved object [cases-configure/not-exist] not found',
          statusCode: 404,
        });
      });

      it('should handle patch request when versions are different', async () => {
        const configuration = await createConfiguration(supertest);
        const error = await updateConfiguration(
          supertest,
          configuration.id,
          { closure_type: 'close-by-pushing', version: 'no-version' },
          409
        );

        expect(error).to.eql({
          error: 'Conflict',
          message:
            'This configuration has been updated. Please refresh before saving additional updates.',
          statusCode: 409,
        });
      });

      it('should not allow to change the owner of the configuration', async () => {
        const configuration = await createConfiguration(supertest);
        await updateConfiguration(
          supertest,
          configuration.id,
          // @ts-expect-error
          { owner: 'observabilityFixture', version: configuration.version },
          400
        );
      });

      it('should not allow excess attributes', async () => {
        const configuration = await createConfiguration(supertest);
        await updateConfiguration(
          supertest,
          configuration.id,
          // @ts-expect-error
          { notExist: 'not-exist', version: configuration.version },
          400
        );
      });

      it('should not allow patching the type of a custom field', async () => {
        const configuration = await createConfiguration(
          supertest,
          getConfigurationRequest({
            overrides: {
              customFields: [
                {
                  key: 'wrong_type_key',
                  label: 'text',
                  type: CustomFieldTypes.TEXT,
                  required: false,
                },
              ],
            },
          })
        );

        await updateConfiguration(
          supertest,
          configuration.id,
          {
            version: configuration.version,
            customFields: [
              {
                key: 'wrong_type_key',
                label: '#1',
                type: CustomFieldTypes.TOGGLE,
                required: false,
              },
            ],
          },
          400
        );
      });

      it('should not patch a configuration with duplicated custom field keys', async () => {
        const configuration = await createConfiguration(supertest);
        await updateConfiguration(
          supertest,
          configuration.id,
          {
            version: configuration.version,
            customFields: [
              {
                key: 'triplicated_key',
                label: '#1',
                type: CustomFieldTypes.TEXT,
                required: false,
              },
              {
                key: 'triplicated_key',
                label: '#2',
                type: CustomFieldTypes.TOGGLE,
                required: false,
              },
              {
                key: 'triplicated_key',
                label: '#2',
                type: CustomFieldTypes.TOGGLE,
                required: false,
              },
            ],
          },
          400
        );
      });

      it('should not patch a configuration with duplicated template keys', async () => {
        const configuration = await createConfiguration(supertest);
        await updateConfiguration(
          supertest,
          configuration.id,
          {
            version: configuration.version,
            templates: [
              {
                key: 'test_template_1',
                name: 'First test template',
                description: 'This is a first test template',
                caseFields: null,
              },
              {
                key: 'test_template_1',
                name: 'Third test template',
                description: 'This is a third test template',
                caseFields: {
                  title: 'Case with sample template 3',
                  tags: ['sample-3'],
                },
              },
            ] as ConfigurationPatchRequest['templates'],
          },
          400
        );
      });
    });

    describe('rbac', () => {
      it('User: security solution only - should update a configuration', async () => {
        const configuration = await createConfiguration(
          supertestWithoutAuth,
          getConfigurationRequest(),
          200,
          {
            user: secOnly,
            space: 'space1',
          }
        );

        const newConfiguration = await updateConfiguration(
          supertestWithoutAuth,
          configuration.id,
          {
            closure_type: 'close-by-pushing',
            version: configuration.version,
          },
          200,
          {
            user: secOnly,
            space: 'space1',
          }
        );

        expect(newConfiguration.owner).to.eql('securitySolutionFixture');
      });

      it('User: security solution only - should get a 403 and not a 400 for invalid settings of a configuration of a different owner', async () => {
        const configuration = await createConfiguration(
          supertestWithoutAuth,
          { ...getConfigurationRequest(), owner: 'observabilityFixture' },
          200,
          {
            user: superUser,
            space: 'space1',
          }
        );

        await updateConfiguration(
          supertestWithoutAuth,
          configuration.id,
          {
            version: configuration.version,
            observableTypeSettings: [{ key: 'unknown-type' }],
          },
          403,
          {
            user: secOnly,
            space: 'space1',
          }
        );
      });

      it('User: security solution only - should NOT update a configuration of different owner', async () => {
        const configuration = await createConfiguration(
          supertestWithoutAuth,
          { ...getConfigurationRequest(), owner: 'observabilityFixture' },
          200,
          {
            user: superUser,
            space: 'space1',
          }
        );

        await updateConfiguration(
          supertestWithoutAuth,
          configuration.id,
          {
            closure_type: 'close-by-pushing',
            version: configuration.version,
          },
          403,
          {
            user: secOnly,
            space: 'space1',
          }
        );
      });

      for (const user of [globalRead, secOnlyRead, obsOnlyRead, obsSecRead, noKibanaPrivileges]) {
        it(`User ${
          user.username
        } with role(s) ${user.roles.join()} - should NOT update a configuration`, async () => {
          const configuration = await createConfiguration(
            supertestWithoutAuth,
            getConfigurationRequest(),
            200,
            {
              user: superUser,
              space: 'space1',
            }
          );

          await updateConfiguration(
            supertestWithoutAuth,
            configuration.id,
            {
              closure_type: 'close-by-pushing',
              version: configuration.version,
            },
            403,
            {
              user,
              space: 'space1',
            }
          );
        });
      }

      it('should NOT update a configuration in a space with no permissions', async () => {
        const configuration = await createConfiguration(
          supertestWithoutAuth,
          { ...getConfigurationRequest(), owner: 'securitySolutionFixture' },
          200,
          {
            user: superUser,
            space: 'space2',
          }
        );

        await updateConfiguration(
          supertestWithoutAuth,
          configuration.id,
          {
            closure_type: 'close-by-pushing',
            version: configuration.version,
          },
          403,
          {
            user: secOnly,
            space: 'space2',
          }
        );
      });

      it('should NOT update a configuration created in space2 by making a request to space1', async () => {
        const configuration = await createConfiguration(
          supertestWithoutAuth,
          { ...getConfigurationRequest(), owner: 'securitySolutionFixture' },
          200,
          {
            user: superUser,
            space: 'space2',
          }
        );

        await updateConfiguration(
          supertestWithoutAuth,
          configuration.id,
          {
            closure_type: 'close-by-pushing',
            version: configuration.version,
          },
          404,
          {
            user: secOnly,
            space: 'space1',
          }
        );
      });
    });
  });
};
