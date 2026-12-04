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
import { useEpisodeGroupableFields } from '../../hooks/use_episode_groupable_fields';
import type { AlertEpisode } from '../../queries/episodes_query';
import {
  EPISODE_GROUP_BY_PRESETS,
  getGroupByFieldLabel,
  isEpisodeGroupByPreset,
  MAX_GROUPING_LEVELS,
  normalizeGroupByFields,
} from '../../utils/episode_grouping';
import {
  EPISODES_GROUP_BY_BUTTON_LABEL,
  EPISODES_GROUP_BY_CUSTOM_FIELD_ADD_BUTTON,
  EPISODES_GROUP_BY_CUSTOM_FIELD_HELP_TEXT,
  EPISODES_GROUP_BY_CUSTOM_FIELD_LABEL,
  EPISODES_GROUP_BY_CUSTOM_FIELD_PLACEHOLDER,
  EPISODES_GROUP_BY_CUSTOM_PANEL_TITLE,
  EPISODES_GROUP_BY_OPTION_CUSTOM_FIELD,
  EPISODES_GROUP_BY_OPTION_NONE,
  EPISODES_GROUP_BY_POPOVER_ARIA_LABEL,
  getEpisodesGroupByButtonTooltip,
  getEpisodesGroupByPanelTitle,
} from '../translations';

const OPTIONS_PANEL_ID = 'groupByOptionsPanel';
const CUSTOM_FIELD_PANEL_ID = 'customFieldPanel';
const OPTIONS_PANEL_WIDTH = 260;
const CUSTOM_FIELD_PANEL_WIDTH = 440;

interface CustomFieldPanelProps {
  existingFieldKeys: ReadonlySet<string>;
  http: HttpStart;
  episodes?: readonly AlertEpisode[];
  onSubmit: (field: string) => void;
}

const CustomFieldPanel = ({
  existingFieldKeys,
  http,
  episodes,
  onSubmit,
}: CustomFieldPanelProps) => {
  const { euiTheme } = useEuiTheme();
  const [selectedOptions, setSelectedOptions] = useState<EuiComboBoxOptionOption[]>([]);

  const { fields, isLoading } = useEpisodeGroupableFields({
    http,
    episodes,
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
        onSubmit(selected);
      }
    },
    [onSubmit, selectedOptions]
  );

  return (
    <div
      data-test-subj="episodesGroupByCustomFieldPanel"
      css={css`
        padding: ${euiTheme.size.m};
      `}
    >
      <EuiForm component="form" onSubmit={handleSubmit}>
        <EuiFormRow
          label={EPISODES_GROUP_BY_CUSTOM_FIELD_LABEL}
          helpText={EPISODES_GROUP_BY_CUSTOM_FIELD_HELP_TEXT}
          display="rowCompressed"
          fullWidth
        >
          <EuiComboBox
            data-test-subj="episodesGroupByCustomFieldComboBox"
            placeholder={EPISODES_GROUP_BY_CUSTOM_FIELD_PLACEHOLDER}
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
          data-test-subj="episodesGroupByCustomFieldAddButton"
        >
          {EPISODES_GROUP_BY_CUSTOM_FIELD_ADD_BUTTON}
        </EuiButton>
      </EuiForm>
    </div>
  );
};

export interface EpisodesGroupBySelectorProps {
  groupBy: readonly string[];
  onGroupByChange: (nextGroupBy: string[]) => void;
  http: HttpStart;
  episodes?: readonly AlertEpisode[];
  'data-test-subj'?: string;
}

