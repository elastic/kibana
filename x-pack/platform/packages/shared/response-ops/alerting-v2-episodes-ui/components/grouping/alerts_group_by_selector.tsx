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
  EuiComboBox,
  EuiContextMenu,
  EuiContextMenuItem,
  EuiDataGridToolbarControl,
  EuiForm,
  EuiFormRow,
  EuiPopover,
  EuiSpacer,
  EuiToolTip,
  useEuiTheme,
  type EuiComboBoxOptionOption,
  type EuiContextMenuPanelDescriptor,
  type EuiContextMenuPanelItemDescriptor,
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
  getAlertsGroupByPanelTitle,
} from '../translations';

const OPTIONS_PANEL_ID = 'groupByOptionsPanel';
const CUSTOM_FIELD_PANEL_ID = 'customFieldPanel';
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
  'data-test-subj'?: string;
}

export const AlertsGroupBySelector = ({
  groupBy,
  onGroupByChange,
  http,
  alerts,
  'data-test-subj': dataTestSubj,
}: AlertsGroupBySelectorProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const [sessionCustomFields, setSessionCustomFields] = useState<string[]>([]);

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

  const rememberCustomFields = useCallback((fields: readonly string[]) => {
    const customFields = fields.filter((field) => !isAlertGroupByPreset(field));
    if (customFields.length === 0) {
      return;
    }
    setSessionCustomFields((prev) => {
      const missing = customFields.filter((field) => !prev.includes(field));
      return missing.length > 0 ? [...prev, ...missing] : prev;
    });
  }, []);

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
    setIsPopoverOpen(false);
  }, [effectiveGroupBy.length, onGroupByChange, rememberCustomFields, visibleCustomFields]);

  const handleAddCustomField = useCallback(
    (field: string) => {
      rememberCustomFields([...visibleCustomFields, field]);
      if (effectiveGroupBy.length < MAX_GROUPING_LEVELS && !effectiveGroupBy.includes(field)) {
        onGroupByChange([...effectiveGroupBy, field]);
      }
      setIsPopoverOpen(false);
    },
    [effectiveGroupBy, onGroupByChange, rememberCustomFields, visibleCustomFields]
  );

  const panels = useMemo<EuiContextMenuPanelDescriptor[]>(() => {
    const isAtMaxLevels = effectiveGroupBy.length >= MAX_GROUPING_LEVELS;

    const buildFieldItem = (field: string): EuiContextMenuPanelItemDescriptor => {
      const isSelected = effectiveGroupBy.includes(field);
      return {
        key: `option-${field}`,
        renderItem: () => (
          <EuiContextMenuItem
            data-test-subj={`alertsGroupByOption-${field}`}
            role="menuitemcheckbox"
            aria-checked={isSelected}
            icon={isSelected ? 'check' : 'empty'}
            disabled={isAtMaxLevels && !isSelected}
            onClick={() => toggleField(field)}
          >
            {getGroupByFieldLabel(field)}
          </EuiContextMenuItem>
        ),
      };
    };

    return [
      {
        id: OPTIONS_PANEL_ID,
        title: getAlertsGroupByPanelTitle(MAX_GROUPING_LEVELS),
        width: OPTIONS_PANEL_WIDTH,
        items: [
          {
            key: 'option-none',
            renderItem: () => (
              <EuiContextMenuItem
                data-test-subj="alertsGroupByOption-none"
                role="menuitemcheckbox"
                aria-checked={effectiveGroupBy.length === 0}
                icon={effectiveGroupBy.length === 0 ? 'check' : 'empty'}
                onClick={handleSelectNone}
              >
                {ALERTS_GROUP_BY_OPTION_NONE}
              </EuiContextMenuItem>
            ),
          },
          ...ALERT_GROUP_BY_PRESETS.map(buildFieldItem),
          ...visibleCustomFields.map(buildFieldItem),
          {
            'data-test-subj': 'alertsGroupByOption-custom',
            name: ALERTS_GROUP_BY_OPTION_CUSTOM_FIELD,
            icon: 'empty',
            disabled: isAtMaxLevels,
            panel: CUSTOM_FIELD_PANEL_ID,
            hasPanel: true,
          },
        ],
      },
      {
        id: CUSTOM_FIELD_PANEL_ID,
        title: ALERTS_GROUP_BY_CUSTOM_PANEL_TITLE,
        width: CUSTOM_FIELD_PANEL_WIDTH,
        content: (
          <CustomFieldPanel
            existingFieldKeys={existingFieldKeys}
            http={http}
            alerts={alerts}
            onSubmit={handleAddCustomField}
          />
        ),
      },
    ];
  }, [
    alerts,
    effectiveGroupBy,
    existingFieldKeys,
    handleAddCustomField,
    handleSelectNone,
    http,
    toggleField,
    visibleCustomFields,
  ]);

  const selectedSummary = useMemo(
    () => effectiveGroupBy.map(getGroupByFieldLabel).join(', '),
    [effectiveGroupBy]
  );

  const togglePopover = useCallback(() => setIsPopoverOpen((open) => !open), []);
  const closePopover = useCallback(() => setIsPopoverOpen(false), []);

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
      <EuiContextMenu
        initialPanelId={OPTIONS_PANEL_ID}
        panels={panels}
        data-test-subj="alertsGroupByContextMenu"
      />
    </EuiPopover>
  );
};
