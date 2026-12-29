/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiComboBoxOptionOption } from '@elastic/eui';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiComboBox,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiFormRow,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
  EuiTextArea,
  EuiTitle,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux-v7';
import { parseDocument } from 'yaml';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnInfoCallout } from '@kbn/ui-callout';
import { WORKFLOW_RUN_NAME_MAX_LENGTH } from '@kbn/workflows';
import { WorkflowConstantsEditor } from './workflow_constants_editor';
import { WorkflowExecutionSettings } from './workflow_execution_settings';
import {
  type ExecutionSettingsPatch,
  writeExecutionSettings,
  writeRunName,
} from './workflow_execution_settings_model';
import { WorkflowOutputsEditor } from './workflow_outputs_editor';
import {
  type ConstantField,
  constantsToYamlRecord,
  type OutputField,
  outputsToJsonSchema,
  parseConstsToFields,
  parseOutputsToFields,
  readYamlConsts,
  writeRootYamlMapping,
} from './workflow_settings_fields_model';
import { updateWorkflowYamlFields } from '../../../../common/lib/yaml/update_workflow_yaml_fields';
import { useWorkflowFiltersOptions } from '../../../entities/workflows/model/use_workflow_stats';
import {
  selectEditorWorkflowDefinition,
  selectYamlString,
} from '../../../entities/workflows/store/workflow_detail/selectors';
import { setYamlString } from '../../../entities/workflows/store/workflow_detail/slice';
import { findStepsReferencingPath } from '../../../shared/ui/schema_property_builder';

export interface WorkflowSettingsFlyoutProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly readOnly?: boolean;
}

const SETTINGS_TABS = [
  {
    id: 'general' as const,
    label: i18n.translate('workflows.workflowSettingsFlyout.tab.general', {
      defaultMessage: 'General',
    }),
  },
  {
    id: 'constants' as const,
    label: i18n.translate('workflows.workflowSettingsFlyout.tab.constants', {
      defaultMessage: 'Constants',
    }),
  },
  {
    id: 'outputs' as const,
    label: i18n.translate('workflows.workflowSettingsFlyout.tab.outputs', {
      defaultMessage: 'Outputs',
    }),
  },
] as const;

type SettingsTabId = (typeof SETTINGS_TABS)[number]['id'];

