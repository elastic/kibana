/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Mock } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { UseFormReturn } from 'react-hook-form';
import { useTemplateFormSync } from './use_template_form_sync';
import { CASE_EXTENDED_FIELDS } from '../../../common/constants';

const mockSetFieldValue = vi.fn();
const mockUpdateFieldValues = vi.fn();
const mockUseFormContext = vi.fn(() => ({
  setFieldValue: mockSetFieldValue,
  updateFieldValues: mockUpdateFieldValues,
}));
const mockUseFormData = vi.fn();

vi.mock('@kbn/es-ui-shared-plugin/static/forms/hook_form_lib', () => {
  const mockedModule = {
    useFormContext: () => mockUseFormContext(),
    useFormData: (...args: unknown[]) => mockUseFormData(...args),
  };
  return { ...mockedModule, default: mockedModule };
});

const mockUseGetTemplate = vi.fn();
vi.mock('../templates_v2/hooks/use_get_template', () => {
  const mockedModule = {
    useGetTemplate: (...args: unknown[]) => mockUseGetTemplate(...args),
  };
  return { ...mockedModule, default: mockedModule };
});

const mockUseGetFieldDefinitions = vi.fn();
vi.mock('../field_library/hooks/use_get_field_definitions', () => {
  const mockedModule = {
    useGetFieldDefinitions: (...args: unknown[]) => mockUseGetFieldDefinitions(...args),
  };
  return { ...mockedModule, default: mockedModule };
});

const mockUseGetSupportedActionConnectors = vi.fn();
vi.mock('../../containers/configure/use_get_supported_action_connectors', () => {
  const mockedModule = {
    useGetSupportedActionConnectors: () => mockUseGetSupportedActionConnectors(),
  };
  return { ...mockedModule, default: mockedModule };
});

const mockUseGetAllCaseConfigurations = vi.fn();
vi.mock('../../containers/configure/use_get_all_case_configurations', () => {
  const mockedModule = {
    useGetAllCaseConfigurations: () => mockUseGetAllCaseConfigurations(),
  };
  return { ...mockedModule, default: mockedModule };
});

const jiraConnector = { id: 'jira-1', actionTypeId: '.jira', name: 'My Jira' };

const mockTemplate = {
  templateId: 'template-1',
  templateVersion: 1,
  definition: {
    name: 'My Template',
    description: 'A description',
    tags: ['security', 'network'],
    severity: 'high',
    category: 'general',
    assignees: [{ uid: 'analyst-1' }],
    fields: [],
  },
};

const mockTemplateWithExtendedFields = {
  templateId: 'template-2',
  templateVersion: 1,
  definition: {
    name: 'Template with Fields',
    description: 'Has extended fields',
    tags: [],
    severity: 'low',
    category: null,
    fields: [
      {
        name: 'summary',
        type: 'keyword',
        control: 'INPUT_TEXT',
        metadata: { default: 'Default summary' },
      },
      {
        name: 'effort',
        type: 'integer',
        control: 'INPUT_NUMBER',
        metadata: { default: 42 },
      },
      {
        name: 'priority',
        type: 'keyword',
        control: 'SELECT_BASIC',
        metadata: { default: 'high', options: ['low', 'medium', 'high'] },
      },
      {
        name: 'notes',
        type: 'keyword',
        control: 'TEXTAREA',
      },
    ],
  },
};

const mockTemplateWithTopLevelDefaults = {
  templateId: 'template-3',
  templateVersion: 1,
  definition: {
    name: 'Top-level title',
    description: 'Top-level description',
    tags: ['ops'],
    severity: 'medium',
    category: 'triage',
    assignees: [{ uid: 'analyst-top' }],
    fields: [],
  },
};

const createInnerFormMock = (): UseFormReturn => {
  return {
    reset: vi.fn(),
    setValue: vi.fn(),
    watch: vi.fn(),
    getValues: vi.fn(),
  } as unknown as UseFormReturn;
};

