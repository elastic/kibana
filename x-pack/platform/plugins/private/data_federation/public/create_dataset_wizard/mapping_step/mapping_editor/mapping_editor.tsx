/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FC, SetStateAction } from 'react';
import { css } from '@emotion/react';
import {
  EuiAccordion,
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiCheckbox,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiDragDropContext,
  EuiDroppable,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiPanel,
  EuiPopover,
  EuiSplitButton,
  EuiSpacer,
  EuiText,
  EuiFilterButton,
  EuiFilterGroup,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
  htmlIdGenerator,
} from '@elastic/eui';
import type { DropResult } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import type { DatasetMappingFieldType, DatasetMappings } from '../../../../common';
import { FieldMappingForm } from './field_mapping_form';
import type { FieldMappingFormValue } from './field_mapping_form';
import { FieldMappingDisplayMode } from './field_mapping_display_mode';
import { emptyMappingEditorValue, TYPE_LABEL_BY_VALUE } from './constants';
import { BulkDeleteConfirmModal } from './bulk_delete_confirm_modal';
import { DeleteConfirmModal } from './delete_confirm_modal';
import { MappingValidationCallout } from './mapping_validation_callout';
import { validateMappingEditorValue } from './validate_mapping_editor_value';
import {
  InferredSchemaPreviewTable,
  InferredSchemaPreviewFlyout,
  IntegratedInferredFieldCard,
  INFERRED_FIELDS_DROPPABLE_ID,
  getMockInferredFields,
  getEffectiveFieldType,
  applyFieldTypeOverride,
} from '../inferred_schema_preview';
import type { InferredSchemaPreviewRow } from '../inferred_schema_preview';
import {
  fixedSizeStyles,
  getMinScrollAreaStyles,
  passThroughStyles,
  scrollAreaStyles,
} from '../../fill_height_styles';
import { PrototypeErrorPrompt } from '../../prototype_error_prompt';
import {
  SIMULATED_ERROR_DELAY_MS,
  isSimulatedError,
  type SimulatedErrorControls,
} from '../../prototype_error_states';

export { validateMappingEditorValue };
export { emptyMappingEditorValue };

export interface MappingEditorField {
  id: string;
  name: string;
  path: string;
  type: '' | DatasetMappingFieldType;
  format: string;
}

export interface MappingEditorValue {
  dynamic: boolean;
  fields: MappingEditorField[];
}

interface FieldValidationErrors {
  name?: string;
  type?: string;
  format?: string;
}

export interface MappingEditorValidationResult {
  isValid: boolean;
  hasAnyDeclaredMappings: boolean;
  globalErrors: string[];
  fieldErrorsById: Record<string, FieldValidationErrors>;
}

export type PreviewMode =
  | 'inline'
  | 'stacked'
  | 'flyout'
  | 'integrated'
  | 'integrated-import'
  | 'integrated-import-mapped';

export interface MappingEditorProps {
  value: MappingEditorValue;
  onChange: (next: SetStateAction<MappingEditorValue>) => void;
  reservedFieldNames?: readonly string[];
  datasetFormat?: string;
  previewMode?: PreviewMode;
  /**
   * The schema can be fixed from a toggle outside the editor, so the header always keeps its
   * default wording and never flags the field definitions as required.
   */
  hasFixSchemaToggle?: boolean;
  /** Prototype only: the mock load error picked from the app header menu. */
  simulatedError?: SimulatedErrorControls;
}

export const buildDatasetMappings = (value: MappingEditorValue): DatasetMappings | undefined => {
  const properties = value.fields.reduce<DatasetMappings['properties']>((acc, f) => {
    const name = f.name.trim();
    if (!name || !f.type) return acc;

    const type = f.type;
    const prop: DatasetMappings['properties'][string] = { type };

    const path = f.path.trim();
    if (path) prop.path = path;

    const format = f.format.trim();
    if ((type === 'date' || type === 'date_nanos') && format) prop.format = format;

    acc[name] = prop;
    return acc;
  }, {});

  const dynamic = value.dynamic;

  const hasAny = Object.keys(properties).length > 0;

  if (!hasAny) return undefined;

  return {
    ...(!dynamic ? { dynamic: 'false' as const } : {}),
    properties,
  };
};

const generateFieldId = htmlIdGenerator('mapping-field');

const INFER_LOADING_MS = 600;
// A simulated failure takes at least as long as a successful import to show up.
const INFER_FAILURE_MS = Math.max(INFER_LOADING_MS, SIMULATED_ERROR_DELAY_MS);

const MAPPED_FIELDS_DROPPABLE_ID = 'mapped-fields';
// Two icon buttons and the gap between them, so column headers line up with the field rows.
const MAPPING_ACTIONS_WIDTH_PX = 56;

