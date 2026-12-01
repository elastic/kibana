/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse, stringify } from 'yaml';
import type { WorkflowYaml } from '@kbn/workflows';
import { computeScheduleFingerprint } from '@kbn/workflows/server';

import {
  applyFieldUpdates,
  applyYamlUpdate,
  getTriggerTypesFromDefinition,
  keepEnabledUnlessDeclared,
  prepareWorkflowDocumentFromYaml,
  workflowYamlDeclaresTopLevelEnabled,
} from './workflow_prepare';
import { getStepExposure, getWorkflowZodSchema } from '../../../common/schema';
import type { WorkflowProperties } from '../../storage/workflow_storage';

jest.mock('../../../common/schema', () => ({
  ...jest.requireActual('../../../common/schema'),
  getStepExposure: jest.fn(() => 'open'),
}));

describe('getTriggerTypesFromDefinition', () => {
  it('returns empty array for null definition', () => {
    expect(getTriggerTypesFromDefinition(null)).toEqual([]);
  });

  it('returns empty array for undefined definition', () => {
    expect(getTriggerTypesFromDefinition(undefined)).toEqual([]);
  });

  it('returns empty array for definition with no triggers', () => {
    expect(getTriggerTypesFromDefinition({ triggers: [] } as unknown as WorkflowYaml)).toEqual([]);
  });

  it('extracts trigger type ids from definition', () => {
    const definition = {
      triggers: [{ type: 'manual' }, { type: 'scheduled' }, { type: 'cases.updated' }],
    } as unknown as WorkflowYaml;
    expect(getTriggerTypesFromDefinition(definition)).toEqual([
      'manual',
      'scheduled',
      'cases.updated',
    ]);
  });

  it('filters out null and non-string trigger types', () => {
    const definition = {
      triggers: [{ type: 'manual' }, { type: null }, { type: 123 }, {}],
    } as unknown as WorkflowYaml;
    expect(getTriggerTypesFromDefinition(definition)).toEqual(['manual']);
  });
});

describe('workflowYamlDeclaresTopLevelEnabled', () => {
  it('returns true when YAML contains enabled: true', () => {
    expect(workflowYamlDeclaresTopLevelEnabled('name: Test\nenabled: true')).toBe(true);
  });

  it('returns true when YAML contains enabled: false', () => {
    expect(workflowYamlDeclaresTopLevelEnabled('name: Test\nenabled: false')).toBe(true);
  });

  it('returns false when YAML does not contain enabled', () => {
    expect(workflowYamlDeclaresTopLevelEnabled('name: Test\ndescription: A workflow')).toBe(false);
  });

  it('returns false for malformed YAML', async () => {
    expect(workflowYamlDeclaresTopLevelEnabled('{{{')).toBe(false);
  });

  it('returns false for empty string', () => {
    expect(workflowYamlDeclaresTopLevelEnabled('')).toBe(false);
  });
});