describe('useTemplateFormSync', () => {
  let innerForm: UseFormReturn;

  beforeEach(() => {
    vi.clearAllMocks();
    innerForm = createInnerFormMock();
    mockUseGetFieldDefinitions.mockReturnValue({
      data: { fieldDefinitions: [] },
      isLoading: false,
    });
    mockUseGetSupportedActionConnectors.mockReturnValue({ data: [], isLoading: false });
    // Empty configs fall back to initialConfiguration.extractObservables === true.
    mockUseGetAllCaseConfigurations.mockReturnValue({ data: [], isLoading: false });
  });

  it('returns the template and loading state', () => {
    mockUseFormData.mockReturnValue([{ templateId: 'template-1' }]);
    mockUseGetTemplate.mockReturnValue({ data: mockTemplate, isLoading: false });

    const { result } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

    expect(result.current.template).toEqual(mockTemplate);
    expect(result.current.isLoading).toBe(false);
  });

  it('populates form fields when a template loads', () => {
    mockUseFormData.mockReturnValue([{ templateId: 'template-1' }]);
    mockUseGetTemplate.mockReturnValue({ data: mockTemplate, isLoading: false });

    renderHook(() => useTemplateFormSync(innerForm, new Set()));

    expect(mockSetFieldValue).toHaveBeenCalledWith('title', 'My Template');
    expect(mockSetFieldValue).toHaveBeenCalledWith('description', 'A description');
    expect(mockSetFieldValue).toHaveBeenCalledWith('tags', ['security', 'network']);
    expect(mockSetFieldValue).toHaveBeenCalledWith('severity', 'high');
    expect(mockSetFieldValue).toHaveBeenCalledWith('category', 'general');
    expect(mockSetFieldValue).toHaveBeenCalledWith('assignees', [{ uid: 'analyst-1' }]);
  });

  it('populates form fields from top-level definition defaults', () => {
    mockUseFormData.mockReturnValue([{ templateId: 'template-3' }]);
    mockUseGetTemplate.mockReturnValue({
      data: mockTemplateWithTopLevelDefaults,
      isLoading: false,
    });

    renderHook(() => useTemplateFormSync(innerForm, new Set()));

    expect(mockSetFieldValue).toHaveBeenCalledWith('title', 'Top-level title');
    expect(mockSetFieldValue).toHaveBeenCalledWith('description', 'Top-level description');
    expect(mockSetFieldValue).toHaveBeenCalledWith('tags', ['ops']);
    expect(mockSetFieldValue).toHaveBeenCalledWith('severity', 'medium');
    expect(mockSetFieldValue).toHaveBeenCalledWith('category', 'triage');
    expect(mockSetFieldValue).toHaveBeenCalledWith('assignees', [{ uid: 'analyst-top' }]);
  });

  it('resets parent form fields when templateId is cleared after a template was applied', () => {
    mockUseFormData.mockReturnValue([{ templateId: 'template-1' }]);
    mockUseGetTemplate.mockReturnValue({ data: mockTemplate, isLoading: false });

    const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

    mockSetFieldValue.mockClear();
    (innerForm.reset as Mock).mockClear();

    mockUseFormData.mockReturnValue([{ templateId: '' }]);
    mockUseGetTemplate.mockReturnValue({ data: undefined, isLoading: false });

    rerender();

    expect(mockSetFieldValue).toHaveBeenCalledWith('description', '');
    expect(mockSetFieldValue).toHaveBeenCalledWith('tags', []);
    expect(mockSetFieldValue).toHaveBeenCalledWith('severity', 'low');
    expect(mockSetFieldValue).toHaveBeenCalledWith('category', null);
    expect(mockSetFieldValue).toHaveBeenCalledWith('assignees', []);
    expect(innerForm.reset).toHaveBeenCalledWith({ [CASE_EXTENDED_FIELDS]: {} });
  });

  it('does not reset fields when templateId was never set', () => {
    mockUseFormData.mockReturnValue([{ templateId: '' }]);
    mockUseGetTemplate.mockReturnValue({ data: undefined, isLoading: false });

    renderHook(() => useTemplateFormSync(innerForm, new Set()));

    expect(mockSetFieldValue).not.toHaveBeenCalled();
    expect(innerForm.reset).not.toHaveBeenCalled();
  });

  it('does not re-apply the same template and version', () => {
    mockUseFormData.mockReturnValue([{ templateId: 'template-1' }]);
    mockUseGetTemplate.mockReturnValue({ data: mockTemplate, isLoading: false });

    const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

    const firstCallCount = mockSetFieldValue.mock.calls.length;
    rerender();

    expect(mockSetFieldValue.mock.calls.length).toBe(firstCallCount);
  });

  it('re-applies when the template version changes', () => {
    mockUseFormData.mockReturnValue([{ templateId: 'template-1' }]);
    mockUseGetTemplate.mockReturnValue({ data: mockTemplate, isLoading: false });

    const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

    mockSetFieldValue.mockClear();
    const updatedTemplate = { ...mockTemplate, templateVersion: 2 };
    mockUseGetTemplate.mockReturnValue({ data: updatedTemplate, isLoading: false });

    rerender();

    expect(mockSetFieldValue).toHaveBeenCalledWith('title', 'My Template');
  });

  it('skips fields that are empty or undefined in the definition', () => {
    const partialTemplate = {
      ...mockTemplate,
      definition: {
        name: 'Partial',
        fields: [],
      },
    };

    mockUseFormData.mockReturnValue([{ templateId: 'template-1' }]);
    mockUseGetTemplate.mockReturnValue({ data: partialTemplate, isLoading: false });

    renderHook(() => useTemplateFormSync(innerForm, new Set()));

    expect(mockSetFieldValue).toHaveBeenCalledWith('title', 'Partial');
    expect(mockSetFieldValue).not.toHaveBeenCalledWith('description', expect.anything());
    expect(mockSetFieldValue).not.toHaveBeenCalledWith('tags', expect.anything());
    expect(mockSetFieldValue).not.toHaveBeenCalledWith('severity', expect.anything());
    expect(mockSetFieldValue).not.toHaveBeenCalledWith('category', expect.anything());
  });

  it('skips null case-default scalars so a "no default" template never pushes null into the form', () => {
    // Case-default scalars are nullable and seeded as `null` in the editor, so a saved template can
    // carry `severity: null` etc. Those must NOT be written to the create-case form (null is invalid
    // for the severity enum).
    const nullDefaultsTemplate = {
      templateId: 'template-1',
      templateVersion: 1,
      definition: {
        name: 'Null defaults',
        description: null,
        severity: null,
        category: null,
        tags: [],
        assignees: [],
        fields: [],
      },
    };

    mockUseFormData.mockReturnValue([{ templateId: 'template-1' }]);
    mockUseGetTemplate.mockReturnValue({ data: nullDefaultsTemplate, isLoading: false });

    renderHook(() => useTemplateFormSync(innerForm, new Set()));

    expect(mockSetFieldValue).toHaveBeenCalledWith('title', 'Null defaults');
    expect(mockSetFieldValue).not.toHaveBeenCalledWith('severity', null);
    expect(mockSetFieldValue).not.toHaveBeenCalledWith('description', null);
    expect(mockSetFieldValue).not.toHaveBeenCalledWith('category', null);
  });

  it('does not apply when template.templateId does not match current templateId', () => {
    mockUseFormData.mockReturnValue([{ templateId: 'template-2' }]);
    mockUseGetTemplate.mockReturnValue({ data: mockTemplate, isLoading: false });

    renderHook(() => useTemplateFormSync(innerForm, new Set()));

    expect(mockSetFieldValue).not.toHaveBeenCalled();
    expect(innerForm.reset).not.toHaveBeenCalled();
  });

  it('returns isLoading true when the template is loading', () => {
    mockUseFormData.mockReturnValue([{ templateId: 'template-1' }]);
    mockUseGetTemplate.mockReturnValue({ data: undefined, isLoading: true });

    const { result } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

    expect(result.current.isLoading).toBe(true);
    expect(result.current.template).toBeUndefined();
  });

  describe('globalFieldKeys preservation', () => {
    const GLOBAL_KEY = 'incident_type_as_keyword';
    const GLOBAL_VALUE = 'outage';

    it('preserves global field values when template is deselected', () => {
      mockUseFormData.mockReturnValue([{ templateId: 'template-1' }]);
      mockUseGetTemplate.mockReturnValue({ data: mockTemplate, isLoading: false });
      // Seed a current global field value in the inner form
      (innerForm.getValues as Mock).mockReturnValue({
        [CASE_EXTENDED_FIELDS]: { [GLOBAL_KEY]: GLOBAL_VALUE },
      });

      const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set([GLOBAL_KEY])));

      (innerForm.reset as Mock).mockClear();
      mockUseFormData.mockReturnValue([{ templateId: '' }]);
      mockUseGetTemplate.mockReturnValue({ data: undefined, isLoading: false });

      rerender();

      expect(innerForm.reset).toHaveBeenCalledWith({
        [CASE_EXTENDED_FIELDS]: { [GLOBAL_KEY]: GLOBAL_VALUE },
      });
    });

    it('preserves global field values when switching between templates', () => {
      mockUseFormData.mockReturnValue([{ templateId: 'template-2' }]);
      mockUseGetTemplate.mockReturnValue({
        data: mockTemplateWithExtendedFields,
        isLoading: false,
      });
      // Seed a current global field value in the inner form
      (innerForm.getValues as Mock).mockReturnValue({
        [CASE_EXTENDED_FIELDS]: { [GLOBAL_KEY]: GLOBAL_VALUE },
      });

      const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set([GLOBAL_KEY])));

      (innerForm.reset as Mock).mockClear();

      const differentTemplate = {
        templateId: 'template-3',
        templateVersion: 1,
        definition: {
          name: 'Different Template',
          fields: [
            {
              name: 'other_field',
              type: 'keyword',
              control: 'INPUT_TEXT',
              metadata: { default: 'other value' },
            },
          ],
        },
      };
      mockUseFormData.mockReturnValue([{ templateId: 'template-3' }]);
      mockUseGetTemplate.mockReturnValue({ data: differentTemplate, isLoading: false });

      rerender();

      expect(innerForm.reset).toHaveBeenCalledWith({
        [CASE_EXTENDED_FIELDS]: {
          [GLOBAL_KEY]: GLOBAL_VALUE,
          other_field_as_keyword: 'other value',
        },
      });
    });

    it('does NOT preserve keys absent from globalFieldKeys when deselecting template', () => {
      mockUseFormData.mockReturnValue([{ templateId: 'template-1' }]);
      mockUseGetTemplate.mockReturnValue({ data: mockTemplate, isLoading: false });
      (innerForm.getValues as Mock).mockReturnValue({
        [CASE_EXTENDED_FIELDS]: { [GLOBAL_KEY]: GLOBAL_VALUE, template_only_key: 'drop me' },
      });

      const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set([GLOBAL_KEY])));

      (innerForm.reset as Mock).mockClear();
      mockUseFormData.mockReturnValue([{ templateId: '' }]);
      mockUseGetTemplate.mockReturnValue({ data: undefined, isLoading: false });

      rerender();

      const resetCall = (innerForm.reset as Mock).mock.calls[0][0];
      expect(resetCall[CASE_EXTENDED_FIELDS]).toHaveProperty(GLOBAL_KEY, GLOBAL_VALUE);
      expect(resetCall[CASE_EXTENDED_FIELDS]).not.toHaveProperty('template_only_key');
    });

    it('preserved global value wins over template default when the same key appears in both', () => {
      // The template has a field with the same key as the global field and provides its own default.
      // After { ...nextExtended, ...preserved }, the already-set global value must win so that
      // switching templates does not silently overwrite the user's (or global-default's) value.
      const SHARED_KEY = 'priority_as_keyword';
      const templateWithSharedField = {
        templateId: 'template-shared',
        templateVersion: 1,
        definition: {
          name: 'Shared Field Template',
          fields: [
            {
              name: 'priority',
              type: 'keyword',
              control: 'INPUT_TEXT',
              metadata: { default: 'from-template' },
            },
          ],
        },
      };

      mockUseFormData.mockReturnValue([{ templateId: 'template-shared' }]);
      mockUseGetTemplate.mockReturnValue({ data: templateWithSharedField, isLoading: false });
      (innerForm.getValues as Mock).mockReturnValue({
        [CASE_EXTENDED_FIELDS]: { [SHARED_KEY]: 'from-global' },
      });

      renderHook(() => useTemplateFormSync(innerForm, new Set([SHARED_KEY])));

      const resetCall = (innerForm.reset as Mock).mock.calls[0][0];
      // Preserved global value must win over the template's 'from-template' default.
      expect(resetCall[CASE_EXTENDED_FIELDS]).toHaveProperty(SHARED_KEY, 'from-global');
    });
  });

  describe('extended fields', () => {
    it('applies default values for extended fields into the inner form when template has fields', () => {
      mockUseFormData.mockReturnValue([{ templateId: 'template-2' }]);
      mockUseGetTemplate.mockReturnValue({
        data: mockTemplateWithExtendedFields,
        isLoading: false,
      });

      renderHook(() => useTemplateFormSync(innerForm, new Set()));

      expect(innerForm.reset).toHaveBeenCalledWith({
        [CASE_EXTENDED_FIELDS]: {
          summary_as_keyword: 'Default summary',
          effort_as_integer: '42',
          priority_as_keyword: 'high',
          notes_as_keyword: '',
        },
      });
    });

    it('clears extended fields in the inner form when template is deselected', () => {
      mockUseFormData.mockReturnValue([{ templateId: 'template-2' }]);
      mockUseGetTemplate.mockReturnValue({
        data: mockTemplateWithExtendedFields,
        isLoading: false,
      });

      const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

      (innerForm.reset as Mock).mockClear();
      mockUseFormData.mockReturnValue([{ templateId: '' }]);
      mockUseGetTemplate.mockReturnValue({ data: undefined, isLoading: false });

      rerender();

      expect(innerForm.reset).toHaveBeenCalledWith({ [CASE_EXTENDED_FIELDS]: {} });
    });

    it('does not touch the inner form if no template was previously applied', () => {
      mockUseFormData.mockReturnValue([{ templateId: '' }]);
      mockUseGetTemplate.mockReturnValue({ data: undefined, isLoading: false });

      renderHook(() => useTemplateFormSync(innerForm, new Set()));

      expect(innerForm.reset).not.toHaveBeenCalled();
    });

    it('handles switching between templates with different fields', () => {
      mockUseFormData.mockReturnValue([{ templateId: 'template-2' }]);
      mockUseGetTemplate.mockReturnValue({
        data: mockTemplateWithExtendedFields,
        isLoading: false,
      });

      const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

      (innerForm.reset as Mock).mockClear();

      const differentTemplate = {
        templateId: 'template-3',
        templateVersion: 1,
        definition: {
          name: 'Different Template',
          fields: [
            {
              name: 'other_field',
              type: 'keyword',
              control: 'INPUT_TEXT',
              metadata: { default: 'other value' },
            },
          ],
        },
      };

      mockUseFormData.mockReturnValue([{ templateId: 'template-3' }]);
      mockUseGetTemplate.mockReturnValue({ data: differentTemplate, isLoading: false });

      rerender();

      expect(innerForm.reset).toHaveBeenCalledWith({
        [CASE_EXTENDED_FIELDS]: { other_field_as_keyword: 'other value' },
      });
    });

    it('converts numeric default values to strings', () => {
      const templateWithNumericDefaults = {
        templateId: 'template-numeric',
        templateVersion: 1,
        definition: {
          name: 'Numeric Template',
          fields: [
            {
              name: 'count',
              type: 'integer',
              control: 'INPUT_NUMBER',
              metadata: { default: 0 },
            },
            {
              name: 'score',
              type: 'float',
              control: 'INPUT_NUMBER',
              metadata: { default: 3.14 },
            },
          ],
        },
      };

      mockUseFormData.mockReturnValue([{ templateId: 'template-numeric' }]);
      mockUseGetTemplate.mockReturnValue({ data: templateWithNumericDefaults, isLoading: false });

      renderHook(() => useTemplateFormSync(innerForm, new Set()));

      expect(innerForm.reset).toHaveBeenCalledWith({
        [CASE_EXTENDED_FIELDS]: {
          count_as_integer: '0',
          score_as_float: '3.14',
        },
      });
    });

    it('does not write extended fields when template has no fields array', () => {
      const templateWithoutFields = {
        templateId: 'template-no-fields',
        templateVersion: 1,
        definition: {
          name: 'No Fields Template',
        },
      };

      mockUseFormData.mockReturnValue([{ templateId: 'template-no-fields' }]);
      mockUseGetTemplate.mockReturnValue({ data: templateWithoutFields, isLoading: false });

      renderHook(() => useTemplateFormSync(innerForm, new Set()));

      // reset is still called once with empty extended fields slice
      expect(innerForm.reset).toHaveBeenCalledWith({ [CASE_EXTENDED_FIELDS]: {} });
    });
  });

  describe('field definitions loading guard', () => {
    it('does not apply extended field defaults while field defs are loading', () => {
      mockUseFormData.mockReturnValue([{ templateId: 'template-2' }]);
      mockUseGetTemplate.mockReturnValue({
        data: mockTemplateWithExtendedFields,
        isLoading: false,
      });
      mockUseGetFieldDefinitions.mockReturnValue({ data: undefined, isLoading: true });

      renderHook(() => useTemplateFormSync(innerForm, new Set()));

      expect(innerForm.reset).not.toHaveBeenCalled();
    });

    it('applies extended field defaults once field defs finish loading', () => {
      mockUseFormData.mockReturnValue([{ templateId: 'template-2' }]);
      mockUseGetTemplate.mockReturnValue({
        data: mockTemplateWithExtendedFields,
        isLoading: false,
      });
      mockUseGetFieldDefinitions.mockReturnValue({ data: undefined, isLoading: true });

      const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

      mockUseGetFieldDefinitions.mockReturnValue({
        data: { fieldDefinitions: [] },
        isLoading: false,
      });

      rerender();

      expect(innerForm.reset).toHaveBeenCalledWith({
        [CASE_EXTENDED_FIELDS]: {
          summary_as_keyword: 'Default summary',
          effort_as_integer: '42',
          priority_as_keyword: 'high',
          notes_as_keyword: '',
        },
      });
    });
  });

  describe('$ref field resolution', () => {
    const templateWithRef = {
      templateId: 'template-ref',
      templateVersion: 1,
      owner: 'securitySolution',
      definition: {
        name: 'Ref Template',
        fields: [{ $ref: 'my_field', name: undefined }],
      },
    };

    it('resolves $ref fields from the library and applies their defaults', () => {
      const libraryField = {
        name: 'my_field',
        owner: 'securitySolution',
        fieldDefinitionId: 'fd-1',
        definition:
          'name: my_field\ncontrol: INPUT_TEXT\ntype: keyword\nmetadata:\n  default: lib_default\n',
      };

      mockUseFormData.mockReturnValue([{ templateId: 'template-ref' }]);
      mockUseGetTemplate.mockReturnValue({ data: templateWithRef, isLoading: false });
      mockUseGetFieldDefinitions.mockReturnValue({
        data: { fieldDefinitions: [libraryField] },
        isLoading: false,
      });

      renderHook(() => useTemplateFormSync(innerForm, new Set()));

      expect(innerForm.reset).toHaveBeenCalledWith({
        [CASE_EXTENDED_FIELDS]: { my_field_as_keyword: 'lib_default' },
      });
    });

    it('silently skips $ref entries with an unknown name', () => {
      mockUseFormData.mockReturnValue([{ templateId: 'template-ref' }]);
      mockUseGetTemplate.mockReturnValue({ data: templateWithRef, isLoading: false });
      mockUseGetFieldDefinitions.mockReturnValue({
        data: { fieldDefinitions: [] },
        isLoading: false,
      });

      renderHook(() => useTemplateFormSync(innerForm, new Set()));

      expect(innerForm.reset).toHaveBeenCalledWith({ [CASE_EXTENDED_FIELDS]: {} });
    });

    it('uses the override name when $ref entry has a name property', () => {
      const libraryField = {
        name: 'my_field',
        owner: 'securitySolution',
        fieldDefinitionId: 'fd-1',
        definition:
          'name: my_field\ncontrol: INPUT_TEXT\ntype: keyword\nmetadata:\n  default: lib_default\n',
      };
      const templateWithNamedRef = {
        templateId: 'template-named-ref',
        templateVersion: 1,
        owner: 'securitySolution',
        definition: {
          name: 'Named Ref Template',
          fields: [{ $ref: 'my_field', name: 'overridden_name' }],
        },
      };

      mockUseFormData.mockReturnValue([{ templateId: 'template-named-ref' }]);
      mockUseGetTemplate.mockReturnValue({ data: templateWithNamedRef, isLoading: false });
      mockUseGetFieldDefinitions.mockReturnValue({
        data: { fieldDefinitions: [libraryField] },
        isLoading: false,
      });

      renderHook(() => useTemplateFormSync(innerForm, new Set()));

      expect(innerForm.reset).toHaveBeenCalledWith({
        [CASE_EXTENDED_FIELDS]: { overridden_name_as_keyword: 'lib_default' },
      });
    });

    describe('legacy-visible linked definition exclusion', () => {
      const linkedLibraryField = {
        name: 'my_field',
        owner: 'securitySolution',
        fieldDefinitionId: 'fd-1',
        legacyKey: 'cf_my_field',
        definition:
          'name: my_field\ncontrol: INPUT_TEXT\ntype: keyword\nmetadata:\n  default: lib_default\n',
      };
      const templateWithRefAndInline = {
        templateId: 'template-ref',
        templateVersion: 1,
        owner: 'securitySolution',
        definition: {
          name: 'Migrated Template',
          fields: [
            { $ref: 'my_field', name: undefined },
            {
              name: 'summary',
              type: 'keyword',
              control: 'INPUT_TEXT',
              metadata: { default: 'Default summary' },
            },
          ],
        },
      };

      it('does not write defaults for a $ref to an excluded (legacy-visible) definition', () => {
        // REGRESSION (the bug this guards): the migrated template's $ref default was written into
        // the inner extended_fields form even when the legacy custom-field input for the same
        // linked field was visible — submitting two values for one logical field, which the
        // server rejects as a dual-input conflict.
        mockUseFormData.mockReturnValue([{ templateId: 'template-ref' }]);
        mockUseGetTemplate.mockReturnValue({ data: templateWithRefAndInline, isLoading: false });
        mockUseGetFieldDefinitions.mockReturnValue({
          data: { fieldDefinitions: [linkedLibraryField] },
          isLoading: false,
        });

        renderHook(() => useTemplateFormSync(innerForm, new Set(), new Set(['my_field'])));

        expect(innerForm.reset).toHaveBeenCalledWith({
          [CASE_EXTENDED_FIELDS]: { summary_as_keyword: 'Default summary' },
        });
      });

      it('keeps an inline template field whose name matches an excluded definition', () => {
        // Exclusion is by definition identity ($ref target), not by name coincidence: an inline
        // template-local field is not the linked library field and must keep working.
        const templateWithInlineNameCollision = {
          templateId: 'template-inline',
          templateVersion: 1,
          owner: 'securitySolution',
          definition: {
            name: 'Inline Collision Template',
            fields: [
              {
                name: 'my_field',
                type: 'keyword',
                control: 'INPUT_TEXT',
                metadata: { default: 'inline_default' },
              },
            ],
          },
        };
        mockUseFormData.mockReturnValue([{ templateId: 'template-inline' }]);
        mockUseGetTemplate.mockReturnValue({
          data: templateWithInlineNameCollision,
          isLoading: false,
        });
        mockUseGetFieldDefinitions.mockReturnValue({
          data: { fieldDefinitions: [linkedLibraryField] },
          isLoading: false,
        });

        renderHook(() => useTemplateFormSync(innerForm, new Set(), new Set(['my_field'])));

        expect(innerForm.reset).toHaveBeenCalledWith({
          [CASE_EXTENDED_FIELDS]: { my_field_as_keyword: 'inline_default' },
        });
      });

      it('re-syncs the same template when the exclusion set changes (legacy visibility flip)', () => {
        // The forced-on legacy switch can resolve after the template was applied (configuration
        // loads asynchronously). The exclusion set is part of the applied-template identity, so
        // the flip must re-run the sync and drop the now-excluded default from the form.
        mockUseFormData.mockReturnValue([{ templateId: 'template-ref' }]);
        mockUseGetTemplate.mockReturnValue({ data: templateWithRefAndInline, isLoading: false });
        mockUseGetFieldDefinitions.mockReturnValue({
          data: { fieldDefinitions: [linkedLibraryField] },
          isLoading: false,
        });

        const { rerender } = renderHook(
          ({ excluded }: { excluded: ReadonlySet<string> }) =>
            useTemplateFormSync(innerForm, new Set(), excluded),
          { initialProps: { excluded: new Set<string>() as ReadonlySet<string> } }
        );

        expect(innerForm.reset).toHaveBeenLastCalledWith({
          [CASE_EXTENDED_FIELDS]: {
            my_field_as_keyword: 'lib_default',
            summary_as_keyword: 'Default summary',
          },
        });

        rerender({ excluded: new Set(['my_field']) });

        expect(innerForm.reset).toHaveBeenLastCalledWith({
          [CASE_EXTENDED_FIELDS]: { summary_as_keyword: 'Default summary' },
        });
      });
    });
  });

  describe('connector', () => {
    const templateWithJiraConnector = {
      templateId: 'template-connector',
      templateVersion: 1,
      definition: {
        name: 'Connector Template',
        fields: [],
        connector: {
          type: '.jira',
          id: 'jira-1',
          fields: { issueType: '10001', priority: 'High', parent: null },
        },
      },
    };

    it('pre-selects the connector and pre-fills its fields when the id resolves', () => {
      mockUseFormData.mockReturnValue([{ templateId: 'template-connector' }]);
      mockUseGetTemplate.mockReturnValue({ data: templateWithJiraConnector, isLoading: false });
      mockUseGetSupportedActionConnectors.mockReturnValue({
        data: [jiraConnector],
        isLoading: false,
      });

      renderHook(() => useTemplateFormSync(innerForm, new Set()));

      // Applied via updateFieldValues so the nested connector inputs (which remount on connector
      // change and initialize from the form default) pick up the template's values.
      expect(mockUpdateFieldValues).toHaveBeenCalledWith(
        {
          connectorId: 'jira-1',
          fields: {
            issueType: '10001',
            priority: 'High',
            parent: null,
          },
        },
        // deserializer skipped: values are already in form shape (the deserializer expects a
        // `connector` object and would throw on `connector.id`).
        { runDeserializer: false }
      );
    });

    it('falls back to the .none connector when the connector id no longer exists', () => {
      mockUseFormData.mockReturnValue([{ templateId: 'template-connector' }]);
      mockUseGetTemplate.mockReturnValue({ data: templateWithJiraConnector, isLoading: false });
      // No connectors available -> id cannot be resolved.
      mockUseGetSupportedActionConnectors.mockReturnValue({ data: [], isLoading: false });

      renderHook(() => useTemplateFormSync(innerForm, new Set()));

      // Reset via updateFieldValues so both the live fields and the form default-value object are
      // cleared (a plain setFieldValue would leave a previously-applied connector in the default).
      expect(mockUpdateFieldValues).toHaveBeenCalledWith(
        { connectorId: 'none', fields: null },
        { runDeserializer: false }
      );
    });

    it('falls back to the .none connector when the id resolves but the type differs', () => {
      mockUseFormData.mockReturnValue([{ templateId: 'template-connector' }]);
      mockUseGetTemplate.mockReturnValue({ data: templateWithJiraConnector, isLoading: false });
      // Same id, different connector type (e.g. deleted and the id re-used by another connector).
      mockUseGetSupportedActionConnectors.mockReturnValue({
        data: [{ id: 'jira-1', actionTypeId: '.servicenow', name: 'SN' }],
        isLoading: false,
      });

      renderHook(() => useTemplateFormSync(innerForm, new Set()));

      expect(mockUpdateFieldValues).toHaveBeenCalledWith(
        { connectorId: 'none', fields: null },
        { runDeserializer: false }
      );
    });

    it('does not apply the connector until supported connectors finish loading', () => {
      mockUseFormData.mockReturnValue([{ templateId: 'template-connector' }]);
      mockUseGetTemplate.mockReturnValue({ data: templateWithJiraConnector, isLoading: false });
      mockUseGetSupportedActionConnectors.mockReturnValue({ data: undefined, isLoading: true });

      const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

      expect(mockUpdateFieldValues).not.toHaveBeenCalled();

      // Once connectors load, the connector is applied.
      mockUseGetSupportedActionConnectors.mockReturnValue({
        data: [jiraConnector],
        isLoading: false,
      });
      rerender();

      expect(mockUpdateFieldValues).toHaveBeenCalledWith(
        expect.objectContaining({ connectorId: 'jira-1' }),
        { runDeserializer: false }
      );
    });

    it('reverts the connector to .none when a connector-bearing template is cleared', () => {
      mockUseFormData.mockReturnValue([{ templateId: 'template-connector' }]);
      mockUseGetTemplate.mockReturnValue({ data: templateWithJiraConnector, isLoading: false });
      mockUseGetSupportedActionConnectors.mockReturnValue({
        data: [jiraConnector],
        isLoading: false,
      });

      const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

      mockSetFieldValue.mockClear();
      mockUpdateFieldValues.mockClear();
      mockUseFormData.mockReturnValue([{ templateId: '' }]);
      mockUseGetTemplate.mockReturnValue({ data: undefined, isLoading: false });

      rerender();

      expect(mockUpdateFieldValues).toHaveBeenCalledWith(
        { connectorId: 'none', fields: null },
        { runDeserializer: false }
      );
    });

    it('reverts the connector to .none when switching to a template that declares no connector', () => {
      // Direct A -> B switch: templateId goes straight from A's id to B's id (never through '').
      mockUseFormData.mockReturnValue([{ templateId: 'template-connector' }]);
      mockUseGetTemplate.mockReturnValue({ data: templateWithJiraConnector, isLoading: false });
      mockUseGetSupportedActionConnectors.mockReturnValue({
        data: [jiraConnector],
        isLoading: false,
      });

      const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

      mockSetFieldValue.mockClear();
      mockUpdateFieldValues.mockClear();
      mockUseFormData.mockReturnValue([{ templateId: 'template-plain' }]);
      mockUseGetTemplate.mockReturnValue({
        data: {
          templateId: 'template-plain',
          templateVersion: 1,
          definition: { name: 'B', fields: [] },
        },
        isLoading: false,
      });

      rerender();

      expect(mockUpdateFieldValues).toHaveBeenCalledWith(
        { connectorId: 'none', fields: null },
        { runDeserializer: false }
      );
    });

    it('does not touch the connector when a cleared template never set one', () => {
      // mockTemplate has no connector block.
      mockUseFormData.mockReturnValue([{ templateId: 'template-1' }]);
      mockUseGetTemplate.mockReturnValue({ data: mockTemplate, isLoading: false });

      const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

      mockSetFieldValue.mockClear();
      mockUseFormData.mockReturnValue([{ templateId: '' }]);
      mockUseGetTemplate.mockReturnValue({ data: undefined, isLoading: false });

      rerender();

      expect(mockSetFieldValue).not.toHaveBeenCalledWith('connectorId', expect.anything());
      expect(mockSetFieldValue).not.toHaveBeenCalledWith('fields', expect.anything());
    });
  });

  describe('settings', () => {
    const templateWithSettings = {
      templateId: 'template-settings',
      templateVersion: 1,
      definition: {
        name: 'Settings Template',
        fields: [],
        settings: { syncAlerts: false, extractObservables: true },
      },
    };

    it('applies syncAlerts and extractObservables from the template', () => {
      mockUseFormData.mockReturnValue([{ templateId: 'template-settings' }]);
      mockUseGetTemplate.mockReturnValue({ data: templateWithSettings, isLoading: false });

      renderHook(() => useTemplateFormSync(innerForm, new Set()));

      expect(mockSetFieldValue).toHaveBeenCalledWith('syncAlerts', false);
      expect(mockSetFieldValue).toHaveBeenCalledWith('extractObservables', true);
    });

    it('resets settings keys the template omits to their defaults (a declared block is authoritative)', () => {
      mockUseFormData.mockReturnValue([{ templateId: 'template-settings' }]);
      mockUseGetTemplate.mockReturnValue({
        data: {
          templateId: 'template-settings',
          templateVersion: 1,
          definition: { name: 'S', fields: [], settings: { syncAlerts: false } },
        },
        isLoading: false,
      });

      renderHook(() => useTemplateFormSync(innerForm, new Set()));

      expect(mockSetFieldValue).toHaveBeenCalledWith('syncAlerts', false);
      // extractObservables omitted by the template inherits the space default; no owner → false.
      expect(mockSetFieldValue).toHaveBeenCalledWith('extractObservables', false);
    });

    it('reverts settings to space defaults when a settings-bearing template is cleared', () => {
      mockUseFormData.mockReturnValue([{ templateId: 'template-settings' }]);
      mockUseGetTemplate.mockReturnValue({ data: templateWithSettings, isLoading: false });

      const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

      mockSetFieldValue.mockClear();
      mockUseFormData.mockReturnValue([{ templateId: '' }]);
      mockUseGetTemplate.mockReturnValue({ data: undefined, isLoading: false });

      rerender();

      expect(mockSetFieldValue).toHaveBeenCalledWith('syncAlerts', false);
      // No owner → initialConfiguration → false.
      expect(mockSetFieldValue).toHaveBeenCalledWith('extractObservables', false);
    });

    it('reverts extractObservables to the case owner space default when clearing a template', () => {
      // Space config is false for the case owner. Clearing must not fall back to
      // initialConfiguration.true via a missing template.owner.
      mockUseGetAllCaseConfigurations.mockReturnValue({
        data: [
          {
            id: 'cfg-1',
            owner: 'securitySolution',
            extractObservables: false,
            closureType: 'close-by-user',
            connector: { fields: null, id: 'none', name: 'none', type: '.none' },
            customFields: [],
            templates: [],
            mappings: [],
            version: '1',
            observableTypes: [],
          },
        ],
        isLoading: false,
      });
      mockUseFormData.mockReturnValue([
        { templateId: 'template-settings', owner: 'securitySolution' },
      ]);
      mockUseGetTemplate.mockReturnValue({ data: templateWithSettings, isLoading: false });

      const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

      mockSetFieldValue.mockClear();
      mockUseFormData.mockReturnValue([{ templateId: '', owner: 'securitySolution' }]);
      mockUseGetTemplate.mockReturnValue({ data: undefined, isLoading: false });

      rerender();

      expect(mockSetFieldValue).toHaveBeenCalledWith('syncAlerts', false);
      expect(mockSetFieldValue).toHaveBeenCalledWith('extractObservables', false);
    });

    it('applies the correct extractObservables once configs finish loading after the template', () => {
      // Production flow: template loads while configurations are still fetching (isLoading: true).
      // The key must not be committed until configs resolve so the real space default is used.
      const loadedConfig = {
        id: 'cfg-1',
        owner: 'securitySolution',
        extractObservables: false,
        closureType: 'close-by-user',
        connector: { fields: null, id: 'none', name: 'none', type: '.none' },
        customFields: [],
        templates: [],
        mappings: [],
        version: '1',
        observableTypes: [],
      };
      mockUseFormData.mockReturnValue([
        { templateId: 'template-partial', owner: 'securitySolution' },
      ]);
      mockUseGetTemplate.mockReturnValue({
        data: {
          templateId: 'template-partial',
          templateVersion: 1,
          definition: { name: 'Partial', fields: [], settings: { syncAlerts: false } },
        },
        isLoading: false,
      });
      // Configs still fetching — guard blocks key commit.
      mockUseGetAllCaseConfigurations.mockReturnValue({ data: [], isLoading: true });

      const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

      mockSetFieldValue.mockClear();

      // Configs resolve with false — guard now passes, settings are applied with correct value.
      mockUseGetAllCaseConfigurations.mockReturnValue({
        data: [loadedConfig],
        isLoading: false,
      });

      rerender();

      expect(mockSetFieldValue).toHaveBeenCalledWith('syncAlerts', false);
      expect(mockSetFieldValue).toHaveBeenCalledWith('extractObservables', false);
    });

    it('does not reapply standard template fields when only the space config changes after template is committed', () => {
      // If the user has already had the template applied (key committed with configs loaded),
      // a later space-config change must not reset title/description/tags/etc — those edits
      // belong to the user. extractObservables is not re-synced either, because
      // spaceExtractObservables is no longer in the committed key.
      mockUseFormData.mockReturnValue([
        { templateId: 'template-partial', owner: 'securitySolution' },
      ]);
      mockUseGetTemplate.mockReturnValue({
        data: {
          templateId: 'template-partial',
          templateVersion: 1,
          definition: { name: 'Partial', fields: [], settings: { syncAlerts: false } },
        },
        isLoading: false,
      });
      // Configs already loaded when template is applied — key is committed immediately.
      mockUseGetAllCaseConfigurations.mockReturnValue({ data: [], isLoading: false });

      const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

      // Key is now committed. Simulate the user editing the title, then the space config changing.
      mockSetFieldValue.mockClear();
      mockUseGetAllCaseConfigurations.mockReturnValue({
        data: [
          {
            id: 'cfg-1',
            owner: 'securitySolution',
            extractObservables: false,
            closureType: 'close-by-user',
            connector: { fields: null, id: 'none', name: 'none', type: '.none' },
            customFields: [],
            templates: [],
            mappings: [],
            version: '1',
            observableTypes: [],
          },
        ],
        isLoading: false,
      });

      rerender();

      // The committed key is unchanged — the effect returns early.
      expect(mockSetFieldValue).not.toHaveBeenCalledWith('title', expect.anything());
      expect(mockSetFieldValue).not.toHaveBeenCalledWith('extractObservables', expect.anything());
    });

    it('reverts extractObservables to the space default when switching to a template that declares no settings', () => {
      // Direct A -> B switch: templateId goes straight from A's id to B's id (never through '').
      mockUseFormData.mockReturnValue([{ templateId: 'template-settings' }]);
      mockUseGetTemplate.mockReturnValue({ data: templateWithSettings, isLoading: false });

      const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

      mockSetFieldValue.mockClear();
      mockUseFormData.mockReturnValue([{ templateId: 'template-plain' }]);
      mockUseGetTemplate.mockReturnValue({
        data: {
          templateId: 'template-plain',
          templateVersion: 1,
          definition: { name: 'B', fields: [] },
        },
        isLoading: false,
      });

      rerender();

      expect(mockSetFieldValue).toHaveBeenCalledWith('syncAlerts', false);
      // No owner in form data → initialConfiguration → false.
      expect(mockSetFieldValue).toHaveBeenCalledWith('extractObservables', false);
    });

    it('forces extractObservables to false for a blocked owner when the template omits the key', () => {
      // Observability owner has observables disabled. A template that declares only `syncAlerts`
      // must not fall through to the space default (true) — it must stay false.
      mockUseFormData.mockReturnValue([{ templateId: 'template-obs', owner: 'observability' }]);
      mockUseGetTemplate.mockReturnValue({
        data: {
          templateId: 'template-obs',
          templateVersion: 1,
          definition: { name: 'Obs', fields: [], settings: { syncAlerts: false } },
        },
        isLoading: false,
      });

      renderHook(() => useTemplateFormSync(innerForm, new Set()));

      expect(mockSetFieldValue).toHaveBeenCalledWith('syncAlerts', false);
      expect(mockSetFieldValue).toHaveBeenCalledWith('extractObservables', false);
    });

    it('forces extractObservables to false for the Stack owner when the space configuration is true', () => {
      // Stack cannot store true. A stored space value of true must not reach the form when the
      // template omits the key, or the server would receive an explicit true.
      mockUseGetAllCaseConfigurations.mockReturnValue({
        data: [
          {
            id: 'cfg-stack',
            owner: 'cases',
            extractObservables: true,
            closureType: 'close-by-user',
            connector: { fields: null, id: 'none', name: 'none', type: '.none' },
            customFields: [],
            templates: [],
            mappings: [],
            version: '1',
            observableTypes: [],
          },
        ],
        isLoading: false,
      });
      mockUseFormData.mockReturnValue([{ templateId: 'template-stack', owner: 'cases' }]);
      mockUseGetTemplate.mockReturnValue({
        data: {
          templateId: 'template-stack',
          templateVersion: 1,
          definition: { name: 'Stack', fields: [], settings: { syncAlerts: false } },
        },
        isLoading: false,
      });

      renderHook(() => useTemplateFormSync(innerForm, new Set()));

      expect(mockSetFieldValue).toHaveBeenCalledWith('extractObservables', false);
      expect(mockSetFieldValue).not.toHaveBeenCalledWith('extractObservables', true);
    });

    it('resets undeclared settings keys when switching to a template with a partial settings block', () => {
      // A declares both `true`; B declares only `syncAlerts`. B's omitted `extractObservables` must
      // reset to the space default rather than inheriting A's value.
      mockUseFormData.mockReturnValue([{ templateId: 'template-a' }]);
      mockUseGetTemplate.mockReturnValue({
        data: {
          templateId: 'template-a',
          templateVersion: 1,
          definition: {
            name: 'A',
            fields: [],
            settings: { syncAlerts: true, extractObservables: true },
          },
        },
        isLoading: false,
      });

      const { rerender } = renderHook(() => useTemplateFormSync(innerForm, new Set()));

      mockSetFieldValue.mockClear();
      mockUseFormData.mockReturnValue([{ templateId: 'template-b' }]);
      mockUseGetTemplate.mockReturnValue({
        data: {
          templateId: 'template-b',
          templateVersion: 1,
          definition: { name: 'B', fields: [], settings: { syncAlerts: false } },
        },
        isLoading: false,
      });

      rerender();

      expect(mockSetFieldValue).toHaveBeenCalledWith('syncAlerts', false);
      // No owner in form data → initialConfiguration → false.
      expect(mockSetFieldValue).toHaveBeenCalledWith('extractObservables', false);
    });
  });
});