export const EpisodesGroupBySelector = ({
  groupBy,
  onGroupByChange,
  http,
  episodes,
  'data-test-subj': dataTestSubj,
}: EpisodesGroupBySelectorProps) => {
  const { euiTheme } = useEuiTheme();
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const [sessionCustomFields, setSessionCustomFields] = useState<string[]>([]);

  const effectiveGroupBy = useMemo(() => normalizeGroupByFields(groupBy), [groupBy]);

  const visibleCustomFields = useMemo(() => {
    const ordered = [...sessionCustomFields];
    const seen = new Set(ordered);
    for (const field of effectiveGroupBy) {
      if (!isEpisodeGroupByPreset(field) && !seen.has(field)) {
        seen.add(field);
        ordered.push(field);
      }
    }
    return ordered;
  }, [effectiveGroupBy, sessionCustomFields]);

  const existingFieldKeys = useMemo(
    () => new Set<string>([...EPISODE_GROUP_BY_PRESETS, ...visibleCustomFields]),
    [visibleCustomFields]
  );

  const toggleField = useCallback(
    (field: string) => {
      if (effectiveGroupBy.includes(field)) {
        onGroupByChange(effectiveGroupBy.filter((item) => item !== field));
        return;
      }
      if (effectiveGroupBy.length >= MAX_GROUPING_LEVELS) {
        return;
      }
      onGroupByChange([...effectiveGroupBy, field]);
    },
    [effectiveGroupBy, onGroupByChange]
  );

  const handleSelectNone = useCallback(() => {
    if (effectiveGroupBy.length > 0) {
      onGroupByChange([]);
    }
    setIsPopoverOpen(false);
  }, [effectiveGroupBy.length, onGroupByChange]);

  const handleAddCustomField = useCallback(
    (field: string) => {
      setSessionCustomFields((prev) => (prev.includes(field) ? prev : [...prev, field]));
      if (effectiveGroupBy.length < MAX_GROUPING_LEVELS && !effectiveGroupBy.includes(field)) {
        onGroupByChange([...effectiveGroupBy, field]);
      }
      setIsPopoverOpen(false);
    },
    [effectiveGroupBy, onGroupByChange]
  );

  const panels = useMemo<EuiContextMenuPanelDescriptor[]>(() => {
    const isAtMaxLevels = effectiveGroupBy.length >= MAX_GROUPING_LEVELS;

    const buildFieldItem = (field: string): EuiContextMenuPanelItemDescriptor => {
      const isSelected = effectiveGroupBy.includes(field);
      return {
        'data-test-subj': `episodesGroupByOption-${field}`,
        name: getGroupByFieldLabel(field),
        icon: isSelected ? 'check' : 'empty',
        disabled: isAtMaxLevels && !isSelected,
        onClick: () => toggleField(field),
      };
    };

    return [
      {
        id: OPTIONS_PANEL_ID,
        title: getEpisodesGroupByPanelTitle(MAX_GROUPING_LEVELS),
        width: OPTIONS_PANEL_WIDTH,
        items: [
          {
            'data-test-subj': 'episodesGroupByOption-none',
            name: EPISODES_GROUP_BY_OPTION_NONE,
            icon: effectiveGroupBy.length === 0 ? 'check' : 'empty',
            onClick: handleSelectNone,
          },
          ...EPISODE_GROUP_BY_PRESETS.map(buildFieldItem),
          ...visibleCustomFields.map(buildFieldItem),
          {
            'data-test-subj': 'episodesGroupByOption-custom',
            name: EPISODES_GROUP_BY_OPTION_CUSTOM_FIELD,
            icon: 'empty',
            disabled: isAtMaxLevels,
            panel: CUSTOM_FIELD_PANEL_ID,
            hasPanel: true,
          },
        ],
      },
      {
        id: CUSTOM_FIELD_PANEL_ID,
        title: EPISODES_GROUP_BY_CUSTOM_PANEL_TITLE,
        width: CUSTOM_FIELD_PANEL_WIDTH,
        content: (
          <CustomFieldPanel
            existingFieldKeys={existingFieldKeys}
            http={http}
            episodes={episodes}
            onSubmit={handleAddCustomField}
          />
        ),
      },
    ];
  }, [
    effectiveGroupBy,
    episodes,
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

  const controlButton = (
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
      data-test-subj={dataTestSubj ?? 'episodesGroupBySelectorButton'}
    >
      {EPISODES_GROUP_BY_BUTTON_LABEL}
    </EuiDataGridToolbarControl>
  );

  const button =
    effectiveGroupBy.length > 0 ? (
      <EuiToolTip content={getEpisodesGroupByButtonTooltip(selectedSummary)}>
        {controlButton}
      </EuiToolTip>
    ) : (
      controlButton
    );

  return (
    <EuiPopover
      aria-label={EPISODES_GROUP_BY_POPOVER_ARIA_LABEL}
      button={button}
      isOpen={isPopoverOpen}
      closePopover={closePopover}
      panelPaddingSize="none"
      data-test-subj="episodesGroupByPopover"
    >
      <EuiContextMenu
        initialPanelId={OPTIONS_PANEL_ID}
        panels={panels}
        data-test-subj="episodesGroupByContextMenu"
      />
    </EuiPopover>
  );
};