describe('applyFieldUpdates', () => {
  const baseSource: WorkflowProperties = {
    name: 'Original',
    description: 'Original description',
    enabled: true,
    tags: ['original'],
    triggerTypes: ['manual'],
    yaml: 'name: Original\nenabled: true\ndescription: Original description',
    definition: null,
    createdBy: 'user1',
    lastUpdatedBy: 'user1',
    spaceId: 'default',
    valid: true,
    deleted_at: null,
    created_at: '2024-01-01T00:00:00.000Z',
    updated_at: '2024-01-01T00:00:00.000Z',
  };

  it('returns empty patch when no fields are provided', () => {
    const { patch, validationErrors } = applyFieldUpdates({}, baseSource);
    expect(patch).toEqual({});
    expect(validationErrors).toEqual([]);
  });

  it('patches name and synchronizes YAML', () => {
    const { patch } = applyFieldUpdates({ name: 'New Name' }, baseSource);
    expect(patch.name).toBe('New Name');
    expect(patch.yaml).toBeDefined();
  });

  it('patches description', () => {
    const { patch } = applyFieldUpdates({ description: 'New desc' }, baseSource);
    expect(patch.description).toBe('New desc');
  });

  it('patches tags', () => {
    const { patch } = applyFieldUpdates({ tags: ['a', 'b'] }, baseSource);
    expect(patch.tags).toEqual(['a', 'b']);
  });

  it.each([{ tags: ['action'] }, { tags: [] }, { tags: ['action', 'new-delegation-tag'] }])(
    'synchronizes field-only tags with YAML and the definition: %j',
    ({ tags }) => {
      const definition = {
        name: 'Original',
        enabled: true,
        version: '1',
        triggers: [{ type: 'manual' }],
        steps: [],
        tags: ['action', 'auto-approvable'],
      } satisfies WorkflowYaml;
      const source = {
        ...baseSource,
        definition,
        tags: definition.tags,
        yaml: stringify(definition),
      };
      const { patch } = applyFieldUpdates({ tags }, source);
      const updated = { ...source, ...patch };
      expect(updated.tags).toEqual(tags);
      expect(parse(updated.yaml).tags).toEqual(tags);
      expect(updated.definition).toEqual({ ...definition, tags });
      expect(source.definition.tags).toEqual(['action', 'auto-approvable']);
    }
  );

  it('preserves both tags and enabled when updating them together', () => {
    const definition: WorkflowYaml = {
      name: 'Original',
      enabled: true,
      version: '1',
      triggers: [{ type: 'manual' }],
      steps: [],
      tags: ['auto-approvable'],
    };
    const { patch } = applyFieldUpdates(
      { tags: [], enabled: false },
      { ...baseSource, definition, yaml: stringify(definition) }
    );
    expect(patch.definition).toEqual({ ...definition, tags: [], enabled: false });
  });

  it('does not create a definition when updating tags on an invalid workflow', () => {
    const { patch } = applyFieldUpdates({ tags: [] }, baseSource);
    expect(patch.tags).toEqual([]);
    expect(patch).not.toHaveProperty('definition');
  });

  it('allows disabling a workflow and syncs definition.enabled', () => {
    const sourceWithDef = {
      ...baseSource,
      definition: { name: 'Original', enabled: true, version: '1' } as WorkflowYaml,
    };
    const { patch } = applyFieldUpdates({ enabled: false }, sourceWithDef);
    expect(patch.enabled).toBe(false);
    expect(patch.definition).toBeDefined();
    expect(patch.definition?.enabled).toBe(false);
    // other definition fields must be preserved
    expect(patch.definition?.name).toBe('Original');
  });

  it('allows enabling a workflow only if it has a definition, and syncs definition.enabled', () => {
    const sourceWithDefinition = {
      ...baseSource,
      enabled: false,
      definition: { name: 'Original', enabled: false, version: '1' } as WorkflowYaml,
    };
    const { patch, validationErrors } = applyFieldUpdates({ enabled: true }, sourceWithDefinition);
    expect(patch.enabled).toBe(true);
    expect(patch.definition).toBeDefined();
    expect(patch.definition?.enabled).toBe(true);
    expect(validationErrors).toEqual([]);
  });

  it('does not set definition in patch when definition is null', () => {
    const { patch } = applyFieldUpdates({ enabled: false }, baseSource); // baseSource has definition: null
    expect(patch.enabled).toBe(false);
    expect(patch.definition).toBeUndefined();
  });

  it('surfaces a validation error and does not rewrite YAML when enabling a workflow without a definition', () => {
    const sourceWithoutDef = { ...baseSource, enabled: false, definition: null };
    const { patch, validationErrors } = applyFieldUpdates({ enabled: true }, sourceWithoutDef);
    expect(patch.enabled).toBeUndefined();
    expect(patch.yaml).toBeUndefined();
    expect(validationErrors).toEqual([
      'Cannot enable a workflow without a valid definition. Provide valid YAML first.',
    ]);
  });

  it('does not update YAML when source has no yaml', () => {
    const sourceNoYaml = { ...baseSource, yaml: '' };
    const { patch } = applyFieldUpdates({ name: 'New' }, sourceNoYaml);
    expect(patch.name).toBe('New');
    expect(patch.yaml).toBeUndefined();
  });
});

