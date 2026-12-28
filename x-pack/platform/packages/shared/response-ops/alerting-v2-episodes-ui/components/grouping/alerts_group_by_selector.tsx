/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiButton,
  EuiCheckboxControl,
  EuiComboBox,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiDataGridToolbarControl,
  EuiDragDropContext,
  EuiDraggable,
  EuiDroppable,
  EuiFlexGroup,
  EuiFlexItem,
  EuiForm,
  EuiFormRow,
  EuiHorizontalRule,
  EuiIcon,
  EuiPanel,
  EuiPopover,
  EuiSpacer,
  EuiToolTip,
  euiDragDropReorder,
  useEuiTheme,
  type DropResult,
  type EuiComboBoxOptionOption,
} from '@elastic/eui';
import type { HttpStart } from '@kbn/core-http-browser';
import { useAlertGroupableFields } from '../../hooks/use_alert_groupable_fields';
import type { AlertEpisode } from '../../queries/episodes_query';
import {
  ALERT_GROUP_BY_PRESETS,
  getGroupByFieldLabel,
  isAlertGroupByPreset,
  MAX_GROUPING_LEVELS,
  normalizeGroupByFields,
} from '../../utils/alert_grouping';
import {
  ALERTS_GROUP_BY_BUTTON_LABEL,
  ALERTS_GROUP_BY_CUSTOM_FIELD_ADD_BUTTON,
  ALERTS_GROUP_BY_CUSTOM_FIELD_HELP_TEXT,
  ALERTS_GROUP_BY_CUSTOM_FIELD_LABEL,
  ALERTS_GROUP_BY_CUSTOM_FIELD_PLACEHOLDER,
  ALERTS_GROUP_BY_CUSTOM_PANEL_TITLE,
  ALERTS_GROUP_BY_OPTION_CUSTOM_FIELD,
  ALERTS_GROUP_BY_OPTION_NONE,
  ALERTS_GROUP_BY_POPOVER_ARIA_LABEL,
  getAlertsGroupByButtonTooltip,
  getAlertsGroupByDragHandleAriaLabel,
  getAlertsGroupByPanelTitle,
} from '../translations';

type GroupByPanelView = 'options' | 'custom';
const SELECTED_DROPPABLE_ID = 'alertsGroupBySelectedOrder';
const OPTIONS_PANEL_WIDTH = 260;
const CUSTOM_FIELD_PANEL_WIDTH = 440;

interface CustomFieldPanelProps {
  existingFieldKeys: ReadonlySet<string>;
  http: HttpStart;
  alerts?: readonly AlertEpisode[];
  onSubmit: (field: string) => void;
}

const CustomFieldPanel = ({ existingFieldKeys, http, alerts, onSubmit }: CustomFieldPanelProps) => {
  const { euiTheme } = useEuiTheme();
  const [selectedOptions, setSelectedOptions] = useState<EuiComboBoxOptionOption[]>([]);

  const { fields, isLoading } = useAlertGroupableFields({
    http,
    alerts,
  });

  const options = useMemo<EuiComboBoxOptionOption[]>(
    () =>
      fields.filter((field) => !existingFieldKeys.has(field)).map((field) => ({ label: field })),
    [existingFieldKeys, fields]
  );

  const handleSubmit = useCallback(
    (event: React.FormEvent) => {
      event.preventDefault();
      const selected = selectedOptions[0]?.label;
      if (selected) {
        setSelectedOptions([]);
        onSubmit(selected);
      }
    },
    [onSubmit, selectedOptions]
  );

  return (
    <div
      data-test-subj="alertsGroupByCustomFieldPanel"
      css={css`
        padding: ${euiTheme.size.m};
      `}
    >
      <EuiForm component="form" onSubmit={handleSubmit}>
        <EuiFormRow
          label={ALERTS_GROUP_BY_CUSTOM_FIELD_LABEL}
          helpText={ALERTS_GROUP_BY_CUSTOM_FIELD_HELP_TEXT}
          display="rowCompressed"
          fullWidth
        >
          <EuiComboBox
            data-test-subj="alertsGroupByCustomFieldComboBox"
            placeholder={ALERTS_GROUP_BY_CUSTOM_FIELD_PLACEHOLDER}
            singleSelection={{ asPlainText: true }}
            isClearable={false}
            isLoading={isLoading}
            fullWidth
            options={options}
            selectedOptions={selectedOptions}
            onChange={setSelectedOptions}
          />
        </EuiFormRow>
        <EuiSpacer size="s" />
        <EuiButton
          type="submit"
          size="s"
          fill
          disabled={selectedOptions.length === 0}
          data-test-subj="alertsGroupByCustomFieldAddButton"
        >
          {ALERTS_GROUP_BY_CUSTOM_FIELD_ADD_BUTTON}
        </EuiButton>
      </EuiForm>
    </div>
  );
};