export const WorkflowSettingsFlyout = ({
  isOpen,
  onClose,
  readOnly = false,
}: WorkflowSettingsFlyoutProps) => {
  const titleId = useGeneratedHtmlId();
  const { euiTheme } = useEuiTheme();
  const dispatch = useDispatch();
  const yamlString = useSelector(selectYamlString) ?? '';
  const definition = useSelector(selectEditorWorkflowDefinition);

  const [selectedTabId, setSelectedTabId] = useState<SettingsTabId>('general');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [runName, setRunName] = useState('');
  const [runNameTouched, setRunNameTouched] = useState(false);
  const [tagOptions, setTagOptions] = useState<Array<EuiComboBoxOptionOption<string>>>([]);
  const [constantFields, setConstantFields] = useState<ConstantField[]>([]);
  const [outputFields, setOutputFields] = useState<OutputField[]>([]);
  // Outputs with keywords the builder would drop are edited in the YAML, not listed here.
  const [outputsUnsupported, setOutputsUnsupported] = useState(false);

  const { data: tagFilterData } = useWorkflowFiltersOptions(['tags']);
  const tagSuggestions = useMemo(
    () =>
      (tagFilterData?.tags ?? [])
        .map((option) =>
          typeof option.label === 'string' ? option.label : String(option.key ?? '')
        )
        .filter((label) => label.length > 0),
    [tagFilterData]
  );

  const suggestionOptions = useMemo((): Array<EuiComboBoxOptionOption<string>> => {
    const selected = new Set(tagOptions.map((o) => o.label.toLowerCase()));
    return tagSuggestions
      .filter((suggestion) => !selected.has(suggestion.toLowerCase()))
      .map((label) => ({ label }));
  }, [tagSuggestions, tagOptions]);

  // The latest document, read when the flyout opens (below) without re-running on every write.
  const documentRef = useRef({ yamlString, definition });
  documentRef.current = { yamlString, definition };

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setSelectedTabId('general');
    // Hydrate every field only when the flyout opens — not on every YAML write-through (that
    // remounted accordion cards, and put back what the user was still typing). Prefer the live
    // YAML document so we don't depend on a stale parsed definition.
    const { yamlString: openedYaml, definition: openedDefinition } = documentRef.current;
    let js: Record<string, unknown> | null | undefined;
    try {
      js = parseDocument(openedYaml).toJS() as Record<string, unknown> | null;
    } catch {
      js = undefined;
    }
    const nameAtOpen = js?.name ?? openedDefinition?.name;
    const descriptionAtOpen = js?.description ?? openedDefinition?.description;
    const tagsAtOpen = js?.tags ?? openedDefinition?.tags;
    setName(typeof nameAtOpen === 'string' ? nameAtOpen : '');
    setDescription(typeof descriptionAtOpen === 'string' ? descriptionAtOpen : '');
    const runNameAtOpen = js?.['run-name'] ?? openedDefinition?.['run-name'];
    setRunName(typeof runNameAtOpen === 'string' ? runNameAtOpen : '');
    setTagOptions(
      Array.isArray(tagsAtOpen)
        ? tagsAtOpen
            .filter((tag): tag is string => typeof tag === 'string')
            .map((label) => ({ label }))
        : []
    );
    setConstantFields(parseConstsToFields(js?.consts ?? openedDefinition?.consts));
    const outputsAtOpen = parseOutputsToFields(js?.outputs ?? openedDefinition?.outputs);
    setOutputsUnsupported(outputsAtOpen === 'unsupported');
    setOutputFields(Array.isArray(outputsAtOpen) ? outputsAtOpen : []);
  }, [isOpen]);

  // Read from the YAML, which the parsed definition can lag, or lack when the workflow does not
  // parse: a form that opened empty would delete the real settings when a field is left.
  const executionSettings = useMemo(() => {
    try {
      const js = parseDocument(yamlString).toJS() as Record<string, unknown> | null;
      return js?.settings ?? definition?.settings;
    } catch {
      return definition?.settings;
    }
  }, [yamlString, definition?.settings]);

  const applyYamlPatch = useCallback(
    (patch: { name?: string; description?: string; tags?: string[] }) => {
      if (readOnly) {
        return;
      }
      // A cleared description leaves the document; the shared helper would write `description: ""`.
      const { description: nextDescription, ...rest } = patch;
      const patched = updateWorkflowYamlFields(yamlString, rest);
      const nextYaml =
        nextDescription === ''
          ? writeRootYamlMapping(patched, 'description', undefined)
          : updateWorkflowYamlFields(patched, { description: nextDescription });
      if (nextYaml !== yamlString) {
        dispatch(setYamlString(nextYaml));
      }
    },
    [dispatch, readOnly, yamlString]
  );

  const handleNameChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const next = event.target.value;
      setName(next);
      if (next.trim()) {
        applyYamlPatch({ name: next.trim() });
      }
    },
    [applyYamlPatch]
  );

  const handleNameBlur = useCallback(() => {
    const next = name.trim();
    if (!next) {
      setName(typeof definition?.name === 'string' ? definition.name : '');
      return;
    }
    if (next !== definition?.name) {
      applyYamlPatch({ name: next });
    }
  }, [name, definition?.name, applyYamlPatch]);

  const handleDescriptionChange = useCallback((event: React.ChangeEvent<HTMLTextAreaElement>) => {
    setDescription(event.target.value);
  }, []);

  const handleDescriptionBlur = useCallback(() => {
    const next = description.trim();
    const current =
      typeof definition?.description === 'string' ? definition.description.trim() : '';
    if (next === current) {
      return;
    }
    applyYamlPatch({ description: next });
  }, [description, definition?.description, applyYamlPatch]);

  const runNameTooLong = runName.length > WORKFLOW_RUN_NAME_MAX_LENGTH;

  const handleRunNameBlur = useCallback(() => {
    setRunNameTouched(true);
    if (readOnly || runNameTooLong) {
      return;
    }
    const nextYaml = writeRunName(yamlString, runName);
    if (nextYaml !== yamlString) {
      dispatch(setYamlString(nextYaml));
    }
  }, [dispatch, readOnly, runName, runNameTooLong, yamlString]);

  const handleTagsChange = useCallback(
    (selected: Array<EuiComboBoxOptionOption<string>>) => {
      setTagOptions(selected);
      applyYamlPatch({ tags: selected.map((option) => option.label) });
    },
    [applyYamlPatch]
  );

  const handleCreateTag = useCallback(
    (searchValue: string) => {
      const normalized = searchValue.trim();
      if (!normalized) {
        return;
      }
      // The combo box already refuses a tag that is selected. A tag that equals a suggestion is
      // created here too when other suggestions contain it, so it must not be skipped.
      const next = [...tagOptions, { label: normalized }];
      setTagOptions(next);
      applyYamlPatch({ tags: next.map((option) => option.label) });
    },
    [applyYamlPatch, tagOptions]
  );

  const handleExecutionSettingsCommit = useCallback(
    (patch: ExecutionSettingsPatch) => {
      if (readOnly) return;
      const nextYaml = writeExecutionSettings(yamlString, patch);
      if (nextYaml !== yamlString) {
        dispatch(setYamlString(nextYaml));
      }
    },
    [dispatch, readOnly, yamlString]
  );

  const handleConstantsChange = useCallback(
    (next: readonly ConstantField[]) => {
      if (readOnly) return;
      setConstantFields([...next]);
      const record = constantsToYamlRecord(next, readYamlConsts(yamlString));
      const nextYaml = writeRootYamlMapping(yamlString, 'consts', record);
      if (nextYaml !== yamlString) {
        dispatch(setYamlString(nextYaml));
      }
    },
    [dispatch, readOnly, yamlString]
  );

  const handleOutputsChange = useCallback(
    (next: readonly OutputField[]) => {
      if (readOnly) return;
      setOutputFields([...next]);
      const schema = outputsToJsonSchema(next);
      const nextYaml = writeRootYamlMapping(yamlString, 'outputs', schema);
      if (nextYaml !== yamlString) {
        dispatch(setYamlString(nextYaml));
      }
    },
    [dispatch, readOnly, yamlString]
  );

  const findConstRefs = useCallback(
    (constName: string) => findStepsReferencingPath(yamlString, 'consts', constName),
    [yamlString]
  );

  const findOutputRefs = useCallback(
    (outputName: string) => findStepsReferencingPath(yamlString, 'outputs', outputName),
    [yamlString]
  );

  if (!isOpen) {
    return null;
  }

  return (
    <EuiFlyout
      onClose={onClose}
      size="s"
      data-test-subj="workflowSettingsFlyout"
      aria-labelledby={titleId}
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id={titleId}>
            <FormattedMessage
              id="workflows.workflowSettingsFlyout.title"
              defaultMessage="Workflow settings"
            />
          </h2>
        </EuiTitle>
        <EuiSpacer size="m" />
        {/* Pulls the tabs down over the header's bottom padding, as the EUI flyout tabs pattern does. */}
        <EuiTabs
          size="m"
          bottomBorder={false}
          css={{ marginBlockEnd: `calc(${euiTheme.size.l} * -1)` }}
        >
          {SETTINGS_TABS.map((tab) => (
            <EuiTab
              key={tab.id}
              isSelected={selectedTabId === tab.id}
              onClick={() => setSelectedTabId(tab.id)}
              data-test-subj={`workflowSettingsTab-${tab.id}`}
            >
              {tab.label}
            </EuiTab>
          ))}
        </EuiTabs>
      </EuiFlyoutHeader>

      <EuiFlyoutBody>
        {selectedTabId === 'general' ? (
          <>
            <EuiFormRow
              fullWidth
              label={i18n.translate('workflows.workflowSettingsFlyout.nameLabel', {
                defaultMessage: 'Workflow name',
              })}
            >
              <EuiFieldText
                fullWidth
                compressed
                value={name}
                onChange={handleNameChange}
                onBlur={handleNameBlur}
                disabled={readOnly}
                data-test-subj="workflowSettingsNameInput"
              />
            </EuiFormRow>

            <EuiSpacer size="m" />

            <EuiFormRow
              fullWidth
              label={i18n.translate('workflows.workflowSettingsFlyout.descriptionLabel', {
                defaultMessage: 'Description',
              })}
            >
              <EuiTextArea
                fullWidth
                compressed
                value={description}
                onChange={handleDescriptionChange}
                onBlur={handleDescriptionBlur}
                disabled={readOnly}
                rows={8}
                placeholder={i18n.translate(
                  'workflows.workflowSettingsFlyout.descriptionPlaceholder',
                  {
                    defaultMessage: 'Add a description…',
                  }
                )}
                data-test-subj="workflowSettingsDescriptionInput"
              />
            </EuiFormRow>

            <EuiSpacer size="m" />

            <EuiFormRow
              fullWidth
              label={i18n.translate('workflows.workflowSettingsFlyout.tagsLabel', {
                defaultMessage: 'Tags',
              })}
              helpText={i18n.translate('workflows.workflowSettingsFlyout.tagsHelp', {
                defaultMessage: 'Press Enter to add a tag.',
              })}
            >
              <EuiComboBox
                fullWidth
                compressed
                placeholder={i18n.translate('workflows.workflowSettingsFlyout.tagsPlaceholder', {
                  defaultMessage: 'Add tags',
                })}
                options={suggestionOptions}
                selectedOptions={tagOptions}
                onChange={handleTagsChange}
                onCreateOption={handleCreateTag}
                isDisabled={readOnly}
                data-test-subj="workflowSettingsTagsInput"
              />
            </EuiFormRow>

            <EuiSpacer size="m" />

            <EuiFormRow
              fullWidth
              label={i18n.translate('workflows.workflowSettingsFlyout.runNameLabel', {
                defaultMessage: 'Run name',
              })}
              helpText={i18n.translate('workflows.workflowSettingsFlyout.runNameHelp', {
                defaultMessage:
                  'Names each run in the executions list. Accepts a template, for example {template}.',
                values: { template: '{{ event.host.name }}' },
              })}
              isInvalid={runNameTouched && runNameTooLong}
              error={i18n.translate('workflows.workflowSettingsFlyout.runNameTooLong', {
                defaultMessage: 'The run name can be at most {max} characters.',
                values: { max: WORKFLOW_RUN_NAME_MAX_LENGTH },
              })}
            >
              <EuiFieldText
                fullWidth
                compressed
                value={runName}
                onChange={(event) => setRunName(event.target.value)}
                onBlur={handleRunNameBlur}
                disabled={readOnly}
                isInvalid={runNameTouched && runNameTooLong}
                data-test-subj="workflowSettingsRunNameInput"
              />
            </EuiFormRow>

            <EuiSpacer size="l" />

            <WorkflowExecutionSettings
              settings={executionSettings}
              onCommit={handleExecutionSettingsCommit}
              readOnly={readOnly}
            />

            <EuiSpacer size="l" />

            <EuiText size="s" color="subdued" data-test-subj="workflowSettingsInputsHint">
              <FormattedMessage
                id="workflows.workflowSettingsFlyout.inputsOnManualHint"
                defaultMessage="Run inputs are defined on the Manual trigger on the canvas — not here."
              />
            </EuiText>
          </>
        ) : null}

        {selectedTabId === 'constants' ? (
          <WorkflowConstantsEditor
            fields={constantFields}
            onChange={handleConstantsChange}
            findReferencingSteps={findConstRefs}
            readOnly={readOnly}
          />
        ) : null}

        {selectedTabId === 'outputs' && outputsUnsupported ? (
          <KbnInfoCallout
            size="s"
            announceOnMount={false}
            title={i18n.translate('workflows.workflowSettingsFlyout.outputsUnsupportedTitle', {
              defaultMessage: 'These outputs are edited in the YAML',
            })}
            text={i18n.translate('workflows.workflowSettingsFlyout.outputsUnsupportedBody', {
              defaultMessage:
                'They use JSON Schema keywords this form cannot write back, such as $ref, pattern or minLength. Edit the outputs section of the workflow YAML.',
            })}
            data-test-subj="workflowSettingsOutputsUnsupported"
          />
        ) : null}

        {selectedTabId === 'outputs' && !outputsUnsupported ? (
          <WorkflowOutputsEditor
            fields={outputFields}
            onChange={handleOutputsChange}
            findReferencingSteps={findOutputRefs}
            readOnly={readOnly}
          />
        ) : null}
      </EuiFlyoutBody>

      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="flexEnd" gutterSize="s">
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty onClick={onClose} data-test-subj="workflowSettingsFlyoutClose">
              <FormattedMessage
                id="workflows.workflowSettingsFlyout.close"
                defaultMessage="Close"
              />
            </EuiButtonEmpty>
          </EuiFlexItem>
          {readOnly ? null : (
            <EuiFlexItem grow={false}>
              <EuiButton onClick={onClose} fill data-test-subj="workflowSettingsFlyoutDone">
                <FormattedMessage
                  id="workflows.workflowSettingsFlyout.done"
                  defaultMessage="Done"
                />
              </EuiButton>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
};