export const MappingEditor: FC<MappingEditorProps> = ({
  value,
  onChange,
  reservedFieldNames,
  datasetFormat,
  previewMode = 'inline',
  hasFixSchemaToggle = false,
  simulatedError,
}) => {
  const { euiTheme } = useEuiTheme();
  const isDefineSchemaSelected = !value.dynamic;
  const isInferSchemaSelected = value.dynamic;
  const validation = useMemo(
    () => validateMappingEditorValue(value, { reservedFieldNames }),
    [reservedFieldNames, value]
  );
  const [editingFieldId, setEditingFieldId] = useState<string | null>(null);
  const [validatedFieldIds, setValidatedFieldIds] = useState<readonly string[]>([]);
  const [fieldErrorsById, setFieldErrorsById] = useState<Record<string, FieldValidationErrors>>({});
  const [draftErrors, setDraftErrors] = useState<FieldValidationErrors>({});
  const [draftFormKey, setDraftFormKey] = useState(0);
  const [isAddFieldFormOpen, setIsAddFieldFormOpen] = useState(false);
  const [pendingRemoveField, setPendingRemoveField] = useState<{
    id: string;
    name: string;
  } | null>(null);

  const [selectedFieldIds, setSelectedFieldIds] = useState<readonly string[]>([]);
  const [isBulkDeleteOpen, setIsBulkDeleteOpen] = useState(false);
  const [fieldSearchQuery, setFieldSearchQuery] = useState('');

  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [isAddMenuOpen, setIsAddMenuOpen] = useState(false);
  const previewLoadingTimeoutRef = useRef<number | undefined>();
  // Prototype only: set when the last import ended in the simulated error.
  const [hasInferFailed, setHasInferFailed] = useState(false);
  const simulatedScenario = simulatedError?.scenario ?? 'none';
  // Read by the import timer and the mapping handlers, which must see the scenario at call time.
  const simulatedScenarioRef = useRef(simulatedScenario);
  simulatedScenarioRef.current = simulatedScenario;
  const [isDragging, setIsDragging] = useState(false);

  const inferredFields = useMemo(() => getMockInferredFields(datasetFormat ?? ''), [datasetFormat]);

  // A field counts as mapped by its logical name or by the source name it was mapped from.
  const mappedFieldNames = useMemo(
    () =>
      new Set(
        value.fields.flatMap((f) =>
          [f.name, f.path].map((n) => n.trim().toLowerCase()).filter(Boolean)
        )
      ),
    [value.fields]
  );

  const [mappingInferredName, setMappingInferredName] = useState<string | null>(null);
  const [inferredDraftErrors, setInferredDraftErrors] = useState<FieldValidationErrors>({});

  // Lifted from InferredSchemaPreviewTable so onDragEnd can resolve effective types
  const [overrides, setOverrides] = useState<Record<string, string>>({});

  const handleTypeChange = useCallback(
    (fieldName: string, inferredType: string, nextType: string) => {
      setOverrides((prev) =>
        applyFieldTypeOverride({ overrides: prev, fieldName, inferredType, nextType })
      );
    },
    []
  );

  const previewItems = useMemo<InferredSchemaPreviewRow[]>(
    () =>
      inferredFields
        .filter((field) => !mappedFieldNames.has(field.name.trim().toLowerCase()))
        .map((field) => ({
          id: field.name,
          name: field.name,
          inferredType: field.inferredType,
          type: getEffectiveFieldType({
            fieldName: field.name,
            inferredType: field.inferredType,
            overrides,
          }),
        })),
    [inferredFields, mappedFieldNames, overrides]
  );

  const openPreview = useCallback(() => {
    setHasInferFailed(false);
    setIsPreviewOpen(true);
    setIsPreviewLoading(true);
    if (previewLoadingTimeoutRef.current !== undefined) {
      window.clearTimeout(previewLoadingTimeoutRef.current);
    }
    previewLoadingTimeoutRef.current = window.setTimeout(
      () => {
        previewLoadingTimeoutRef.current = undefined;
        // The scenario can change while the import runs, so the outcome is read when it ends.
        if (isSimulatedError(simulatedScenarioRef.current)) {
          // Failing first keeps the "import when loaded" effect from seeing a loaded preview.
          setHasInferFailed(true);
          setIsPreviewOpen(false);
          setIsPreviewLoading(false);
          return;
        }
        setIsPreviewLoading(false);
      },
      isSimulatedError(simulatedScenarioRef.current) ? INFER_FAILURE_MS : INFER_LOADING_MS
    );
  }, []);

  // Choosing another scenario in the prototype menu starts over from a clean slate.
  useEffect(() => {
    setHasInferFailed(false);
  }, [simulatedScenario]);

  const closePreview = useCallback(() => {
    setIsPreviewOpen(false);
    setIsPreviewLoading(false);
    setMappingInferredName(null);
    setInferredDraftErrors({});
    if (previewLoadingTimeoutRef.current !== undefined) {
      window.clearTimeout(previewLoadingTimeoutRef.current);
      previewLoadingTimeoutRef.current = undefined;
    }
  }, []);

  const handleMapField = useCallback(
    (name: string, type: DatasetMappingFieldType) => {
      // Nothing is imported while the inferred schema is failing to load.
      if (isSimulatedError(simulatedScenarioRef.current)) return;
      onChange((prev) => {
        const existingNames = new Set(prev.fields.map((f) => f.name.trim().toLowerCase()));
        if (existingNames.has(name.trim().toLowerCase())) {
          return prev;
        }
        const newField: MappingEditorField = {
          id: generateFieldId(),
          name,
          path: '',
          type,
          format: '',
        };
        return { ...prev, fields: [...prev.fields, newField] };
      });
    },
    [onChange]
  );

  const handleMapAllInferredFields = useCallback(() => {
    if (isSimulatedError(simulatedScenarioRef.current)) return;
    onChange((prev) => {
      const existingNames = new Set(prev.fields.map((f) => f.name.trim().toLowerCase()));
      const newFields = previewItems
        .filter((item) => !existingNames.has(item.name.trim().toLowerCase()))
        .map<MappingEditorField>((item) => ({
          id: generateFieldId(),
          name: item.name,
          path: '',
          type: item.type as DatasetMappingFieldType,
          format: '',
        }));
      return { ...prev, fields: [...prev.fields, ...newFields] };
    });
  }, [onChange, previewItems]);

  const handleDragEnd = useCallback(
    ({ source, destination }: DropResult) => {
      setIsDragging(false);
      if (!destination) return;

      if (
        source.droppableId === INFERRED_FIELDS_DROPPABLE_ID &&
        destination.droppableId === MAPPED_FIELDS_DROPPABLE_ID
      ) {
        const sortedItems = [...previewItems].sort((a, b) => a.name.localeCompare(b.name));
        const item = sortedItems[source.index];
        if (item) {
          handleMapField(item.name, item.type as DatasetMappingFieldType);
        }
      }
    },
    [previewItems, handleMapField]
  );

  const emptyDraftInitialValue = useMemo(
    () => ({ type: 'keyword', name: '', path: '', format: '' }),
    []
  );

  const hasValidatedFieldErrors = useMemo(() => {
    return validatedFieldIds.some((id) => fieldErrorsById[id] !== undefined);
  }, [fieldErrorsById, validatedFieldIds]);

  const shouldShowValidationCallout = hasValidatedFieldErrors;

  const openAddFieldForm = useCallback(() => {
    setIsAddFieldFormOpen(true);
  }, []);

  const closeAddFieldForm = useCallback(() => {
    setIsAddFieldFormOpen(false);
    setDraftErrors({});
    setDraftFormKey((k) => k + 1);
  }, []);

  const tryAddField = useCallback(
    (nextDraft: FieldMappingFormValue): FieldValidationErrors | undefined => {
      const tmpId = '__draft__';
      const candidate: MappingEditorField = {
        id: tmpId,
        name: nextDraft.name,
        path: nextDraft.path,
        type: nextDraft.type as MappingEditorField['type'],
        format: nextDraft.format,
      };

      const nextValue: MappingEditorValue = {
        ...value,
        fields: [...value.fields, candidate],
      };
      const nextValidation = validateMappingEditorValue(nextValue, { reservedFieldNames });
      const errors = nextValidation.fieldErrorsById[tmpId];
      if (errors) return errors;

      const id = generateFieldId();
      onChange((prev) => ({
        ...prev,
        fields: [
          ...prev.fields,
          {
            ...candidate,
            id,
            name: candidate.name.trim(),
            path: candidate.path.trim(),
            format: candidate.format.trim(),
          },
        ],
      }));
      return undefined;
    },
    [onChange, reservedFieldNames, value]
  );

  const addDraftField = useCallback(
    (nextDraft: FieldMappingFormValue) => {
      const errors = tryAddField(nextDraft);
      if (errors) {
        setDraftErrors(errors);
        return;
      }
      setDraftErrors({});
      setDraftFormKey((k) => k + 1);
    },
    [tryAddField]
  );

  const submitInferredField = useCallback(
    (inferredName: string, nextDraft: FieldMappingFormValue) => {
      if (isSimulatedError(simulatedScenarioRef.current)) return;
      const name = nextDraft.name.trim();
      // Renamed fields keep pointing at the source column they were inferred from.
      const path = nextDraft.path.trim() || (name !== inferredName ? inferredName : '');
      const errors = tryAddField({ ...nextDraft, path });
      if (errors) {
        setInferredDraftErrors(errors);
        return;
      }
      setInferredDraftErrors({});
      setMappingInferredName(null);
    },
    [tryAddField]
  );

  const startMappingInferredField = useCallback((name: string) => {
    setInferredDraftErrors({});
    setMappingInferredName(name);
  }, []);

  const cancelMappingInferredField = useCallback(() => {
    setInferredDraftErrors({});
    setMappingInferredName(null);
  }, []);

  const removeField = useCallback(
    (id: string) => {
      onChange((prev) => ({
        ...prev,
        fields: prev.fields.filter((f) => f.id !== id),
      }));
      setEditingFieldId((current) => (current === id ? null : current));
      setValidatedFieldIds((prev) => prev.filter((v) => v !== id));
      setFieldErrorsById((prev) => {
        const { [id]: _removed, ...rest } = prev;
        return rest;
      });
    },
    [onChange]
  );

  const removeFields = useCallback(
    (ids: readonly string[]) => {
      onChange((prev) => ({
        ...prev,
        fields: prev.fields.filter((f) => !ids.includes(f.id)),
      }));
      setEditingFieldId((current) => (current && ids.includes(current) ? null : current));
      setValidatedFieldIds((prev) => prev.filter((v) => !ids.includes(v)));
      setFieldErrorsById((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([id]) => !ids.includes(id)))
      );
      setSelectedFieldIds([]);
    },
    [onChange]
  );

  const replaceField = useCallback(
    (id: string, next: MappingEditorField) => {
      onChange((prev) => ({
        ...prev,
        fields: prev.fields.map((f) => (f.id === id ? next : f)),
      }));
    },
    [onChange]
  );

  const startEditingField = useCallback((id: string) => {
    setEditingFieldId(id);
  }, []);

  const cancelEditingField = useCallback((id: string) => {
    setFieldErrorsById((prev) => {
      const { [id]: _removed, ...rest } = prev;
      return rest;
    });
    setEditingFieldId(null);
  }, []);

  const validateFieldCandidate = useCallback(
    (id: string, candidate: MappingEditorField): FieldValidationErrors | undefined => {
      const nextValue: MappingEditorValue = {
        ...value,
        fields: value.fields.map((f) => (f.id === id ? candidate : f)),
      };
      const nextValidation = validateMappingEditorValue(nextValue, {
        reservedFieldNames,
      });
      return nextValidation.fieldErrorsById[id];
    },
    [reservedFieldNames, value]
  );

  const requestRemoveField = useCallback((field: MappingEditorField) => {
    setPendingRemoveField({ id: field.id, name: field.name.trim() });
  }, []);

  const cancelRemoveField = useCallback(() => {
    setPendingRemoveField(null);
  }, []);

  const confirmRemoveField = useCallback(() => {
    if (!pendingRemoveField) return;
    removeField(pendingRemoveField.id);
    setPendingRemoveField(null);
  }, [pendingRemoveField, removeField]);

  const hasFields = value.fields.length > 0;
  const closeInferredPreviewLabel = i18n.translate(
    'xpack.dataFederation.mappingEditor.dismissInferredFieldsButton',
    {
      defaultMessage: 'Close inferred preview',
    }
  );
  const isMapOnImport = previewMode === 'integrated-import-mapped';
  // The side by side and flyout previews (prototype modes) keep their natural height.
  const isListLayout =
    !isPreviewOpen ||
    !(previewMode === 'inline' || previewMode === 'stacked' || previewMode === 'flyout');
  const isImportLabelVariant = previewMode === 'integrated-import' || isMapOnImport;
  // When importing maps every field right away, the inferred list only shows while it loads.
  const isIntegratedPreviewOpen =
    isPreviewOpen &&
    (previewMode === 'integrated' || isImportLabelVariant) &&
    (!isMapOnImport || isPreviewLoading);

  useEffect(() => {
    if (!isMapOnImport || !isPreviewOpen || isPreviewLoading) return;
    // A failed import never applies the inferred fields, so the mapping stays as it was.
    if (!isSimulatedError(simulatedScenarioRef.current)) handleMapAllInferredFields();
    closePreview();
  }, [isMapOnImport, isPreviewOpen, isPreviewLoading, handleMapAllInferredFields, closePreview]);

  const selectedIds = useMemo(
    () => selectedFieldIds.filter((id) => value.fields.some((f) => f.id === id)),
    [selectedFieldIds, value.fields]
  );
  const normalizedFieldSearchQuery = fieldSearchQuery.trim().toLowerCase();
  const visibleFields = useMemo(
    () =>
      !isMapOnImport || !normalizedFieldSearchQuery
        ? value.fields
        : value.fields.filter((f) =>
            [f.name, f.path].some((text) => text.toLowerCase().includes(normalizedFieldSearchQuery))
          ),
    [isMapOnImport, normalizedFieldSearchQuery, value.fields]
  );
  const areAllVisibleFieldsSelected =
    visibleFields.length > 0 && visibleFields.every((f) => selectedIds.includes(f.id));
  const areSomeVisibleFieldsSelected =
    !areAllVisibleFieldsSelected && visibleFields.some((f) => selectedIds.includes(f.id));
  const selectedFieldNames = useMemo(
    () => value.fields.filter((f) => selectedIds.includes(f.id)).map((f) => f.name.trim()),
    [selectedIds, value.fields]
  );
  const areBulkActionsDisabled = editingFieldId !== null || mappingInferredName !== null;
  const hasLoadedIntegratedInferredItems =
    isIntegratedPreviewOpen && !isPreviewLoading && previewItems.length > 0;
  const hasIntegratedInferredRows =
    isIntegratedPreviewOpen && (isPreviewLoading || previewItems.length > 0);

  const emptyDroppableStyles = useMemo(
    () => ({
      position: 'relative' as const,
      minBlockSize: euiTheme.size.xxxl,
      border: `${euiTheme.border.width.thin} dashed ${euiTheme.border.color}`,
      borderRadius: euiTheme.border.radius.medium,
      ...(isDragging ? {} : { backgroundColor: euiTheme.colors.backgroundBaseSubdued }),
    }),
    [euiTheme, isDragging]
  );

  const emptyPlaceholderStyles = useMemo(
    () => css`
      position: absolute;
      inset: 0;
      pointer-events: none;
      padding: ${euiTheme.size.m};
    `,
    [euiTheme]
  );

  const mappedFieldRows = (
    <>
      {value.fields.map((f) => {
        const typeLabel = f.type ? TYPE_LABEL_BY_VALUE[f.type] : undefined;
        const isEditing = editingFieldId === f.id;
        const rowErrors = validatedFieldIds.includes(f.id) ? fieldErrorsById[f.id] : undefined;
        return (
          <div
            key={f.id}
            data-test-subj="dataFederationMappingEditorField"
            style={{
              backgroundColor: isEditing
                ? euiTheme.colors.backgroundBaseSubdued
                : euiTheme.colors.backgroundBasePlain,
              padding: euiTheme.size.s,
              borderTop: '0',
              borderLeft: '0',
              borderRight: '0',
              borderBottom: euiTheme.border.thin,
              borderRadius: 0,
            }}
          >
            <EuiFlexGroup
              gutterSize="m"
              alignItems={isEditing ? 'flexStart' : 'center'}
              responsive={false}
              wrap
            >
              {isEditing ? (
                <FieldMappingForm
                  value={f}
                  errors={rowErrors}
                  mode="edit"
                  onCancel={() => cancelEditingField(f.id)}
                  onDraftChange={(draftValue) => {
                    if (!validatedFieldIds.includes(f.id)) return;
                    const candidate = {
                      ...f,
                      ...draftValue,
                    } as MappingEditorField;
                    const errors = validateFieldCandidate(f.id, candidate);
                    setFieldErrorsById((prev) => {
                      if (!errors) return prev;
                      return { ...prev, [f.id]: errors };
                    });
                  }}
                  onSubmit={(draftValue) => {
                    setValidatedFieldIds((prev) => (prev.includes(f.id) ? prev : [...prev, f.id]));
                    const candidate = {
                      ...f,
                      ...draftValue,
                    } as MappingEditorField;
                    const errors = validateFieldCandidate(f.id, candidate);
                    if (errors) {
                      setFieldErrorsById((prev) => ({
                        ...prev,
                        [f.id]: errors,
                      }));
                      return;
                    }

                    replaceField(f.id, {
                      ...candidate,
                      name: candidate.name.trim(),
                      path: candidate.path.trim(),
                      format: candidate.format.trim(),
                    });
                    setEditingFieldId(null);
                    setFieldErrorsById((prev) => {
                      const { [f.id]: _removed, ...rest } = prev;
                      return rest;
                    });
                  }}
                />
              ) : (
                <FieldMappingDisplayMode
                  field={f}
                  typeLabel={typeLabel}
                  onEdit={() => startEditingField(f.id)}
                  onRemove={() => requestRemoveField(f)}
                  areActionsDisabled={editingFieldId !== null}
                />
              )}
            </EuiFlexGroup>
          </div>
        );
      })}
    </>
  );

  const mappedFieldsDropZone = (
    <EuiDroppable
      droppableId={MAPPED_FIELDS_DROPPABLE_ID}
      spacing="none"
      style={!hasFields ? emptyDroppableStyles : undefined}
    >
      {hasFields ? (
        mappedFieldRows
      ) : (
        <EuiFlexGroup
          alignItems="center"
          justifyContent="center"
          gutterSize="none"
          responsive={false}
          css={emptyPlaceholderStyles}
          data-test-subj="dataFederationMappedFieldsEmptyPlaceholder"
        >
          <EuiFlexItem grow={false}>
            <EuiText size="s" color="subdued" textAlign="center">
              {i18n.translate('xpack.dataFederation.mappingEditor.emptyDropPlaceholder', {
                defaultMessage: 'Drag fields here or click "Add field" to define mappings.',
              })}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      )}
    </EuiDroppable>
  );

  const mappedFieldsActions = (
    <>
      {editingFieldId === null && mappingInferredName === null ? (
        <EuiFlexGroup justifyContent="flexStart" responsive={false} gutterSize="s">
          <EuiFlexItem grow={false}>
            {!isAddFieldFormOpen && isImportLabelVariant ? (
              <EuiPopover
                isOpen={isAddMenuOpen}
                aria-label={i18n.translate('xpack.dataFederation.mappingEditor.addFieldMenuLabel', {
                  defaultMessage: 'Add field options',
                })}
                closePopover={() => setIsAddMenuOpen(false)}
                panelPaddingSize="none"
                anchorPosition="downLeft"
                button={
                  <EuiSplitButton
                    size="s"
                    color="primary"
                    data-test-subj="dataFederationMappingEditorAddFieldSplit"
                  >
                    <EuiSplitButton.ActionPrimary
                      iconType="plusCircle"
                      onClick={openAddFieldForm}
                      data-test-subj="dataFederationMappingEditorAddField"
                    >
                      {i18n.translate('xpack.dataFederation.mappingEditor.addFieldButton', {
                        defaultMessage: 'Add field',
                      })}
                    </EuiSplitButton.ActionPrimary>
                    <EuiSplitButton.ActionSecondary
                      iconType="chevronSingleDown"
                      isLoading={isPreviewLoading}
                      aria-label={i18n.translate(
                        'xpack.dataFederation.mappingEditor.addFieldMenuLabel',
                        { defaultMessage: 'Add field options' }
                      )}
                      onClick={() => setIsAddMenuOpen((isOpen) => !isOpen)}
                      data-test-subj="dataFederationMappingEditorAddFieldMenu"
                    />
                  </EuiSplitButton>
                }
              >
                <EuiContextMenuPanel
                  items={[
                    <EuiContextMenuItem
                      key="import"
                      icon="download"
                      disabled={isIntegratedPreviewOpen && hasIntegratedInferredRows}
                      onClick={() => {
                        setIsAddMenuOpen(false);
                        openPreview();
                      }}
                      data-test-subj="dataFederationMappingEditorPreviewInferredSchema"
                    >
                      {i18n.translate(
                        'xpack.dataFederation.mappingEditor.importInferredFieldsButton',
                        { defaultMessage: 'Import fields from inferred schema' }
                      )}
                    </EuiContextMenuItem>,
                  ]}
                />
              </EuiPopover>
            ) : !isAddFieldFormOpen ? (
              <EuiButton
                size="s"
                color="primary"
                iconType="plusCircle"
                onClick={openAddFieldForm}
                data-test-subj="dataFederationMappingEditorAddField"
              >
                {i18n.translate('xpack.dataFederation.mappingEditor.addFieldButton', {
                  defaultMessage: 'Add field',
                })}
              </EuiButton>
            ) : null}
          </EuiFlexItem>
          {!isAddFieldFormOpen &&
          !isImportLabelVariant &&
          (!isPreviewOpen || (isIntegratedPreviewOpen && !hasIntegratedInferredRows)) ? (
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                color="text"
                iconType={isImportLabelVariant ? 'download' : 'mapping'}
                onClick={openPreview}
                isLoading={isPreviewLoading}
                data-test-subj="dataFederationMappingEditorPreviewInferredSchema"
              >
                {isImportLabelVariant
                  ? i18n.translate(
                      'xpack.dataFederation.mappingEditor.importInferredFieldsButton',
                      {
                        defaultMessage: 'Import fields from inferred schema',
                      }
                    )
                  : i18n.translate(
                      'xpack.dataFederation.mappingEditor.previewInferredFieldsButton',
                      {
                        defaultMessage: 'Preview inferred fields',
                      }
                    )}
              </EuiButton>
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
      ) : null}

      {isAddFieldFormOpen && editingFieldId === null ? (
        <EuiPanel paddingSize="m" color="subdued" hasBorder={false}>
          <FieldMappingForm
            key={draftFormKey}
            value={emptyDraftInitialValue}
            errors={draftErrors}
            onDraftChange={() => {
              if (Object.keys(draftErrors).length === 0) return;
              setDraftErrors({});
            }}
            mode="create"
            onSubmit={addDraftField}
            onCancel={closeAddFieldForm}
          />
        </EuiPanel>
      ) : null}

      {!validation.isValid && shouldShowValidationCallout ? (
        <>
          <EuiSpacer size="m" />
          <MappingValidationCallout
            globalErrors={validation.globalErrors}
            hasFieldErrors={hasValidatedFieldErrors}
          />
        </>
      ) : null}
    </>
  );

  const titleAndDescription = (
    <>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xxs">
            <h3>
              {isInferSchemaSelected || hasFixSchemaToggle
                ? i18n.translate('xpack.dataFederation.mappingEditor.fieldMappingsTitleOptional', {
                    defaultMessage: 'Field definitions (optional)',
                  })
                : i18n.translate('xpack.dataFederation.mappingEditor.fieldMappingsTitle', {
                    defaultMessage: 'Field definitions',
                  })}
            </h3>
          </EuiTitle>
        </EuiFlexItem>
        {isDefineSchemaSelected && !hasFixSchemaToggle ? (
          <EuiFlexItem grow={false}>
            <EuiBadge color="danger">
              {i18n.translate('xpack.dataFederation.mappingEditor.fieldMappingsRequiredBadge', {
                defaultMessage: 'Required',
              })}
            </EuiBadge>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
      <EuiSpacer size="xs" />
      <EuiText size="s" color="subdued">
        {isInferSchemaSelected || hasFixSchemaToggle
          ? i18n.translate('xpack.dataFederation.mappingEditor.fieldMappingsSubheadingInfer', {
              defaultMessage: "Fields you don't define are inferred at query time by default.",
            })
          : i18n.translate('xpack.dataFederation.mappingEditor.fieldMappingsSubheading', {
              defaultMessage:
                "Define at least one field to continue. Fields you don't define aren't available to query.",
            })}
      </EuiText>
    </>
  );

  const areInferredBulkActionsDisabled =
    editingFieldId !== null || isAddFieldFormOpen || mappingInferredName !== null;

  const mapAllInferredButton = (
    <EuiButtonEmpty
      size="xs"
      iconType="check"
      isDisabled={editingFieldId !== null || isAddFieldFormOpen || mappingInferredName !== null}
      onClick={handleMapAllInferredFields}
      data-test-subj="dataFederationInferredFieldsMapAllAsIs"
    >
      {i18n.translate('xpack.dataFederation.mappingEditor.mapAllAsIsButton', {
        defaultMessage: 'Map all as is ({count})',
        values: { count: previewItems.length },
      })}
    </EuiButtonEmpty>
  );

  const inferErrorPanel =
    hasInferFailed && isSimulatedError(simulatedScenario) ? (
      <>
        <PrototypeErrorPrompt
          errorId={simulatedScenario}
          format={datasetFormat}
          onRetry={openPreview}
          onNavigate={(stepId) => simulatedError?.onNavigate(stepId)}
          testSubjPrefix="createDatasetWizardInferSchemaError"
        />
        <EuiSpacer size="m" />
      </>
    ) : null;

  const inferredFieldItems = (
    <>
      {hasIntegratedInferredRows && isPreviewLoading ? (
        <EuiFlexItem>
          <IntegratedInferredFieldCard
            name=""
            typeLabel=""
            onConfirmAndMap={() => {}}
            onEditAndMap={() => {}}
          >
            <EuiFlexGroup
              gutterSize="s"
              alignItems="center"
              justifyContent="center"
              responsive={false}
            >
              <EuiFlexItem grow={false}>
                <EuiLoadingSpinner size="m" />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="s" color="subdued">
                  {i18n.translate('xpack.dataFederation.mappingEditor.inferringSchemaLoading', {
                    defaultMessage: 'Inferring schema from dataset...',
                  })}
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          </IntegratedInferredFieldCard>
        </EuiFlexItem>
      ) : null}
      {isIntegratedPreviewOpen && !isPreviewLoading
        ? previewItems.map((item) => (
            <EuiFlexItem key={`inferred-${item.id}`}>
              <IntegratedInferredFieldCard
                name={item.name}
                typeLabel={TYPE_LABEL_BY_VALUE[item.type as DatasetMappingFieldType] ?? item.type}
                isMapDisabled={editingFieldId !== null || isAddFieldFormOpen}
                onConfirmAndMap={() =>
                  handleMapField(item.name, item.type as DatasetMappingFieldType)
                }
                onEditAndMap={() => startMappingInferredField(item.name)}
              >
                {mappingInferredName === item.name ? (
                  <FieldMappingForm
                    key={item.name}
                    mode="create"
                    value={{
                      type: item.type as DatasetMappingFieldType,
                      name: item.name,
                      path: '',
                      format: '',
                    }}
                    errors={inferredDraftErrors}
                    onDraftChange={() => {
                      if (Object.keys(inferredDraftErrors).length === 0) return;
                      setInferredDraftErrors({});
                    }}
                    onSubmit={(draft) => submitInferredField(item.name, draft)}
                    onCancel={cancelMappingInferredField}
                  />
                ) : undefined}
              </IntegratedInferredFieldCard>
            </EuiFlexItem>
          ))
        : null}
    </>
  );

  return (
    <EuiPanel
      paddingSize="none"
      hasBorder={false}
      hasShadow={false}
      color="transparent"
      data-test-subj="dataFederationMappingEditor"
      // Leaves the field list as a flex item of the wizard content, which passes it the height left.
      css={isListLayout ? passThroughStyles : undefined}
    >
      {isPreviewOpen && (previewMode === 'inline' || previewMode === 'stacked') ? (
        <EuiDragDropContext onDragStart={() => setIsDragging(true)} onDragEnd={handleDragEnd}>
          <EuiFlexGroup
            direction={previewMode === 'stacked' ? 'column' : 'row'}
            gutterSize="m"
            alignItems={previewMode === 'stacked' ? 'stretch' : 'flexStart'}
            wrap
          >
            <EuiFlexItem
              style={previewMode === 'inline' ? { paddingTop: euiTheme.size.m } : undefined}
            >
              {titleAndDescription}
              <EuiSpacer size="m" />
              {mappedFieldsDropZone}
              <EuiSpacer size="m" />
              {mappedFieldsActions}
            </EuiFlexItem>
            <EuiFlexItem>
              <InferredSchemaPreviewTable
                items={previewItems}
                overrides={overrides}
                isLoading={isPreviewLoading}
                onTypeChange={handleTypeChange}
                onMapField={handleMapField}
                onClose={closePreview}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiDragDropContext>
      ) : isPreviewOpen && previewMode === 'flyout' ? (
        <EuiDragDropContext onDragStart={() => setIsDragging(true)} onDragEnd={handleDragEnd}>
          {titleAndDescription}
          <EuiSpacer size="m" />
          {mappedFieldsDropZone}
          <EuiSpacer size="m" />
          {mappedFieldsActions}
          <InferredSchemaPreviewFlyout
            items={previewItems}
            overrides={overrides}
            isLoading={isPreviewLoading}
            onTypeChange={handleTypeChange}
            onMapField={handleMapField}
            onClose={closePreview}
          />
        </EuiDragDropContext>
      ) : (
        <>
          <div>
            {titleAndDescription}
            <EuiSpacer size="m" />
          </div>
          {hasFields || hasIntegratedInferredRows ? (
            <>
              {isMapOnImport && hasFields ? (
                <div>
                  <EuiFlexGroup
                    alignItems="center"
                    gutterSize="s"
                    responsive={false}
                    data-test-subj="dataFederationMappedFieldsToolbar"
                  >
                    {selectedIds.length > 0 ? (
                      <EuiFlexItem grow={false}>
                        <EuiButton
                          color="danger"
                          iconType="trash"
                          isDisabled={areBulkActionsDisabled}
                          onClick={() => setIsBulkDeleteOpen(true)}
                          data-test-subj="dataFederationMappedFieldsDeleteSelected"
                        >
                          {i18n.translate(
                            'xpack.dataFederation.mappingEditor.deleteSelectedFieldsButton',
                            { defaultMessage: 'Delete' }
                          )}
                        </EuiButton>
                      </EuiFlexItem>
                    ) : null}
                    <EuiFlexItem>
                      <EuiFieldSearch
                        fullWidth
                        incremental
                        value={fieldSearchQuery}
                        onChange={(event) => setFieldSearchQuery(event.target.value)}
                        placeholder={i18n.translate(
                          'xpack.dataFederation.mappingEditor.searchMappedFieldsPlaceholder',
                          { defaultMessage: 'Search mapped fields' }
                        )}
                        aria-label={i18n.translate(
                          'xpack.dataFederation.mappingEditor.searchMappedFieldsAriaLabel',
                          { defaultMessage: 'Search mapped fields' }
                        )}
                        data-test-subj="dataFederationMappedFieldsSearch"
                      />
                    </EuiFlexItem>
                  </EuiFlexGroup>
                  <EuiSpacer size="s" />
                  <EuiFlexGroup
                    alignItems="center"
                    gutterSize="m"
                    responsive={false}
                    wrap
                    css={{
                      padding: euiTheme.size.s,
                      borderBottom: euiTheme.border.thin,
                    }}
                    data-test-subj="dataFederationMappedFieldsHeader"
                  >
                    <EuiFlexItem grow={false}>
                      <EuiCheckbox
                        id="dataFederationMappedFieldsSelectAll"
                        aria-label={i18n.translate(
                          'xpack.dataFederation.mappingEditor.selectAllFieldsAriaLabel',
                          { defaultMessage: 'Select all mapped fields' }
                        )}
                        checked={areAllVisibleFieldsSelected}
                        indeterminate={areSomeVisibleFieldsSelected}
                        disabled={areBulkActionsDisabled || visibleFields.length === 0}
                        onChange={(event) => {
                          const visibleIds = visibleFields.map((f) => f.id);
                          setSelectedFieldIds(
                            event.target.checked
                              ? [...new Set([...selectedIds, ...visibleIds])]
                              : selectedIds.filter((id) => !visibleIds.includes(id))
                          );
                        }}
                        data-test-subj="dataFederationMappedFieldsSelectAll"
                      />
                    </EuiFlexItem>
                    <EuiFlexItem>
                      <EuiText size="xs">
                        <strong>
                          {i18n.translate('xpack.dataFederation.mappingEditor.fieldColumn', {
                            defaultMessage: 'Field',
                          })}
                        </strong>
                      </EuiText>
                    </EuiFlexItem>
                    <EuiFlexItem>
                      <EuiText size="xs">
                        <strong>
                          {i18n.translate('xpack.dataFederation.mappingEditor.typeColumn', {
                            defaultMessage: 'Type',
                          })}
                        </strong>
                      </EuiText>
                    </EuiFlexItem>
                    <EuiFlexItem grow={false} css={{ inlineSize: MAPPING_ACTIONS_WIDTH_PX }} />
                  </EuiFlexGroup>
                </div>
              ) : null}
              <div
                className={isIntegratedPreviewOpen || isMapOnImport ? 'eui-yScroll' : undefined}
                // The border sits on the scroll container itself, so it stays visible under the
                // scrolling rows and shows where the list ends.
                css={
                  isIntegratedPreviewOpen || isMapOnImport
                    ? [
                        scrollAreaStyles,
                        getMinScrollAreaStyles(visibleFields.length),
                        { borderBlockEnd: euiTheme.border.thin },
                      ]
                    : undefined
                }
                data-test-subj="dataFederationMappingEditorFieldList"
              >
                <EuiFlexGroup direction="column" gutterSize="s">
                  {!hasFields && hasLoadedIntegratedInferredItems ? (
                    <EuiFlexItem>
                      <EuiPanel
                        paddingSize="s"
                        color="subdued"
                        hasShadow={false}
                        hasBorder={false}
                        data-test-subj="dataFederationNoMappedFieldsEmptyState"
                      >
                        <EuiText size="xs" color="subdued" textAlign="center">
                          {i18n.translate('xpack.dataFederation.mappingEditor.noFieldsMapped', {
                            defaultMessage: 'No fields are mapped',
                          })}
                        </EuiText>
                      </EuiPanel>
                    </EuiFlexItem>
                  ) : null}
                  {visibleFields.map((f, fieldIndex) => {
                    // The scroll container draws the closing line, so a last row would double it.
                    const isLastRowInScrollList =
                      (isIntegratedPreviewOpen || isMapOnImport) &&
                      !hasIntegratedInferredRows &&
                      fieldIndex === visibleFields.length - 1;
                    const typeLabel = f.type ? TYPE_LABEL_BY_VALUE[f.type] : undefined;
                    const isEditing = editingFieldId === f.id;
                    const rowErrors = validatedFieldIds.includes(f.id)
                      ? fieldErrorsById[f.id]
                      : undefined;
                    return (
                      <EuiFlexItem key={f.id}>
                        <div
                          data-test-subj="dataFederationMappingEditorField"
                          style={{
                            backgroundColor: isEditing
                              ? euiTheme.colors.backgroundBaseSubdued
                              : euiTheme.colors.backgroundBasePlain,
                            padding: euiTheme.size.s,
                            borderBottom: isLastRowInScrollList ? undefined : euiTheme.border.thin,
                            borderRadius: 0,
                          }}
                        >
                          <EuiFlexGroup
                            gutterSize="m"
                            alignItems={isEditing ? 'flexStart' : 'center'}
                            responsive={false}
                            wrap
                          >
                            {isEditing ? (
                              <FieldMappingForm
                                value={f}
                                errors={rowErrors}
                                mode="edit"
                                onCancel={() => cancelEditingField(f.id)}
                                onDraftChange={(draftValue) => {
                                  if (!validatedFieldIds.includes(f.id)) return;
                                  const candidate = {
                                    ...f,
                                    ...draftValue,
                                  } as MappingEditorField;
                                  const errors = validateFieldCandidate(f.id, candidate);
                                  setFieldErrorsById((prev) => {
                                    if (!errors) return prev;
                                    return { ...prev, [f.id]: errors };
                                  });
                                }}
                                onSubmit={(draftValue) => {
                                  setValidatedFieldIds((prev) =>
                                    prev.includes(f.id) ? prev : [...prev, f.id]
                                  );
                                  const candidate = {
                                    ...f,
                                    ...draftValue,
                                  } as MappingEditorField;
                                  const errors = validateFieldCandidate(f.id, candidate);
                                  if (errors) {
                                    setFieldErrorsById((prev) => ({
                                      ...prev,
                                      [f.id]: errors,
                                    }));
                                    return;
                                  }

                                  replaceField(f.id, {
                                    ...candidate,
                                    name: candidate.name.trim(),
                                    path: candidate.path.trim(),
                                    format: candidate.format.trim(),
                                  });
                                  setEditingFieldId(null);
                                  setFieldErrorsById((prev) => {
                                    const { [f.id]: _removed, ...rest } = prev;
                                    return rest;
                                  });
                                }}
                              />
                            ) : (
                              <>
                                {isMapOnImport ? (
                                  <EuiFlexItem grow={false}>
                                    <EuiCheckbox
                                      id={`dataFederationMappedFieldSelect-${f.id}`}
                                      aria-label={i18n.translate(
                                        'xpack.dataFederation.mappingEditor.selectFieldAriaLabel',
                                        {
                                          defaultMessage: 'Select field {fieldName}',
                                          values: { fieldName: f.name },
                                        }
                                      )}
                                      checked={selectedIds.includes(f.id)}
                                      disabled={areBulkActionsDisabled}
                                      onChange={(event) =>
                                        setSelectedFieldIds(
                                          event.target.checked
                                            ? [...selectedIds, f.id]
                                            : selectedIds.filter((id) => id !== f.id)
                                        )
                                      }
                                      data-test-subj="dataFederationMappedFieldSelect"
                                    />
                                  </EuiFlexItem>
                                ) : null}
                                <FieldMappingDisplayMode
                                  field={f}
                                  typeLabel={typeLabel}
                                  onEdit={() => startEditingField(f.id)}
                                  onRemove={() => requestRemoveField(f)}
                                  areActionsDisabled={
                                    editingFieldId !== null || mappingInferredName !== null
                                  }
                                />
                              </>
                            )}
                          </EuiFlexGroup>
                        </div>
                      </EuiFlexItem>
                    );
                  })}
                  {isMapOnImport && hasFields && visibleFields.length === 0 ? (
                    <EuiFlexItem>
                      <EuiText
                        size="s"
                        color="subdued"
                        textAlign="center"
                        data-test-subj="dataFederationMappedFieldsNoMatches"
                      >
                        {i18n.translate('xpack.dataFederation.mappingEditor.noMatchingFields', {
                          defaultMessage: 'No mapped fields match your search',
                        })}
                      </EuiText>
                    </EuiFlexItem>
                  ) : null}
                  {hasIntegratedInferredRows && isImportLabelVariant ? (
                    <>
                      {hasLoadedIntegratedInferredItems ? (
                        <EuiFlexItem grow={false}>
                          <EuiFlexGroup
                            alignItems="center"
                            gutterSize="s"
                            responsive={false}
                            data-test-subj="dataFederationInferredFieldsSection"
                          >
                            <EuiFlexItem>
                              <EuiText size="s" data-test-subj="dataFederationInferredFieldsTitle">
                                {i18n.translate(
                                  'xpack.dataFederation.mappingEditor.unmappedInferredFieldsTitle',
                                  { defaultMessage: 'Unmapped inferred fields' }
                                )}
                              </EuiText>
                            </EuiFlexItem>
                            <EuiFlexItem grow={false}>
                              <EuiFilterGroup compressed>
                                <EuiFilterButton
                                  iconType="check"
                                  numFilters={previewItems.length}
                                  isDisabled={areInferredBulkActionsDisabled}
                                  onClick={handleMapAllInferredFields}
                                  data-test-subj="dataFederationInferredFieldsMapAllAsIs"
                                >
                                  {i18n.translate(
                                    'xpack.dataFederation.mappingEditor.mapAllInferredAsIsButton',
                                    { defaultMessage: 'Map all as is' }
                                  )}
                                </EuiFilterButton>
                                <EuiFilterButton
                                  iconType="cross"
                                  isDisabled={areInferredBulkActionsDisabled}
                                  onClick={closePreview}
                                  data-test-subj="dataFederationMappingEditorDismissInferredFields"
                                >
                                  {i18n.translate(
                                    'xpack.dataFederation.mappingEditor.clearUnmappedFieldsButton',
                                    { defaultMessage: 'Clear unmapped fields' }
                                  )}
                                </EuiFilterButton>
                              </EuiFilterGroup>
                            </EuiFlexItem>
                          </EuiFlexGroup>
                        </EuiFlexItem>
                      ) : null}
                      {inferredFieldItems}
                    </>
                  ) : hasIntegratedInferredRows ? (
                    <EuiFlexItem grow={false}>
                      <EuiPanel
                        paddingSize="s"
                        color="subdued"
                        hasShadow={false}
                        hasBorder={false}
                        data-test-subj="dataFederationInferredFieldsSection"
                      >
                        <EuiAccordion
                          id="dataFederationInferredFieldsAccordion"
                          initialIsOpen
                          paddingSize="s"
                          buttonContent={
                            <EuiText
                              size="s"
                              color="subdued"
                              data-test-subj="dataFederationInferredFieldsDescription"
                            >
                              {hasLoadedIntegratedInferredItems
                                ? i18n.translate(
                                    'xpack.dataFederation.mappingEditor.inferredFieldsDescription',
                                    {
                                      defaultMessage:
                                        'The fields below are only preview of what would be inferred at query time based on current state of your data.',
                                    }
                                  )
                                : i18n.translate(
                                    'xpack.dataFederation.mappingEditor.inferredFieldsTitle',
                                    { defaultMessage: 'Inferred fields' }
                                  )}
                            </EuiText>
                          }
                          extraAction={
                            !isAddFieldFormOpen ? (
                              <EuiToolTip
                                content={closeInferredPreviewLabel}
                                disableScreenReaderOutput
                              >
                                <EuiButtonIcon
                                  iconType="cross"
                                  color="text"
                                  size="xs"
                                  aria-label={closeInferredPreviewLabel}
                                  onClick={closePreview}
                                  data-test-subj="dataFederationMappingEditorDismissInferredFields"
                                />
                              </EuiToolTip>
                            ) : undefined
                          }
                        >
                          <EuiFlexGroup direction="column" gutterSize="s">
                            {hasLoadedIntegratedInferredItems ? (
                              <EuiFlexItem grow={false}>
                                <EuiFlexGroup justifyContent="flexEnd" responsive={false}>
                                  <EuiFlexItem grow={false}>{mapAllInferredButton}</EuiFlexItem>
                                </EuiFlexGroup>
                              </EuiFlexItem>
                            ) : null}
                            {inferredFieldItems}
                          </EuiFlexGroup>
                        </EuiAccordion>
                      </EuiPanel>
                    </EuiFlexItem>
                  ) : null}
                </EuiFlexGroup>
              </div>
              <EuiSpacer size="m" css={fixedSizeStyles} />
            </>
          ) : null}
          <div>
            {inferErrorPanel}
            {mappedFieldsActions}
          </div>
        </>
      )}

      {isBulkDeleteOpen ? (
        <BulkDeleteConfirmModal
          fieldNames={selectedFieldNames}
          isFixedSchema={!value.dynamic}
          onCancel={() => setIsBulkDeleteOpen(false)}
          onConfirm={() => {
            removeFields(selectedIds);
            setIsBulkDeleteOpen(false);
          }}
        />
      ) : null}

      {pendingRemoveField ? (
        <DeleteConfirmModal
          fieldName={pendingRemoveField.name}
          onCancel={cancelRemoveField}
          onConfirm={confirmRemoveField}
        />
      ) : null}
    </EuiPanel>
  );
};