export interface AlertsGroupBySelectorProps {
  groupBy: readonly string[];
  onGroupByChange: (nextGroupBy: string[]) => void;
  http: HttpStart;
  alerts?: readonly AlertEpisode[];
  isOpen?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
  customFields?: readonly string[];
  onCustomFieldsChange?: (nextCustomFields: string[]) => void;
  'data-test-subj'?: string;
}

export const AlertsGroupBySelector = ({
  groupBy,
  onGroupByChange,
  http,
  alerts,
  isOpen: controlledIsOpen,
  onOpenChange,
  customFields: controlledCustomFields,
  onCustomFieldsChange,
  'data-test-subj': dataTestSubj,
}: AlertsGroupBySelectorProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const [uncontrolledIsOpen, setUncontrolledIsOpen] = useState(false);
  const [activePanel, setActivePanel] = useState<GroupByPanelView>('options');
  const [uncontrolledCustomFields, setUncontrolledCustomFields] = useState<string[]>([]);

  const isPopoverOpen = controlledIsOpen ?? uncontrolledIsOpen;
  const sessionCustomFields = controlledCustomFields ?? uncontrolledCustomFields;

  const effectiveGroupBy = useMemo(() => normalizeGroupByFields(groupBy), [groupBy]);

  const visibleCustomFields = useMemo(() => {
    const ordered = [...sessionCustomFields];
    const seen = new Set(ordered);
    for (const field of effectiveGroupBy) {
      if (!isAlertGroupByPreset(field) && !seen.has(field)) {
        seen.add(field);
        ordered.push(field);
      }
    }
    return ordered;
  }, [effectiveGroupBy, sessionCustomFields]);

  const existingFieldKeys = useMemo(
    () => new Set<string>([...ALERT_GROUP_BY_PRESETS, ...visibleCustomFields]),
    [visibleCustomFields]
  );

  const unselectedFields = useMemo(() => {
    const selectedSet = new Set(effectiveGroupBy);
    return [...ALERT_GROUP_BY_PRESETS, ...visibleCustomFields].filter(
      (field) => !selectedSet.has(field)
    );
  }, [effectiveGroupBy, visibleCustomFields]);

  const rememberCustomFields = useCallback(
    (fields: readonly string[]) => {
      const nextCustomFields = fields.filter((field) => !isAlertGroupByPreset(field));
      if (nextCustomFields.length === 0) {
        return;
      }
      const missing = nextCustomFields.filter((field) => !sessionCustomFields.includes(field));
      if (missing.length === 0) {
        return;
      }
      const merged = [...sessionCustomFields, ...missing];
      if (controlledCustomFields === undefined) {
        setUncontrolledCustomFields(merged);
      }
      onCustomFieldsChange?.(merged);
    },
    [controlledCustomFields, onCustomFieldsChange, sessionCustomFields]
  );

  const setPopoverOpen = useCallback(
    (nextOpen: boolean) => {
      if (controlledIsOpen === undefined) {
        setUncontrolledIsOpen(nextOpen);
      }
      onOpenChange?.(nextOpen);
      if (!nextOpen) {
        setActivePanel('options');
      }
    },
    [controlledIsOpen, onOpenChange]
  );

  const closePopover = useCallback(() => {
    setPopoverOpen(false);
  }, [setPopoverOpen]);

  const togglePopover = useCallback(() => {
    setPopoverOpen(!isPopoverOpen);
  }, [isPopoverOpen, setPopoverOpen]);

  const toggleField = useCallback(
    (field: string) => {
      if (effectiveGroupBy.includes(field)) {
        rememberCustomFields(visibleCustomFields);
        onGroupByChange(effectiveGroupBy.filter((item) => item !== field));
        return;
      }
      if (effectiveGroupBy.length >= MAX_GROUPING_LEVELS) {
        return;
      }
      onGroupByChange([...effectiveGroupBy, field]);
    },
    [effectiveGroupBy, onGroupByChange, rememberCustomFields, visibleCustomFields]
  );

  const handleSelectNone = useCallback(() => {
    rememberCustomFields(visibleCustomFields);
    if (effectiveGroupBy.length > 0) {
      onGroupByChange([]);
    }
  }, [effectiveGroupBy.length, onGroupByChange, rememberCustomFields, visibleCustomFields]);

  const handleAddCustomField = useCallback(
    (field: string) => {
      rememberCustomFields([...visibleCustomFields, field]);
      if (effectiveGroupBy.length < MAX_GROUPING_LEVELS && !effectiveGroupBy.includes(field)) {
        onGroupByChange([...effectiveGroupBy, field]);
      }
      setActivePanel('options');
    },
    [effectiveGroupBy, onGroupByChange, rememberCustomFields, visibleCustomFields]
  );

  const handleDragEnd = useCallback(
    ({ source, destination }: DropResult) => {
      if (!destination || source.index === destination.index) {
        return;
      }
      onGroupByChange(euiDragDropReorder(effectiveGroupBy, source.index, destination.index));
    },
    [effectiveGroupBy, onGroupByChange]
  );

  const selectedSummary = useMemo(
    () => effectiveGroupBy.map(getGroupByFieldLabel).join(', '),
    [effectiveGroupBy]
  );

  const isAtMaxLevels = effectiveGroupBy.length >= MAX_GROUPING_LEVELS;
  const isDragEnabled = effectiveGroupBy.length > 1;

  const optionLabelCss = useMemo(
    () => css`
      display: block;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    `,
    []
  );

  const dragHandleCss = useMemo(
    () => css`
      display: inline-flex;
      align-items: center;
      cursor: grab;
      padding: ${euiTheme.size.xs} ${euiTheme.size.s} ${euiTheme.size.xs} ${euiTheme.size.xs};
      border-radius: ${euiTheme.border.radius.control};

      &:hover {
        background-color: ${euiTheme.colors.backgroundBaseInteractiveHover};
      }
    `,
    [
      euiTheme.border.radius.control,
      euiTheme.colors.backgroundBaseInteractiveHover,
      euiTheme.size.s,
      euiTheme.size.xs,
    ]
  );

  const button = (
    <EuiToolTip
      content={
        effectiveGroupBy.length > 0 ? getAlertsGroupByButtonTooltip(selectedSummary) : undefined
      }
    >
      <EuiDataGridToolbarControl
        iconType="inspect"
        iconSize="m"
        color="text"
        onClick={togglePopover}
        badgeContent={effectiveGroupBy.length || undefined}
        css={css`
          block-size: ${euiTheme.size.xl};
          border: ${euiTheme.border.width.thin} solid
            ${euiTheme.colors.backgroundBaseFormsControlDisabled};
          border-radius: ${euiTheme.border.radius.control};
        `}
        data-test-subj={dataTestSubj ?? 'alertsGroupBySelectorButton'}
      >
        {ALERTS_GROUP_BY_BUTTON_LABEL}
      </EuiDataGridToolbarControl>
    </EuiToolTip>
  );

  return (
    <EuiPopover
      aria-label={ALERTS_GROUP_BY_POPOVER_ARIA_LABEL}
      button={button}
      isOpen={isPopoverOpen}
      closePopover={closePopover}
      panelPaddingSize="none"
      data-test-subj="alertsGroupByPopover"
    >
      {activePanel === 'custom' ? (
        <EuiContextMenuPanel
          title={ALERTS_GROUP_BY_CUSTOM_PANEL_TITLE}
          onClose={() => setActivePanel('options')}
          css={css`
            inline-size: ${CUSTOM_FIELD_PANEL_WIDTH}px;
          `}
          data-test-subj="alertsGroupByCustomFieldContextPanel"
        >
          <CustomFieldPanel
            existingFieldKeys={existingFieldKeys}
            http={http}
            alerts={alerts}
            onSubmit={handleAddCustomField}
          />
        </EuiContextMenuPanel>
      ) : (
        <EuiContextMenuPanel
          title={getAlertsGroupByPanelTitle(MAX_GROUPING_LEVELS)}
          css={css`
            inline-size: ${OPTIONS_PANEL_WIDTH}px;
          `}
          data-test-subj="alertsGroupByContextMenu"
        >
          <EuiContextMenuItem
            data-test-subj="alertsGroupByOption-none"
            icon={effectiveGroupBy.length === 0 ? 'check' : 'empty'}
            aria-pressed={effectiveGroupBy.length === 0}
            onClick={handleSelectNone}
          >
            {ALERTS_GROUP_BY_OPTION_NONE}
          </EuiContextMenuItem>

          {effectiveGroupBy.length > 0 ? (
            <EuiDragDropContext onDragEnd={handleDragEnd}>
              <EuiDroppable
                droppableId={SELECTED_DROPPABLE_ID}
                isDropDisabled={!isDragEnabled}
                data-test-subj="alertsGroupBySelectedList"
              >
                {effectiveGroupBy.map((field, index) => {
                  const label = getGroupByFieldLabel(field);
                  return (
                    <EuiDraggable
                      key={field}
                      draggableId={field}
                      index={index}
                      isDragDisabled={!isDragEnabled}
                      customDragHandle
                      hasInteractiveChildren
                      usePortal
                    >
                      {(provided, snapshot) => (
                        <EuiPanel
                          color={snapshot.isDragging ? 'plain' : 'transparent'}
                          hasBorder={false}
                          hasShadow={snapshot.isDragging}
                          paddingSize="none"
                          data-test-subj={`alertsGroupBySelectedItem-${field}`}
                        >
                          <EuiFlexGroup
                            alignItems="center"
                            justifyContent="spaceBetween"
                            gutterSize="none"
                            responsive={false}
                          >
                            <EuiFlexItem
                              css={css`
                                min-inline-size: 0;
                              `}
                            >
                              <EuiContextMenuItem
                                role="checkbox"
                                aria-checked={true}
                                icon={<EuiCheckboxControl checked />}
                                onClick={() => toggleField(field)}
                                data-test-subj={`alertsGroupByOption-${field}`}
                              >
                                <span css={optionLabelCss} title={label}>
                                  {label}
                                </span>
                              </EuiContextMenuItem>
                            </EuiFlexItem>
                            {isDragEnabled ? (
                              <EuiFlexItem grow={false}>
                                <span
                                  {...provided.dragHandleProps}
                                  css={dragHandleCss}
                                  aria-label={getAlertsGroupByDragHandleAriaLabel(label)}
                                  data-test-subj={`alertsGroupByDragHandle-${field}`}
                                >
                                  <EuiIcon type="dragVertical" color="subdued" aria-hidden="true" />
                                </span>
                              </EuiFlexItem>
                            ) : null}
                          </EuiFlexGroup>
                        </EuiPanel>
                      )}
                    </EuiDraggable>
                  );
                })}
              </EuiDroppable>
            </EuiDragDropContext>
          ) : null}

          {effectiveGroupBy.length > 0 && unselectedFields.length > 0 ? (
            <EuiHorizontalRule margin="xs" data-test-subj="alertsGroupByDivider" />
          ) : null}

          {unselectedFields.map((field) => {
            const label = getGroupByFieldLabel(field);
            return (
              <EuiContextMenuItem
                key={field}
                role="checkbox"
                aria-checked={false}
                disabled={isAtMaxLevels}
                icon={<EuiCheckboxControl checked={false} disabled={isAtMaxLevels} />}
                onClick={() => toggleField(field)}
                data-test-subj={`alertsGroupByOption-${field}`}
              >
                <span css={optionLabelCss} title={label}>
                  {label}
                </span>
              </EuiContextMenuItem>
            );
          })}

          <EuiContextMenuItem
            data-test-subj="alertsGroupByOption-custom"
            icon="empty"
            disabled={isAtMaxLevels}
            hasPanel
            onClick={() => setActivePanel('custom')}
          >
            {ALERTS_GROUP_BY_OPTION_CUSTOM_FIELD}
          </EuiContextMenuItem>
        </EuiContextMenuPanel>
      )}
    </EuiPopover>
  );
};
