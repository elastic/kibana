/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiConfirmModal,
  EuiEmptyPrompt,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
  EuiTextArea,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { type Document, isMap, parseDocument, stringify as stringifyYaml } from 'yaml';
import type { monaco } from '@kbn/code-editor';
import { CodeEditor } from '@kbn/code-editor';
import { i18n } from '@kbn/i18n';
import { YAML_LANG_ID } from '@kbn/monaco';
import {
  ensureWorkflowGraphEuiIcons,
  resolveNodeChipStyle,
  workflowsEditorChromeOverrides,
} from '@kbn/workflows-ui';
import { detectIndent } from '@kbn/workflows-yaml';
import { FlyoutMonacoFrame, getFlyoutMonacoEditorOptions } from './flyout_monaco_frame';
import { KqlConditionInput } from './kql_condition_input';
import { ScheduledTriggerFields } from './scheduled_trigger_fields';
import { StepValidatedFormRow } from './step_validated_form_row';
import { TriggerConnectorIdField } from './trigger_connector_id_field';
import { getConnectorTypeIdForTriggerEventId } from '../../../../common/triggers/connector_event_triggers';
import {
  findStepsReferencingInput,
  parseInputsToSchemaProperties,
  schemaPropertiesToJsonSchema,
  type SchemaPropertyField,
  SchemaPropertyList,
} from '../../../shared/ui/schema_property_builder';
import { StepIcon } from '../../../shared/ui/step_icons/step_icon';
import { triggerSchemas } from '../../../trigger_schemas';
import { useFormShare, WorkflowFormShareModal } from '../../share_form';
import { isStepFragmentDirty, parseStepFragment } from '../lib/parse_step_fragment';
import {
  readTriggerEventSettings,
  writeTriggerCondition,
  writeTriggerConnectorId,
} from '../lib/trigger_event_fragment';

ensureWorkflowGraphEuiIcons();

export interface TriggerConfigPanelProps {
  readonly triggerType: string;
  readonly triggerLabel: string;
  /** Trigger YAML fragment (a mapping) the panel starts from. */
  readonly initialFragment: string;
  /** Full workflow YAML — used to warn when renaming/deleting referenced inputs. */
  readonly workflowYaml?: string;
  /**
   * 'insert': a trigger the user just added, whose footer button removes it. 'edit': an existing
   * trigger, whose footer button puts it back as it was when the panel opened. Every edit is
   * applied as it is made either way.
   */
  readonly mode: 'insert' | 'edit';
  /** Closes the panel, keeping what is already applied: ✕ and Escape route here. */
  readonly onClose: () => void;
  /** Footer button: removes a new trigger, or restores the trigger the panel opened with. */
  readonly onRevert: () => void;
  /** Every valid draft, as it changes. */
  readonly onFragmentChange: (fragment: string) => void;
  /** Shows the trigger without letting the user change it; the footer only offers Close. */
  readonly readOnly?: boolean;
  /** Read-only footer action: show this trigger in the workflow's YAML. */
  readonly onOpenInYaml?: () => void;
  /**
   * Mount hook for the YAML tab's `CodeEditor` — the stateful shell uses this to validate the
   * fragment inside the full workflow (see `useStepFragmentYamlSupport`), not as a workflow of its own.
   */
  readonly onYamlEditorMount?: (editor: monaco.editor.IStandaloneCodeEditor) => void;
}

type ParametersMode = 'form' | 'yaml';

/** Triggers whose `inputs` is a JSON Schema the Inputs builder can edit. */
const hasInputsSchema = (triggerType: string): boolean =>
  triggerType === 'manual' || triggerType === 'form';

