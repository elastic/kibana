/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback } from 'react';

import {
  EuiBadge,
  EuiButton,
  EuiButtonIcon,
  EuiTab,
  EuiTabs,
  EuiToolTip,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';

import type { AutoRefreshSettings, TimeRangeBoundsOption } from '../types';
import {
  PanelContainer,
  PanelBody,
  PanelBodySection,
  PanelFooter,
  PanelListItem,
  PanelNavItem,
} from '../date_range_picker_panel_ui';
import { DocumentationPanel } from './documentation_panel';
import { SettingsPanel } from './settings_panel';
import { AutoRefreshPanel } from './auto_refresh_panel';
import { useDateRangePickerContext } from '../date_range_picker_context';
import { useDateRangePickerPanelNavigation } from '../date_range_picker_panel_navigation';
import { mainPanelStyles } from './main_panel.styles';
import {
  getOptionDisplayLabel,
  getOptionShorthand,
  getOptionInputText,
  hasRoundedOffset,
  msToAutoRefreshInterval,
} from '../utils';
import { inputControlTexts, mainPanelTexts } from '../translations';
import { isOutOfRange, textToTimeRange } from '../parse';
import { panelDividerStyles } from '../date_range_picker_panel_ui.styles';
import { useTimeZoneDisplay } from '../hooks/use_time_zone_display';

const toTestSubj = (prefix: string, label: string) =>
  `${prefix}-${label.replace(/→/g, '-').replace(/["'&]/g, '').replace(/\s+/g, '_')}`;

interface OptionsListProps {
  /** Options to render as list items. */
  options: TimeRangeBoundsOption[];
  /** When true, show the shorthand of the time range. */
  showShorthand?: boolean;
  /** When true, show the extra actions. */
  showExtraActions?: boolean;
}

/** Renders a list of time range options as selectable `PanelListItem` entries. */
const OptionsList = ({ options, showShorthand, showExtraActions }: OptionsListProps) => {
  const { applySelectableRange, onPresetDelete, transformOptions } = useDateRangePickerContext();
  const euiThemeContext = useEuiTheme();
  const styles = mainPanelStyles(euiThemeContext);
  const hasDateLimits = Boolean(transformOptions.minDate || transformOptions.maxDate);

  // Parses the option the way selecting it does, so an option is disabled exactly when
  // applying it would cross `minDate` or `maxDate`.
  const isOptionOutOfRange = (option: TimeRangeBoundsOption) =>
    hasDateLimits &&
    isOutOfRange(textToTimeRange(getOptionInputText(option, transformOptions), transformOptions));

  const handleSelect = useCallback(
    (option: TimeRangeBoundsOption) => {
      applySelectableRange(
        { start: option.start, end: option.end },
        getOptionInputText(option, transformOptions)
      );
    },
    [applySelectableRange, transformOptions]
  );

  return (
    <ul css={[styles.list, styles.scroller]}>
      {options.map((option, index) => {
        const isDisabled = isOptionOutOfRange(option);
        return (
          <PanelListItem
            key={`${option.start}-${option.end}-${index}`}
            // Stable selector: a natural-language `label` when present, otherwise the
            // option's `start`-`end` bounds (its identity — see `key` above and the
            // dedupe-by-`start|end` invariant). Never the displayed label, which shifts
            // with `timePrecision` and would make the selector config-dependent.
            data-test-subj={toTestSubj(
              'dateRangePickerPresetItem',
              option.label ?? `${option.start}-${option.end}`
            )}
            onClick={() => handleSelect(option)}
            disabledReason={isDisabled ? mainPanelTexts.optionOutOfRangeTooltip : undefined}
            suffix={showShorthand ? (getOptionShorthand(option) ?? undefined) : undefined}
            extraActions={
              showExtraActions && onPresetDelete && option.isEditable !== false ? (
                <EuiToolTip
                  content={mainPanelTexts.deletePresetAriaLabel}
                  disableScreenReaderOutput
                >
                  <EuiButtonIcon
                    aria-label={mainPanelTexts.deletePresetAriaLabel}
                    iconType="trash"
                    color="danger"
                    size="xs"
                    data-test-subj="dateRangePickerDeletePresetButton"
                    onClick={() => onPresetDelete(option)}
                  />
                </EuiToolTip>
              ) : undefined
            }
          >
            {getOptionDisplayLabel(option, transformOptions)}
            {hasRoundedOffset(option) && (
              <span
                css={[styles.roundedSuffix, isDisabled && styles.roundedSuffixDisabled]}
                data-test-subj="dateRangePickerPresetRoundedSuffix"
              >
                {inputControlTexts.roundedSuffix}
              </span>
            )}
          </PanelListItem>
        );
      })}
    </ul>
  );
};

/** Tab of the main panel that lists presets or recently used ranges. */
export type PresetsRecentTabId = 'presets' | 'recent';

interface PresetsRecentTabsProps {
  /** The selected tab. Presets show instead when there are no recent ranges. */
  selectedTabId: PresetsRecentTabId;
  /** Called when the user selects a tab. */
  onSelectedTabChange: (tabId: PresetsRecentTabId) => void;
}

/** Tabbed view switching between presets and recently used ranges. */
const PresetsRecentTabs = ({ selectedTabId, onSelectedTabChange }: PresetsRecentTabsProps) => {
  const { presets, recent } = useDateRangePickerContext();
  const euiThemeContext = useEuiTheme();
  const styles = mainPanelStyles(euiThemeContext);
  const hasRecent = recent.length > 0;
  const shownTabId = hasRecent ? selectedTabId : 'presets';

  return (
    <>
      <EuiTabs size="s" css={styles.tabs}>
        <EuiTab
          isSelected={shownTabId === 'presets'}
          onClick={() => onSelectedTabChange('presets')}
          data-test-subj="dateRangePickerPresetsTab"
        >
          {mainPanelTexts.presetsLabel}
        </EuiTab>
        <EuiTab
          isSelected={shownTabId === 'recent'}
          disabled={!hasRecent}
          onClick={() => onSelectedTabChange('recent')}
          data-test-subj="dateRangePickerRecentTab"
        >
          {mainPanelTexts.recentLabel}
        </EuiTab>
      </EuiTabs>

      {shownTabId === 'presets' && <OptionsList options={presets} showShorthand showExtraActions />}
      {shownTabId === 'recent' && <OptionsList options={recent} />}
    </>
  );
};

/** Auto-refresh status shown in the nav item, e.g. "Every 10 sec" or "Disabled". */
const AutoRefreshBadge = ({ autoRefresh }: { autoRefresh: AutoRefreshSettings }) => {
  if (!autoRefresh.isEnabled) {
    return (
      <EuiBadge color="default" data-test-subj="dateRangePickerAutoRefreshBadge">
        {mainPanelTexts.autoRefreshDisabledLabel}
      </EuiBadge>
    );
  }

  const { count, unit } = msToAutoRefreshInterval(
    autoRefresh.intervalMs,
    autoRefresh.intervalDisplayUnit
  );
  return (
    <EuiBadge color="primary" data-test-subj="dateRangePickerAutoRefreshBadge">
      {mainPanelTexts.autoRefreshEveryLabel(count, unit)}
    </EuiBadge>
  );
};

const SubPanelMenu = () => {
  const { navigateTo, panelDescriptors } = useDateRangePickerPanelNavigation();
  const { hasAutoRefresh, autoRefresh } = useDateRangePickerContext();
  const euiThemeContext = useEuiTheme();
  const styles = mainPanelStyles(euiThemeContext);

  return (
    <ul css={styles.list}>
      <PanelNavItem
        onClick={() => navigateTo('calendar-panel')}
        icon="calendar"
        data-test-subj="dateRangePickerCalendarNavItem"
      >
        {mainPanelTexts.calendarPanelTitle}
      </PanelNavItem>
      <PanelNavItem
        onClick={() => navigateTo('custom-time-range-panel')}
        icon="controls"
        data-test-subj="dateRangePickerCustomRangeNavItem"
      >
        {mainPanelTexts.customTimeRangePanelTitle}
      </PanelNavItem>
      {hasAutoRefresh && autoRefresh && (
        <PanelNavItem
          onClick={() => navigateTo(AutoRefreshPanel.PANEL_ID)}
          icon="refreshTime"
          suffix={<AutoRefreshBadge autoRefresh={autoRefresh} />}
          data-test-subj="dateRangePickerAutoRefreshNavItem"
        >
          {mainPanelTexts.autoRefreshPanelTitle}
        </PanelNavItem>
      )}
      {panelDescriptors.map(({ id, title, icon }) => (
        <PanelNavItem key={id} onClick={() => navigateTo(id)} icon={icon}>
          {title}
        </PanelNavItem>
      ))}
    </ul>
  );
};

const DocumentationButton = () => {
  const { navigateTo } = useDateRangePickerPanelNavigation();
  const euiThemeContext = useEuiTheme();
  const styles = mainPanelStyles(euiThemeContext);

  return (
    <div css={styles.documentationButtonWrapper}>
      <EuiButton
        size="s"
        iconType="documentation"
        fullWidth
        onClick={() => navigateTo(DocumentationPanel.PANEL_ID)}
      >
        Discover allowed formats and shorthands
      </EuiButton>
    </div>
  );
};

/**
 * The dialog's root panel: presets and recent ranges, links to the other panels, and settings.
 * The picker keeps the selected tab, so it stays selected after the panel or dialog closes.
 */
export function MainPanel({ selectedTabId, onSelectedTabChange }: PresetsRecentTabsProps) {
  const { onPresetSave, timeRange, applyRange, timeZone, displayText } =
    useDateRangePickerContext();
  const { navigateTo } = useDateRangePickerPanelNavigation();
  const timeZoneDisplay = useTimeZoneDisplay(timeZone, timeRange.startDate);
  const euiThemeContext = useEuiTheme();

  const handlePresetSave = useCallback(() => {
    if (timeRange.isInvalid || !onPresetSave) return;
    // Persist the human-readable display text as the label (e.g. "Last 14 days",
    // "Feb 3 → Feb 10"). It is display-only: `getOptionInputText` and `prettifyValue`
    // re-derive editable input from `start`/`end`, so the label never has to round-trip
    // as input text — which keeps the idle button and the saved preset consistent.
    const { start, end, isInvalid } = applyRange();
    if (!isInvalid) onPresetSave({ start, end, label: displayText });
  }, [onPresetSave, applyRange, timeRange, displayText]);

  const styles = mainPanelStyles(euiThemeContext);
  const dividerStyles = panelDividerStyles(euiThemeContext);

  return (
    <PanelContainer data-test-subj="dateRangePickerMainPanel">
      <PanelBody fill>
        <PanelBodySection spacingSide="none" css={styles.presetsArea}>
          {timeRange.value === '' && <DocumentationButton />}
          <PresetsRecentTabs
            selectedTabId={selectedTabId}
            onSelectedTabChange={onSelectedTabChange}
          />
        </PanelBodySection>
        <PanelBodySection spacingSide="none" css={styles.bottomSection}>
          <hr css={dividerStyles.root} />
          <SubPanelMenu />
        </PanelBodySection>
      </PanelBody>
      <PanelFooter
        primaryAction={
          onPresetSave ? (
            <EuiToolTip content={mainPanelTexts.savePresetTooltip} disableScreenReaderOutput>
              <EuiButtonIcon
                aria-label={mainPanelTexts.savePresetTooltip}
                iconType="save"
                display="base"
                color="text"
                size="s"
                disabled={timeRange.isInvalid}
                data-test-subj="dateRangePickerSavePresetButton"
                onClick={handlePresetSave}
              />
            </EuiToolTip>
          ) : undefined
        }
      >
        <EuiToolTip content={mainPanelTexts.settingsAriaLabel} disableScreenReaderOutput>
          <EuiButtonIcon
            aria-label={mainPanelTexts.settingsAriaLabel}
            iconType="gear"
            display="base"
            color="text"
            size="s"
            data-test-subj="dateRangePickerSettingsButton"
            onClick={() => navigateTo(SettingsPanel.PANEL_ID)}
          />
        </EuiToolTip>
        {timeZoneDisplay && (
          <EuiText color="subdued" size="xs" component="span">
            {timeZoneDisplay}
          </EuiText>
        )}
      </PanelFooter>
    </PanelContainer>
  );
}