describe('applyYamlUpdate', () => {
  it.each([
    [
      '{ freq: WEEKLY, interval: 1, tzid: UTC }',
      'WEEKLY frequency requires at least one byweekday value',
    ],
    ['{ freq: DAILY, interval: 1, tzid: UTC, bymonthday: [1] }', 'bymonthday'],
  ])('retains an invalid schedule %s as an editable draft', async (rrule, error) => {
    const workflowYaml = [
      'version: "1"',
      'name: Scheduled draft',
      'enabled: true',
      'triggers:',
      '  - type: scheduled',
      '    with:',
      `      rrule: ${rrule}`,
      'steps:',
      '  - name: log',
      '    type: console',
      '    with: { message: hello }',
    ].join('\n');

    const result = await applyYamlUpdate({
      workflowYaml,
      zodSchema: getWorkflowZodSchema({}),
      triggerDefinitions: [],
      isManaged: false,
    });

    expect(result.validationErrors).toEqual([expect.stringContaining(error)]);
    expect(result.updatedDataPatch).toMatchObject({
      valid: false,
      enabled: false,
      definition: null,
    });
  });

  const failingSchema = {
    parse: () => {
      throw new Error('invalid');
    },
    safeParse: () => ({ success: false, error: { issues: [] } }),
  } as any;

  it('coerces definition to null (not undefined) on the invalid branch so full-replace index does not drop the field', async () => {
    const result = await applyYamlUpdate({
      isManaged: false,
      workflowYaml: 'not: valid: yaml:',
      zodSchema: failingSchema,
      triggerDefinitions: [],
    });
    expect(result.updatedDataPatch).toHaveProperty('definition', null);
    // Guard the specific regression: `undefined` would be silently dropped by JSON.stringify.
    expect(result.updatedDataPatch.definition).not.toBeUndefined();
    expect(result.updatedDataPatch.enabled).toBe(false);
    expect(result.updatedDataPatch.valid).toBe(false);
    expect(result.updatedDataPatch.triggerTypes).toEqual([]);
  });

  it('surfaces validation errors when the renamed YAML still fails schema validation', async () => {
    const zodSchema = getWorkflowZodSchema({});
    const invalidYamlWithName = [
      'version: "1"',
      'name: Renamed Invalid Workflow',
      'triggers:',
      '  - type: manual',
      'steps:',
      '  - name: step1',
      '    type: nonexistent_connector_type_xyz',
      '    with:',
      '      message: hello',
    ].join('\n');

    const result = await applyYamlUpdate({
      isManaged: false,
      workflowYaml: invalidYamlWithName,
      zodSchema,
      triggerDefinitions: [],
    });

    expect(result.validationErrors.length).toBeGreaterThan(0);
  });

  it('recovers tags from YAML that has valid tags but fails schema validation', async () => {
    const zodSchema = getWorkflowZodSchema({});
    const invalidYamlWithTags = [
      'version: "1"',
      'name: Tagged Invalid Workflow',
      'tags:',
      '  - alpha',
      '  - beta',
      'triggers:',
      '  - type: manual',
      'steps:',
      '  - name: step1',
      '    type: nonexistent_connector_type_xyz',
      '    with:',
      '      message: hello',
    ].join('\n');

    const result = await applyYamlUpdate({
      isManaged: false,
      workflowYaml: invalidYamlWithTags,
      zodSchema,
      triggerDefinitions: [],
    });

    expect(result.updatedDataPatch.tags).toEqual(['alpha', 'beta']);
    expect(result.updatedDataPatch.valid).toBe(false);
  });

  it('recovers name/description from YAML that has a valid title but fails schema validation', async () => {
    const zodSchema = getWorkflowZodSchema({});
    const invalidYamlWithName = [
      'version: "1"',
      'name: Multi-Source IOC Enrichment and Tiered Response',
      'description: Check an IOC against six threat-intel sources in parallel, aggregate the risk, then route to a tiered response.',
      'triggers:',
      '  - type: manual',
      'steps:',
      '  - name: step1',
      '    type: nonexistent_connector_type_xyz',
      '    with:',
      '      message: hello',
    ].join('\n');

    const result = await applyYamlUpdate({
      isManaged: false,
      workflowYaml: invalidYamlWithName,
      zodSchema,
      triggerDefinitions: [],
    });

    expect(result.updatedDataPatch.name).toBe('Multi-Source IOC Enrichment and Tiered Response');
    expect(result.updatedDataPatch.description).toBe(
      'Check an IOC against six threat-intel sources in parallel, aggregate the risk, then route to a tiered response.'
    );
    expect(result.updatedDataPatch.valid).toBe(false);
    expect(result.updatedDataPatch.definition).toBeNull();
  });

  it('omits name/description from the patch when invalid YAML has no title, so the stored name is preserved', async () => {
    const zodSchema = getWorkflowZodSchema({});
    const invalidYamlWithoutName = [
      'version: "1"',
      'triggers:',
      '  - type: manual',
      'steps:',
      '  - name: step1',
      '    type: nonexistent_connector_type_xyz',
      '    with:',
      '      message: hello',
    ].join('\n');

    const result = await applyYamlUpdate({
      isManaged: false,
      workflowYaml: invalidYamlWithoutName,
      zodSchema,
      triggerDefinitions: [],
    });

    expect(result.updatedDataPatch).not.toHaveProperty('name');
    expect(result.updatedDataPatch).not.toHaveProperty('description');
    expect(result.updatedDataPatch).not.toHaveProperty('tags');
  });

  it('logs kibana.request fetcher on YAML updates', async () => {
    const zodSchema = getWorkflowZodSchema({});
    const logger = { warn: jest.fn() } as unknown as import('@kbn/logging').Logger;
    const yaml = [
      "version: '1'",
      'name: kibana-fetcher',
      'enabled: true',
      'triggers:',
      '  - type: manual',
      'steps:',
      '  - name: status',
      '    type: kibana.request',
      '    with:',
      '      method: GET',
      '      path: /api/status',
      '      fetcher:',
      '        skip_ssl_verification: true',
    ].join('\n');

    await applyYamlUpdate({
      isManaged: false,
      workflowYaml: yaml,
      zodSchema,
      triggerDefinitions: [],
      logger,
      workflowId: 'wf-1',
    });

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('fetcher'),
      expect.objectContaining({
        labels: expect.objectContaining({ workflow_id: 'wf-1', step_names: 'status' }),
      })
    );
  });
});