/** Sets a top-level string key on the trigger fragment, or removes it when `removeWhenEmpty`. */
const writeTriggerString = (
  fragment: string,
  key: string,
  value: string,
  indent: number,
  { removeWhenEmpty = false }: { removeWhenEmpty?: boolean } = {}
): string => {
  const doc = parseDocument(fragment);
  if (!isMap(doc.contents)) return fragment;
  if (removeWhenEmpty && value === '') {
    doc.contents.delete(key);
  } else {
    doc.set(key, value);
  }
  return doc.toString({ indent, lineWidth: 0 });
};

/**
 * Write JSON-Schema-shaped `inputs` onto the trigger fragment.
 * `required` is a parent-level array (JSON Schema), not a per-property flag.
 */
const writeManualInputs = (
  fragment: string,
  fields: readonly SchemaPropertyField[],
  indent: number
): string => {
  const doc = parseDocument(fragment);
  if (!isMap(doc.contents)) return fragment;
  const named = fields.filter((f) => f.name.trim());
  if (named.length === 0) {
    doc.contents.delete('inputs');
  } else {
    doc.set('inputs', doc.createNode(schemaPropertiesToJsonSchema(named)));
  }
  return doc.toString({ indent, lineWidth: 0 });
};

/**
 * The mapping a document holds, as plain data. A document without parse errors can still fail here:
 * an alias with no anchor, or an alias expanded too many times.
 */
const readMapping = (
  doc: Document
): { readonly js?: Record<string, unknown>; readonly error?: string } => {
  if (doc.errors.length > 0 || !isMap(doc.contents)) return { error: doc.errors[0]?.message };
  try {
    return { js: doc.toJS() as Record<string, unknown> };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
};

const writeScheduledWith = (
  fragment: string,
  withValue: Record<string, unknown>,
  indent: number
): string => {
  const doc = parseDocument(fragment);
  if (!isMap(doc.contents)) return fragment;
  doc.set('with', doc.createNode(withValue));
  return doc.toString({ indent, lineWidth: 0 });
};

/**
 * Edit-mode panel for a workflow trigger — same canvas-bounded shell as
 * {@link StepConfigPanel} (Form / YAML tabs). Manual triggers expose
 * an Inputs builder; scheduled triggers expose the interval field. Alert
 * triggers are read-only (event fields come from the detection rule).
 */
export function TriggerConfigPanel({
  triggerType,
  triggerLabel,
  initialFragment,
  workflowYaml = '',
  mode,
  onClose,
  onRevert,
  onFragmentChange,
  readOnly = false,
  onOpenInYaml,
  onYamlEditorMount,
}: TriggerConfigPanelProps) {
  const { euiTheme } = useEuiTheme();
  const [parametersMode, setParametersMode] = useState<ParametersMode>('form');
  const [fragment, setFragment] = useState(initialFragment);
  const indent = useMemo(() => detectIndent(initialFragment), [initialFragment]);
  const titleId = useGeneratedHtmlId({ prefix: 'workflowTriggerConfigTitle' });

  const chip = resolveNodeChipStyle(euiTheme, triggerType, true, {
    isSuccess: false,
    isFailed: false,
  });

  const [manualFields, setManualFields] = useState<SchemaPropertyField[]>([]);
  const [inputsJsonDraft, setInputsJsonDraft] = useState('');
  // The raw schema editor stays for as long as it is being edited: the form takes over when the
  // panel opens or the Form tab is entered again, not on a keystroke that happens to leave a
  // schema the form could take (an emptied editor, a half-typed one).
  const [editingRawInputs, setEditingRawInputs] = useState(false);

  useEffect(() => {
    setFragment(initialFragment);
    setParametersMode('form');
    if (!hasInputsSchema(triggerType)) {
      setManualFields([]);
      setInputsJsonDraft('');
      setEditingRawInputs(false);
      return;
    }
    const { js } = readMapping(parseDocument(initialFragment));
    const nextInputs = parseInputsToSchemaProperties(js?.inputs);
    const unsupported = nextInputs === 'unsupported' && Boolean(js?.inputs);
    setEditingRawInputs(unsupported);
    if (Array.isArray(nextInputs)) {
      setManualFields(nextInputs);
      setInputsJsonDraft('');
    } else if (unsupported) {
      setManualFields([]);
      setInputsJsonDraft(stringifyYaml(js?.inputs, { lineWidth: 0 }));
    } else {
      setManualFields([]);
      setInputsJsonDraft('');
    }
  }, [initialFragment, triggerType]);

  const parsed = useMemo(() => {
    const { js, error } = readMapping(parseDocument(fragment));
    return { valid: js !== undefined, js, error };
  }, [fragment]);

  const isUnsupportedInputs = useMemo(() => {
    if (!hasInputsSchema(triggerType) || !parsed.js) return false;
    return parseInputsToSchemaProperties(parsed.js.inputs) === 'unsupported';
  }, [triggerType, parsed.js]);

  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);

  // Edits are applied as they are made, so closing only needs to ask when the draft could not be
  // applied (YAML that does not parse): that is the one thing closing would lose.
  const handleClose = useCallback(() => {
    if (!readOnly && !parsed.valid) {
      setShowDiscardConfirm(true);
      return;
    }
    onClose();
  }, [readOnly, parsed.valid, onClose]);

  useEffect(() => {
    if (!readOnly && parsed.valid) onFragmentChange(fragment);
  }, [readOnly, parsed.valid, fragment, onFragmentChange]);

  const initialParsed = useMemo(() => parseStepFragment(initialFragment), [initialFragment]);
  const isDirty = useMemo(
    () => isStepFragmentDirty(parseStepFragment(fragment), initialParsed),
    [fragment, initialParsed]
  );

  const syncManualFieldsToFragment = useCallback(
    (fields: readonly SchemaPropertyField[]) => {
      setManualFields([...fields]);
      setFragment((current) => writeManualInputs(current, fields, indent));
    },
    [indent]
  );

  const handleInputsJsonChange = useCallback(
    (value: string) => {
      setInputsJsonDraft(value);
      const doc = parseDocument(value);
      if (doc.errors.length > 0) return;
      const root = parseDocument(fragment);
      if (!isMap(root.contents)) return;
      try {
        doc.toJS();
      } catch {
        // An alias with no anchor: not a schema yet.
        return;
      }
      root.set('inputs', doc.contents);
      setFragment(root.toString({ indent, lineWidth: 0 }));
    },
    [fragment, indent]
  );

  const handleScheduleChange = useCallback(
    (withValue: Record<string, unknown>) =>
      setFragment((current) => writeScheduledWith(current, withValue, indent)),
    [indent]
  );

  const handleConnectorIdChange = useCallback(
    (connectorId: string | undefined) =>
      setFragment((current) => writeTriggerConnectorId(current, connectorId ?? '', indent)),
    [indent]
  );

  const handleConditionChange = useCallback(
    (condition: string) =>
      setFragment((current) => writeTriggerCondition(current, condition, indent)),
    [indent]
  );

  const findReferencingSteps = useCallback(
    (name: string) => findStepsReferencingInput(workflowYaml, name),
    [workflowYaml]
  );

  const setParametersModeAndHydrate = useCallback(
    (nextMode: ParametersMode) => {
      setParametersMode(nextMode);
      if (nextMode !== 'form' || !hasInputsSchema(triggerType)) return;
      // Re-read inputs from YAML when returning from the YAML tab so form
      // state picks up external edits — without doing this on every form
      // keystroke (that remounted accordions and collapsed them).
      const result = parseInputsToSchemaProperties(parsed.js?.inputs);
      if (Array.isArray(result)) {
        setManualFields(result);
        setInputsJsonDraft('');
        setEditingRawInputs(false);
      } else if (result === 'unsupported' && parsed.js?.inputs) {
        setManualFields([]);
        setInputsJsonDraft(stringifyYaml(parsed.js.inputs, { lineWidth: 0 }));
        setEditingRawInputs(true);
      }
    },
    [parsed.js, triggerType]
  );

  const editorModeOptions: Array<{ id: ParametersMode; iconType: string; label: string }> = [
    {
      id: 'form',
      iconType: 'workflow',
      label: i18n.translate('workflows.triggerConfigPanel.formTab', {
        defaultMessage: 'Form',
      }),
    },
    {
      id: 'yaml',
      iconType: 'code',
      label: i18n.translate('workflows.triggerConfigPanel.yamlTab', {
        defaultMessage: 'YAML',
      }),
    },
  ];

  const isBuilderMode = parametersMode === 'form';
  const closeLabel = i18n.translate('workflows.triggerConfigPanel.close', {
    defaultMessage: 'Close',
  });

  const discardTitle = i18n.translate('workflows.triggerConfigPanel.discardTitle', {
    defaultMessage: 'Discard changes to this trigger?',
  });

  const showManualInputs = hasInputsSchema(triggerType);
  const isForm = triggerType === 'form';
  const formShare = useFormShare();
  const draftFormId =
    typeof parsed.js?.id === 'string' && parsed.js.id !== '' ? parsed.js.id : 'default';

  const handleFormTitleChange = useCallback(
    (value: string) =>
      setFragment((current) => writeTriggerString(current, 'title', value, indent)),
    [indent]
  );
  const handleFormDescriptionChange = useCallback(
    (value: string) =>
      setFragment((current) =>
        writeTriggerString(current, 'description', value, indent, { removeWhenEmpty: true })
      ),
    [indent]
  );
  const showScheduledSettings = triggerType === 'scheduled';
  // An event trigger: a connector's event (`github.issues`) or a registered one, which can be
  // narrowed with a KQL condition on the event.
  const eventConnectorType = useMemo(
    () => getConnectorTypeIdForTriggerEventId(triggerType),
    [triggerType]
  );
  const eventDefinition = useMemo(
    () => triggerSchemas.getTriggerDefinition(triggerType),
    [triggerType]
  );
  const showEventSettings =
    !showManualInputs &&
    !showScheduledSettings &&
    (eventConnectorType !== undefined || eventDefinition !== undefined);
  const eventSettings = useMemo(() => readTriggerEventSettings(parsed.js), [parsed.js]);

  return (
    <div
      role="presentation"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          handleClose();
        }
      }}
      css={{ display: 'contents' }}
    >
      <div
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        data-test-subj="workflowTriggerConfigPanel"
        css={{
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          minHeight: 0,
          position: 'relative',
          background: euiTheme.colors.backgroundBasePlain,
        }}
      >
        <div
          css={{
            flex: '0 0 auto',
            borderBottom: `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBaseSubdued}`,
            paddingBottom: 0,
          }}
        >
          <div
            css={{
              display: 'flex',
              alignItems: 'center',
              gap: euiTheme.size.m,
              // Leave room on the right for the absolutely positioned ✕.
              // No bottom padding — tabs sit flush under the title row.
              padding: `${euiTheme.size.base} ${euiTheme.size.xl} 0 ${euiTheme.size.base}`,
            }}
          >
            <div
              css={{
                display: 'flex',
                alignItems: 'center',
                gap: euiTheme.size.m,
                minWidth: 0,
                flex: '1 1 auto',
              }}
            >
              <span
                css={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: euiTheme.size.xxl,
                  height: euiTheme.size.xxl,
                  flex: '0 0 auto',
                  borderRadius: euiTheme.border.radius.small,
                  border: `1px solid ${chip.border}`,
                  background: chip.background,
                }}
              >
                {/*
                Match canvas / Actions menu glyph tinting: mask-based StepIcons
                honor `iconColor`, but EUI glyphs need the SVG fill wrapper used
                by NodeStepIcon.
              */}
                <span
                  css={[
                    { color: chip.iconColor, display: 'inline-flex', lineHeight: 0 },
                    chip.iconColor ? { '& svg, & svg *': { fill: chip.iconColor } } : undefined,
                  ]}
                >
                  <StepIcon
                    stepType={triggerType}
                    executionStatus={undefined}
                    size="m"
                    iconColor={chip.iconColor}
                    color={chip.iconColor}
                  />
                </span>
              </span>
              <EuiTitle size="xxs">
                <h2
                  id={titleId}
                  css={{
                    margin: 0,
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  data-test-subj="workflowTriggerConfigPanelTitle"
                >
                  {triggerLabel}
                </h2>
              </EuiTitle>
            </div>
          </div>
          <EuiToolTip content={closeLabel} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="cross"
              color="text"
              aria-label={closeLabel}
              onClick={handleClose}
              data-test-subj="workflowTriggerConfigPanelClose"
              css={{
                position: 'absolute',
                top: euiTheme.size.s,
                right: euiTheme.size.s,
                zIndex: 1,
              }}
            />
          </EuiToolTip>
          <EuiTabs
            size="s"
            bottomBorder={false}
            data-test-subj="workflowTriggerConfigPanelTabs"
            aria-label={i18n.translate('workflows.triggerConfigPanel.editorModeLegend', {
              defaultMessage: 'Trigger editor mode',
            })}
            css={{
              paddingInline: euiTheme.size.base,
              marginBlockStart: 0,
            }}
          >
            {editorModeOptions.map((option) => (
              <EuiTab
                key={option.id}
                isSelected={parametersMode === option.id}
                onClick={() => setParametersModeAndHydrate(option.id)}
                prepend={<EuiIcon type={option.iconType} aria-hidden />}
                data-test-subj={`workflowTriggerConfigPanelView-${option.id}`}
              >
                {option.label}
              </EuiTab>
            ))}
          </EuiTabs>
        </div>

        <div
          css={{
            flex: '1 1 auto',
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          <div
            css={{
              display: 'flex',
              flexDirection: 'column',
              flex: '1 1 auto',
              minHeight: 0,
              width: '100%',
            }}
          >
            {!isBuilderMode ? (
              <FlyoutMonacoFrame minHeight={200}>
                <CodeEditor
                  languageId={YAML_LANG_ID}
                  chromeOverrides={workflowsEditorChromeOverrides}
                  value={fragment}
                  onChange={setFragment}
                  editorDidMount={onYamlEditorMount}
                  height="100%"
                  aria-label={i18n.translate('workflows.triggerConfigPanel.yamlAriaLabel', {
                    defaultMessage: 'Trigger YAML',
                  })}
                  options={{
                    ...getFlyoutMonacoEditorOptions(euiTheme, { tabSize: indent }),
                    readOnly,
                  }}
                  dataTestSubj="workflowTriggerConfigPanelYaml"
                />
              </FlyoutMonacoFrame>
            ) : (
              <div
                css={{
                  flex: '1 1 auto',
                  minHeight: 0,
                  width: '100%',
                  overflow: 'auto',
                }}
              >
                <div
                  css={{
                    display: 'flex',
                    flexDirection: 'column',
                    padding: euiTheme.size.base,
                    boxSizing: 'border-box',
                  }}
                >
                  {!parsed.valid ? (
                    <EuiText
                      size="s"
                      color="danger"
                      data-test-subj="workflowTriggerConfigPanelInvalid"
                    >
                      {i18n.translate('workflows.triggerConfigPanel.invalidYaml', {
                        defaultMessage: 'Fix the YAML to edit this trigger as a form. {error}',
                        values: { error: parsed.error ?? '' },
                      })}
                    </EuiText>
                  ) : showManualInputs ? (
                    <div css={{ display: 'flex', flexDirection: 'column', gap: euiTheme.size.m }}>
                      {isForm ? (
                        <FormShareSection
                          formShare={formShare}
                          draftFormId={draftFormId}
                          isDirty={isDirty}
                        />
                      ) : null}
                      {isForm ? (
                        <FormTriggerSettings
                          title={typeof parsed.js?.title === 'string' ? parsed.js.title : ''}
                          description={
                            typeof parsed.js?.description === 'string' ? parsed.js.description : ''
                          }
                          onTitleChange={handleFormTitleChange}
                          onDescriptionChange={handleFormDescriptionChange}
                          readOnly={readOnly}
                        />
                      ) : null}
                      <div data-test-subj="workflowTriggerConfigPanelInputs">
                        {isUnsupportedInputs || editingRawInputs ? (
                          <FlyoutMonacoFrame height={280} variant="inset">
                            <CodeEditor
                              languageId={YAML_LANG_ID}
                              chromeOverrides={workflowsEditorChromeOverrides}
                              value={inputsJsonDraft}
                              onChange={handleInputsJsonChange}
                              height="100%"
                              aria-label={i18n.translate(
                                'workflows.triggerConfigPanel.inputsSchemaAriaLabel',
                                { defaultMessage: 'Inputs JSON Schema' }
                              )}
                              options={{
                                ...getFlyoutMonacoEditorOptions(euiTheme, { tabSize: indent }),
                                readOnly,
                              }}
                              dataTestSubj="workflowTriggerConfigPanelInputsSchema"
                            />
                          </FlyoutMonacoFrame>
                        ) : (
                          <SchemaPropertyList
                            properties={manualFields}
                            onChange={syncManualFieldsToFragment}
                            findReferencingSteps={findReferencingSteps}
                            dataTestSubjPrefix="workflowTriggerConfigInput"
                            readOnly={readOnly}
                            referencePrefix={isForm ? 'form.inputs' : 'inputs'}
                          />
                        )}
                      </div>
                    </div>
                  ) : showScheduledSettings ? (
                    <ScheduledTriggerFields
                      value={parsed.js?.with}
                      readOnly={readOnly}
                      onChange={handleScheduleChange}
                    />
                  ) : showEventSettings ? (
                    <div
                      data-test-subj="workflowTriggerConfigPanelEventSettings"
                      css={{ display: 'flex', flexDirection: 'column', gap: euiTheme.size.m }}
                    >
                      {eventConnectorType !== undefined ? (
                        <StepValidatedFormRow
                          label={i18n.translate('workflows.triggerConfigPanel.connectorLabel', {
                            defaultMessage: 'Connector',
                          })}
                          description={i18n.translate(
                            'workflows.triggerConfigPanel.connectorDescription',
                            {
                              defaultMessage:
                                'Start this workflow for events from this connector, or from every connector of the type.',
                            }
                          )}
                          isInvalid={false}
                          fullWidth
                          display="row"
                        >
                          <TriggerConnectorIdField
                            connectorType={eventConnectorType}
                            value={eventSettings.connectorId}
                            onChange={(connectorId) => handleConnectorIdChange(connectorId)}
                            readOnly={readOnly}
                            testSubj="workflowTriggerConfigConnectorId"
                          />
                        </StepValidatedFormRow>
                      ) : null}
                      <StepValidatedFormRow
                        label={i18n.translate('workflows.triggerConfigPanel.conditionLabel', {
                          defaultMessage: 'Condition',
                        })}
                        description={i18n.translate(
                          'workflows.triggerConfigPanel.conditionDescription',
                          {
                            defaultMessage:
                              'Start this workflow only when this condition is true for the event.',
                          }
                        )}
                        isInvalid={false}
                        fullWidth
                        display="row"
                      >
                        <KqlConditionInput
                          value={eventSettings.condition}
                          onChange={handleConditionChange}
                          eventSchema={eventDefinition?.eventSchema}
                          ariaLabel={i18n.translate(
                            'workflows.triggerConfigPanel.conditionAriaLabel',
                            { defaultMessage: 'Condition' }
                          )}
                          placeholder={i18n.translate(
                            'workflows.triggerConfigPanel.conditionPlaceholder',
                            { defaultMessage: 'Type a KQL condition on the event' }
                          )}
                          readOnly={readOnly}
                          testSubj="workflowTriggerConfigCondition"
                        />
                      </StepValidatedFormRow>
                    </div>
                  ) : (
                    <EuiEmptyPrompt
                      paddingSize="m"
                      titleSize="xs"
                      iconType="checkCircleFill"
                      title={
                        <h3>
                          {i18n.translate('workflows.triggerConfigPanel.alertEmptyTitle', {
                            defaultMessage: 'No configuration needed',
                          })}
                        </h3>
                      }
                      body={
                        <EuiText size="s" color="subdued">
                          {i18n.translate('workflows.triggerConfigPanel.alertInfo', {
                            defaultMessage:
                              'Alert triggers run when a matching detection rule fires. Event fields come from the detection rule — they are not defined here.',
                          })}
                        </EuiText>
                      }
                      data-test-subj="workflowTriggerConfigPanelAlertInfo"
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <div
          css={{
            flex: '0 0 auto',
            borderTop: `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBaseSubdued}`,
            paddingBlock: euiTheme.size.base,
            paddingInline: euiTheme.size.base,
          }}
        >
          <EuiFlexGroup justifyContent="flexEnd" gutterSize="m" responsive={false}>
            {readOnly && onOpenInYaml ? (
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  iconType="code"
                  onClick={onOpenInYaml}
                  data-test-subj="workflowTriggerConfigPanelOpenInYaml"
                >
                  {i18n.translate('workflows.triggerConfigPanel.openInYaml', {
                    defaultMessage: 'Open in YAML',
                  })}
                </EuiButtonEmpty>
              </EuiFlexItem>
            ) : null}
            <EuiFlexItem grow={false}>
              {readOnly ? (
                <EuiButtonEmpty
                  onClick={onClose}
                  data-test-subj="workflowTriggerConfigPanelFooterClose"
                >
                  {closeLabel}
                </EuiButtonEmpty>
              ) : mode === 'insert' ? (
                <EuiButtonEmpty
                  color="danger"
                  iconType="trash"
                  onClick={onRevert}
                  data-test-subj="workflowTriggerConfigPanelRemoveTrigger"
                >
                  {i18n.translate('workflows.triggerConfigPanel.removeTrigger', {
                    defaultMessage: 'Remove trigger',
                  })}
                </EuiButtonEmpty>
              ) : (
                <EuiButtonEmpty
                  iconType="undo"
                  onClick={onRevert}
                  isDisabled={!isDirty}
                  data-test-subj="workflowTriggerConfigPanelResetTrigger"
                >
                  {i18n.translate('workflows.triggerConfigPanel.resetTrigger', {
                    defaultMessage: 'Reset trigger',
                  })}
                </EuiButtonEmpty>
              )}
            </EuiFlexItem>
          </EuiFlexGroup>
        </div>

        {showDiscardConfirm ? (
          <EuiConfirmModal
            title={discardTitle}
            aria-label={discardTitle}
            onCancel={() => setShowDiscardConfirm(false)}
            onConfirm={() => {
              setShowDiscardConfirm(false);
              onClose();
            }}
            cancelButtonText={i18n.translate('workflows.triggerConfigPanel.keepEditing', {
              defaultMessage: 'Keep editing',
            })}
            confirmButtonText={i18n.translate('workflows.triggerConfigPanel.discard', {
              defaultMessage: 'Discard',
            })}
            buttonColor="danger"
            defaultFocusedButton="cancel"
            data-test-subj="workflowTriggerConfigPanelDiscardModal"
          >
            <EuiText size="s">
              {i18n.translate('workflows.triggerConfigPanel.discardInvalidBody', {
                defaultMessage:
                  "This draft has errors and wasn't applied to the trigger. Closing now will discard it.",
              })}
            </EuiText>
          </EuiConfirmModal>
        ) : null}
      </div>
    </div>
  );
}

interface FormTriggerSettingsProps {
  readonly title: string;
  readonly description: string;
  readonly onTitleChange: (value: string) => void;
  readonly onDescriptionChange: (value: string) => void;
  readonly readOnly: boolean;
}

/** Title and description the hosted form shows above its fields. */
const FormTriggerSettings = ({
  title,
  description,
  onTitleChange,
  onDescriptionChange,
  readOnly,
}: FormTriggerSettingsProps) => (
  <>
    <StepValidatedFormRow
      label={i18n.translate('workflows.triggerConfigPanel.formTitleLabel', {
        defaultMessage: 'Form title',
      })}
      isInvalid={title.trim() === ''}
      error={i18n.translate('workflows.triggerConfigPanel.formTitleRequired', {
        defaultMessage: 'A form needs a title.',
      })}
      fullWidth
      display="row"
    >
      <EuiFieldText
        value={title}
        onChange={(e) => onTitleChange(e.target.value)}
        readOnly={readOnly}
        isInvalid={title.trim() === ''}
        fullWidth
        compressed
        data-test-subj="workflowTriggerConfigFormTitle"
      />
    </StepValidatedFormRow>
    <StepValidatedFormRow
      label={i18n.translate('workflows.triggerConfigPanel.formDescriptionLabel', {
        defaultMessage: 'Description',
      })}
      description={i18n.translate('workflows.triggerConfigPanel.formDescriptionHelp', {
        defaultMessage: 'Shown under the title on the form.',
      })}
      isInvalid={false}
      fullWidth
      display="row"
    >
      <EuiTextArea
        value={description}
        onChange={(e) => onDescriptionChange(e.target.value)}
        readOnly={readOnly}
        rows={2}
        fullWidth
        compressed
        data-test-subj="workflowTriggerConfigFormDescription"
      />
    </StepValidatedFormRow>
  </>
);

interface FormShareSectionProps {
  readonly formShare: ReturnType<typeof useFormShare>;
  readonly draftFormId: string;
  readonly isDirty: boolean;
}

/**
 * Sharing lives with the form trigger: the form serves the saved definition, so sharing needs a
 * saved form trigger with the same id as the draft.
 */
const FormShareSection = ({ formShare, draftFormId, isDirty }: FormShareSectionProps) => {
  const { isEnabled, workflowId, serviceAccountId, canShare, savedFormId } = formShare;
  const isSaved = savedFormId !== undefined && savedFormId === draftFormId;
  if (!isEnabled || (isSaved && !canShare)) return null;

  return (
    <div data-test-subj="workflowTriggerConfigFormSharing">
      <EuiTitle size="xxs">
        <h3>
          {i18n.translate('workflows.triggerConfigPanel.formSharingLabel', {
            defaultMessage: 'Sharing',
          })}
        </h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      {!isSaved || !workflowId || !savedFormId ? (
        <EuiText size="s" color="subdued" data-test-subj="workflowTriggerConfigFormSaveFirst">
          {i18n.translate('workflows.triggerConfigPanel.formSharingSaveFirst', {
            defaultMessage: 'Save the workflow to share this form.',
          })}
        </EuiText>
      ) : (
        <>
          {isDirty ? (
            <>
              <EuiText size="s" color="subdued">
                {i18n.translate('workflows.triggerConfigPanel.formSharingUnsaved', {
                  defaultMessage:
                    'The form shows the saved version. Save to publish these changes.',
                })}
              </EuiText>
              <EuiSpacer size="s" />
            </>
          ) : null}
          <WorkflowFormShareModal
            variant="panel"
            workflowId={workflowId}
            formId={savedFormId}
            serviceAccountId={serviceAccountId}
            onClose={() => {}}
          />
        </>
      )}
      <EuiHorizontalRule margin="m" />
    </div>
  );
};