describe('keepEnabledUnlessDeclared', () => {
  const zodSchema = getWorkflowZodSchema({});
  const workflowYaml = (enabledLine?: string) =>
    [
      'version: "1"',
      'name: Alert context',
      ...(enabledLine ? [enabledLine] : []),
      'triggers:',
      '  - type: manual',
      'steps:',
      '  - name: log',
      '    type: console',
      '    with:',
      '      message: hello',
    ].join('\n');
  const prepare = async (yaml: string, enabled: boolean) =>
    keepEnabledUnlessDeclared(
      yaml,
      await applyYamlUpdate({
        isManaged: false,
        workflowYaml: yaml,
        zodSchema,
        triggerDefinitions: [],
      }),
      enabled
    );

  it('keeps the current enabled state when the YAML does not set one', async () => {
    const patch = await prepare(workflowYaml(), false);

    expect(patch.enabled).toBe(false);
    expect(patch.definition?.enabled).toBe(false);
  });

  it('uses the enabled state the YAML declares', async () => {
    const patch = await prepare(workflowYaml('enabled: true'), false);

    expect(patch.enabled).toBe(true);
    expect(patch.definition?.enabled).toBe(true);
  });

  it('leaves invalid YAML stored as disabled', async () => {
    const patch = await prepare('name: Broken\nsteps: oops', true);

    expect(patch).toMatchObject({ valid: false, enabled: false, definition: null });
  });
});

describe('prepareWorkflowDocumentFromYaml', () => {
  const now = new Date('2024-01-01T00:00:00.000Z');

  it('recovers name/description from YAML that has a valid title but fails schema validation', async () => {
    const zodSchema = getWorkflowZodSchema({});
    const invalidYamlWithName = [
      'version: "1"',
      'name: Multi-Source IOC Enrichment and Tiered Response',
      'description: Check an IOC against six threat-intel sources in parallel, aggregate the risk, then route to a tiered response.',
      'triggers:',
      '  - type: manual',
      'steps:',
      '  - name: step1',
      '    type: nonexistent_connector_type_xyz',
      '    with:',
      '      message: hello',
    ].join('\n');

    const result = await prepareWorkflowDocumentFromYaml({
      isManaged: false,
      yaml: invalidYamlWithName,
      zodSchema,
      authenticatedUser: 'user1',
      now,
      spaceId: 'default',
    });

    expect(result.workflowData.name).toBe('Multi-Source IOC Enrichment and Tiered Response');
    expect(result.workflowData.description).toBe(
      'Check an IOC against six threat-intel sources in parallel, aggregate the risk, then route to a tiered response.'
    );
    expect(result.workflowData.valid).toBe(false);
    expect(result.workflowData.definition).toBeNull();
  });

  it.each([
    '{ freq: WEEKLY, interval: 1, tzid: UTC }',
    '{ freq: DAILY, interval: 1, tzid: UTC, bymonthday: [1] }',
  ])('stores an invalid schedule %s as an editable draft', async (rrule) => {
    const yaml = [
      'version: "1"',
      'name: Scheduled draft',
      'enabled: true',
      'triggers:',
      '  - type: scheduled',
      '    with:',
      `      rrule: ${rrule}`,
      'steps:',
      '  - name: log',
      '    type: console',
      '    with: { message: hello }',
    ].join('\n');

    const { workflowData } = await prepareWorkflowDocumentFromYaml({
      isManaged: false,
      yaml,
      zodSchema: getWorkflowZodSchema({}),
      authenticatedUser: 'user1',
      now,
      spaceId: 'default',
    });

    // Disabled and invalid, so nothing is scheduled, with the yaml kept so it can be fixed.
    expect(workflowData).toMatchObject({
      name: 'Scheduled draft',
      valid: false,
      enabled: false,
      definition: null,
      yaml,
    });
    expect(workflowData.scheduledRevision).toEqual(expect.any(String));
  });

  it('binds a new document to a fresh revision and to the yaml it was saved with', async () => {
    const yaml = ['version: "1"', 'name: Bound', 'triggers:', '  - type: manual', 'steps: []'].join(
      '\n'
    );
    const prepare = () =>
      prepareWorkflowDocumentFromYaml({
        isManaged: false,
        yaml,
        zodSchema: getWorkflowZodSchema({}),
        authenticatedUser: 'user1',
        now,
        spaceId: 'default',
      });

    const [first, second] = await Promise.all([prepare(), prepare()]);

    expect(first.workflowData.scheduledDefinitionHash).toBe(computeScheduleFingerprint(yaml));
    expect(first.workflowData.scheduledRevision).toEqual(expect.any(String));
    expect(first.workflowData.scheduledRevision).not.toBe(second.workflowData.scheduledRevision);
  });

  it('falls back to "Untitled workflow" when invalid YAML has no name', async () => {
    const zodSchema = getWorkflowZodSchema({});
    const invalidYamlWithoutName = [
      'version: "1"',
      'triggers:',
      '  - type: manual',
      'steps:',
      '  - name: step1',
      '    type: nonexistent_connector_type_xyz',
      '    with:',
      '      message: hello',
    ].join('\n');

    const result = await prepareWorkflowDocumentFromYaml({
      isManaged: false,
      yaml: invalidYamlWithoutName,
      zodSchema,
      authenticatedUser: 'user1',
      now,
      spaceId: 'default',
    });

    expect(result.workflowData.name).toBe('Untitled workflow');
    expect(result.workflowData.description).toBeUndefined();
    expect(result.workflowData.tags).toEqual([]);
  });

  it('recovers tags from YAML that has valid tags but fails schema validation', async () => {
    const zodSchema = getWorkflowZodSchema({});
    const invalidYamlWithTags = [
      'version: "1"',
      'name: Tagged Invalid Workflow',
      'tags:',
      '  - alpha',
      '  - beta',
      'triggers:',
      '  - type: manual',
      'steps:',
      '  - name: step1',
      '    type: nonexistent_connector_type_xyz',
      '    with:',
      '      message: hello',
    ].join('\n');

    const result = await prepareWorkflowDocumentFromYaml({
      isManaged: false,
      yaml: invalidYamlWithTags,
      zodSchema,
      authenticatedUser: 'user1',
      now,
      spaceId: 'default',
    });

    expect(result.workflowData.tags).toEqual(['alpha', 'beta']);
    expect(result.workflowData.valid).toBe(false);
  });

  it('uses nameFallback when the YAML root cannot carry a name (e.g. cloning invalid YAML)', async () => {
    const zodSchema = getWorkflowZodSchema({});

    // A scalar root has no `name` key to extract, so without the fallback this would
    // collapse to "Untitled workflow".
    const result = await prepareWorkflowDocumentFromYaml({
      isManaged: false,
      yaml: 'not-a-workflow',
      zodSchema,
      authenticatedUser: 'user1',
      now,
      spaceId: 'default',
      nameFallback: 'Original Copy',
    });

    expect(result.workflowData.name).toBe('Original Copy');
    expect(result.workflowData.valid).toBe(false);
  });

  it('prefers the YAML-embedded name over nameFallback', async () => {
    const zodSchema = getWorkflowZodSchema({});

    const result = await prepareWorkflowDocumentFromYaml({
      isManaged: false,
      yaml: 'name: From YAML\ndescription: still broken',
      zodSchema,
      authenticatedUser: 'user1',
      now,
      spaceId: 'default',
      nameFallback: 'Fallback Name',
    });

    expect(result.workflowData.name).toBe('From YAML');
  });

  it('assigns a workflowUid when the caller does not pass one', async () => {
    const zodSchema = getWorkflowZodSchema({});

    const result = await prepareWorkflowDocumentFromYaml({
      isManaged: false,
      yaml: 'name: New document\nenabled: true',
      zodSchema,
      authenticatedUser: 'user1',
      now,
      spaceId: 'default',
    });

    expect(result.workflowData.workflowUid).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );
  });

  it('preserves a caller-supplied workflowUid', async () => {
    const zodSchema = getWorkflowZodSchema({});

    const result = await prepareWorkflowDocumentFromYaml({
      isManaged: false,
      yaml: 'name: Existing document\nenabled: true',
      zodSchema,
      authenticatedUser: 'user1',
      now,
      spaceId: 'default',
      workflowUid: 'uid-kept',
    });

    expect(result.workflowData.workflowUid).toBe('uid-kept');
  });

  it('logs once when kibana YAML still includes fetcher', async () => {
    const zodSchema = getWorkflowZodSchema({});
    const logger = { warn: jest.fn() } as unknown as import('@kbn/logging').Logger;
    const yaml = [
      "version: '1'",
      'name: kibana-fetcher',
      'enabled: true',
      'triggers:',
      '  - type: manual',
      'steps:',
      '  - name: status',
      '    type: kibana.request',
      '    with:',
      '      method: GET',
      '      path: /api/status',
      '      fetcher:',
      '        skip_ssl_verification: true',
    ].join('\n');

    await prepareWorkflowDocumentFromYaml({
      isManaged: false,
      yaml,
      zodSchema,
      authenticatedUser: 'user1',
      now,
      spaceId: 'default',
      logger,
    });

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('fetcher'),
      expect.objectContaining({
        tags: expect.arrayContaining(['deprecated']),
        labels: expect.objectContaining({ step_names: 'status' }),
      })
    );
  });

  it('logs generated kibana.* fetcher', async () => {
    const zodSchema = getWorkflowZodSchema({});
    const logger = { warn: jest.fn() } as unknown as import('@kbn/logging').Logger;
    const yaml = [
      "version: '1'",
      'name: kibana-generated-fetcher',
      'enabled: true',
      'triggers:',
      '  - type: manual',
      'steps:',
      '  - name: get-case',
      '    type: kibana.getCase',
      '    with:',
      '      caseId: test-case',
      '      fetcher:',
      '        skip_ssl_verification: true',
    ].join('\n');

    await prepareWorkflowDocumentFromYaml({
      isManaged: false,
      yaml,
      zodSchema,
      authenticatedUser: 'user1',
      now,
      spaceId: 'default',
      logger,
    });

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('fetcher'),
      expect.objectContaining({
        labels: expect.objectContaining({ step_names: 'get-case' }),
      })
    );
  });
});

describe('managed-only steps on save', () => {
  const zodSchema = getWorkflowZodSchema({});
  const now = new Date('2024-01-01T00:00:00.000Z');
  const yaml = [
    'name: Uses a managed-only step',
    'enabled: true',
    'triggers:',
    '  - type: manual',
    'steps:',
    '  - name: log',
    '    type: console',
    '    with:',
    '      message: hello',
  ].join('\n');

  beforeEach(() => {
    jest
      .mocked(getStepExposure)
      .mockImplementation((stepType: string) => (stepType === 'console' ? 'managed_only' : 'open'));
  });

  afterEach(() => {
    jest.mocked(getStepExposure).mockImplementation(() => 'open');
  });

  it('stores a workflow that is not managed as invalid and disabled', async () => {
    const { workflowData } = await prepareWorkflowDocumentFromYaml({
      yaml,
      zodSchema,
      authenticatedUser: 'user1',
      now,
      spaceId: 'default',
      isManaged: false,
    });

    expect(workflowData.valid).toBe(false);
    expect(workflowData.enabled).toBe(false);
    expect(workflowData.definition).toBeNull();
  });

  it('stores a managed workflow as valid', async () => {
    const { workflowData } = await prepareWorkflowDocumentFromYaml({
      yaml,
      zodSchema,
      authenticatedUser: 'user1',
      now,
      spaceId: 'default',
      isManaged: true,
    });

    expect(workflowData.valid).toBe(true);
    expect(workflowData.enabled).toBe(true);
    expect(workflowData.definition).not.toBeNull();
  });

  it('turns off a workflow that is not managed when its YAML is updated, and reports why', async () => {
    const { updatedDataPatch, validationErrors } = await applyYamlUpdate({
      workflowYaml: yaml,
      zodSchema,
      triggerDefinitions: [],
      isManaged: false,
    });

    expect(updatedDataPatch).toMatchObject({ valid: false, enabled: false, definition: null });
    expect(validationErrors).toEqual([
      'Step type "console" is an internal step and can\'t be used in custom workflows.',
    ]);
  });

  it('keeps a managed workflow valid when its YAML is updated', async () => {
    const { updatedDataPatch, validationErrors } = await applyYamlUpdate({
      workflowYaml: yaml,
      zodSchema,
      triggerDefinitions: [],
      isManaged: true,
    });

    expect(updatedDataPatch).toMatchObject({ valid: true, enabled: true });
    expect(validationErrors).toEqual([]);
  });
});
