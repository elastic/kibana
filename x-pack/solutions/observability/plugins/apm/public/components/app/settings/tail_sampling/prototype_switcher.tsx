/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Floating bottom-right popover for the tail-based sampling prototype.
 * Switches page scenarios and shows the version and change log.
 */

import { css } from '@emotion/react';
import {
  EuiButton,
  EuiButtonGroup,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiHorizontalRule,
  EuiPopover,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiSwitch,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useCallback, useState } from 'react';

/**
 * Prototype build number shown in the variation selector.
 * Bump by 0.01 on each prototype push (e.g. 1.00 → 1.01 → 1.02).
 */
export const PROTOTYPE_VERSION = '1.12';

export type SamplingScenario = 'empty' | 'policies' | 'active';

export type SamplingVariant = 'current' | 'editMode' | 'toggleUpfront' | 'footerOnChange';

export type MonitoringLayout = 'showMore' | 'tabs';

const SCENARIOS: ReadonlyArray<{
  id: SamplingScenario;
  label: string;
  description: string;
}> = [
  {
    id: 'empty',
    label: i18n.translate('xpack.apm.settings.tailBasedSampling.prototype.scenario.empty', {
      defaultMessage: 'Empty',
    }),
    description: i18n.translate(
      'xpack.apm.settings.tailBasedSampling.prototype.scenario.emptyDescription',
      {
        defaultMessage: 'No policies. Sampling is off.',
      }
    ),
  },
  {
    id: 'policies',
    label: i18n.translate('xpack.apm.settings.tailBasedSampling.prototype.scenario.policies', {
      defaultMessage: 'Policies',
    }),
    description: i18n.translate(
      'xpack.apm.settings.tailBasedSampling.prototype.scenario.policiesDescription',
      {
        defaultMessage: 'Loads the recommended policies and leaves sampling off.',
      }
    ),
  },
  {
    id: 'active',
    label: i18n.translate('xpack.apm.settings.tailBasedSampling.prototype.scenario.active', {
      defaultMessage: 'Sampling on',
    }),
    description: i18n.translate(
      'xpack.apm.settings.tailBasedSampling.prototype.scenario.activeDescription',
      {
        defaultMessage: 'Loads the recommended policies and turns sampling on.',
      }
    ),
  },
];

const VARIANTS: ReadonlyArray<{
  id: SamplingVariant;
  label: string;
  description: string;
}> = [
  {
    id: 'current',
    label: i18n.translate('xpack.apm.settings.tailBasedSampling.prototype.variant.current', {
      defaultMessage: 'Current',
    }),
    description: i18n.translate(
      'xpack.apm.settings.tailBasedSampling.prototype.variant.currentDescription',
      {
        defaultMessage:
          'Add, edit, and delete policies directly. When sampling is on, those changes show Sampling being updated, and Cancel restores the previous policies.',
      }
    ),
  },
  {
    id: 'editMode',
    label: i18n.translate('xpack.apm.settings.tailBasedSampling.prototype.variant.editMode', {
      defaultMessage: 'With edit mode',
    }),
    description: i18n.translate(
      'xpack.apm.settings.tailBasedSampling.prototype.variant.editModeDescription',
      {
        defaultMessage:
          'The empty page shows Off, with no Apply bar. The sampling switch stays off until you turn it on. Apply while sampling is off suggests enabling. Apply while sampling is on shows Sampling being updated.',
      }
    ),
  },
  {
    id: 'toggleUpfront',
    label: i18n.translate('xpack.apm.settings.tailBasedSampling.prototype.variant.toggleUpfront', {
      defaultMessage: 'Toggle upfront',
    }),
    description: i18n.translate(
      'xpack.apm.settings.tailBasedSampling.prototype.variant.toggleUpfrontDescription',
      {
        defaultMessage:
          'The sampling switch stays in the top right, on or off. Edit policies only changes the policies. Apply while sampling is off suggests enabling. Apply while sampling is on shows Sampling being updated.',
      }
    ),
  },
  {
    id: 'footerOnChange',
    label: i18n.translate('xpack.apm.settings.tailBasedSampling.prototype.variant.footerOnChange', {
      defaultMessage: 'Footer on change',
    }),
    description: i18n.translate(
      'xpack.apm.settings.tailBasedSampling.prototype.variant.footerOnChangeDescription',
      {
        defaultMessage:
          'Policies and the sampling switch can be changed directly. The Apply bar appears when something has changed. Apply while sampling is off suggests enabling. Apply while sampling is on shows Sampling being updated.',
      }
    ),
  },
];

/**
 * Newest-first change log for the About tab. Update on each prototype push
 * alongside {@link PROTOTYPE_VERSION}.
 */
const PROTOTYPE_CHANGELOG: ReadonlyArray<{
  date: string;
  summary: string;
  details?: string;
}> = [
  {
    date: '2026-12-11',
    summary: 'Open on Footer on change, Tabs, Empty, and Use AI. Bump to v1.12.',
    details:
      'A fresh page and Reset prototype state start with no policies, Footer on change, monitoring in Tabs, and Use AI on.',
  },
  {
    date: '2026-12-11',
    summary: 'The AI agent can apply sampling and edit every policy type. Bump to v1.11.',
    details:
      'Manage sampling with AI can turn sampling on or off, apply changes, and create every policy type. A status policy can combine OK, ERROR, and UNSET. The page button is renamed from Manage policies with AI.',
  },
  {
    date: '2026-12-09',
    summary: 'Manage policies with the AI Agent, and add monitoring. Bump to v1.10.',
    details:
      'Use AI shows Manage policies with AI next to the page title. That button and the global AI Agent button can both read the policies on the page and write a new set back. Monitoring can stay under Current impact, behind Show more, or move to a Monitoring tab with counts, decisions over time, matches per policy, and sampler health. The page opens on Footer on change, Show more, and Use AI. Header actions sit together on the right.',
  },
  {
    date: '2026-12-08',
    summary: 'Add a Footer on change variant, and an enable switch on each policy. Bump to v1.09.',
    details:
      'Footer on change lets you edit policies and the sampling switch directly. The status says Editing - Unsaved changes, and the Apply bar appears only when something has changed. Apply shows a loading state while sampling is being enabled, disabled, or updated. Each policy row has an Enabled switch in every variant. A disabled policy is left out of the estimated share of traces kept. While sampling is in that wait, edit and delete stay on the row but are inactive. The empty state opens on Footer on change.',
  },
  {
    date: '2026-12-07',
    summary: 'Make the empty-state diagram easier to read. Bump to v1.08.',
    details:
      'The labels in the empty-state picture are slightly larger. Dropped is no longer struck through.',
  },
  {
    date: '2026-12-07',
    summary: 'Policy changes wait while sampling is updated. Bump to v1.07.',
    details:
      'When sampling is already on, Apply changes in With edit mode and Toggle upfront shows Sampling being updated... for about 10 seconds. In Current, adding, editing, or deleting a policy does the same. Cancel stops the update and restores the previous policies. Turning sampling on from off still says Sampling being enabled....',
  },
  {
    date: '2026-12-05',
    summary: 'Add a Toggle upfront variant, and say when a policy change goes live. Bump to v1.06.',
    details:
      'Toggle upfront keeps the sampling switch in the top right. Edit policies, the Editing badge, and Apply changes sit on the Sampling policies row. Apply while sampling is off suggests enabling, in this variant and in With edit mode. Adding a policy no longer turns the switch on. In Current, edit and delete are greyed out while sampling is being enabled or disabled. When sampling is on, add, edit, and delete say the change goes live for new traces, with a warning icon.',
  },
  {
    date: '2026-12-04',
    summary: 'The first policy turns sampling on. Bump to v1.05.',
    details:
      'The empty page shows Off and hides the Editing badge and the Apply bar. Adding a policy turns the sampling switch on, and Apply follows that switch. Deleting the last policy says sampling will be turned off automatically, and turns it off without a separate apply. The variant selector sits above the edit footer.',
  },
  {
    date: '2026-12-04',
    summary: 'The empty page opens in edit mode, with sampling off. Bump to v1.04.',
    details:
      'The Editing badge, the sampling switch, and Apply are on the empty page. The switch sits at the top and starts off.',
  },
  {
    date: '2026-12-04',
    summary: 'The empty page is no longer an edit. Bump to v1.03.',
    details:
      'Editing starts when you add policies. The Editing badge, the sampling switch, and Apply stay hidden until then.',
  },
  {
    date: '2026-12-04',
    summary: 'Edit sampling covers on/off and policies together. Bump to v1.02.',
    details:
      'In the With edit mode variant, Edit sampling replaces Enable sampling and Disable sampling. Inside the edit, a switch turns sampling on or off while policies are changed. Apply commits both. Turning sampling on or off still waits about 10 seconds after you confirm.',
  },
  {
    date: '2026-12-04',
    summary: 'Add a With edit mode variant. Bump to v1.01.',
    details:
      'The variant keeps policies read-only until you edit, whether sampling is on or off. Apply commits the draft and returns to the read-only view. Cancel discards it. The impact chart hides while you edit, and a sentence beside Apply gives the estimated share of traces kept. An empty page starts in edit mode. Enable sampling comes back after you apply, if sampling is still off.',
  },
  {
    date: '2026-12-04',
    summary: 'Add a prototype selector with scenario presets, a change log, and version v1.00.',
    details:
      'A beaker in the bottom-right corner switches the page between an empty setup, the recommended policies with sampling off, and those policies with sampling on. About the prototype lists this change log.',
  },
  {
    date: '2026-12-02',
    summary: 'Add the tail-based sampling settings page.',
    details:
      'Settings gains a Tail-based sampling tab. The empty state carries the keep-and-drop introduction and diagram. Policies can be added, edited, and deleted, with a confirmation that shows the new estimated share of traces kept. List and YAML views share the estimated impact. Enabling sampling asks for confirmation, and later edits apply immediately. The page is restored from the URL, including an empty policy list.',
  },
];

type PopoverTabId = 'settings' | 'about';

function isSamplingScenario(id: string): id is SamplingScenario {
  return id === 'empty' || id === 'policies' || id === 'active';
}

const MONITORING_LAYOUTS: ReadonlyArray<{
  id: MonitoringLayout;
  label: string;
  description: string;
}> = [
  {
    id: 'showMore',
    label: i18n.translate('xpack.apm.settings.tailBasedSampling.prototype.monitoring.showMore', {
      defaultMessage: 'Show more',
    }),
    description: i18n.translate(
      'xpack.apm.settings.tailBasedSampling.prototype.monitoring.showMoreDescription',
      {
        defaultMessage:
          'Current impact stays as it is. Show more opens matches per policy and sampler health.',
      }
    ),
  },
  {
    id: 'tabs',
    label: i18n.translate('xpack.apm.settings.tailBasedSampling.prototype.monitoring.tabs', {
      defaultMessage: 'Tabs',
    }),
    description: i18n.translate(
      'xpack.apm.settings.tailBasedSampling.prototype.monitoring.tabsDescription',
      {
        defaultMessage:
          'Policies keeps a short current impact. Monitoring is the full view, with the time range, the counts, and sampler health.',
      }
    ),
  },
];

function isSamplingVariant(id: string): id is SamplingVariant {
  return id === 'current' || id === 'editMode' || id === 'toggleUpfront' || id === 'footerOnChange';
}

function isMonitoringLayout(id: string): id is MonitoringLayout {
  return id === 'showMore' || id === 'tabs';
}

const formatChangelogDate = (isoDate: string): string => {
  const [year, month, day] = isoDate.split('-').map(Number);
  if (!year || !month || !day) {
    return isoDate;
  }
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
};

function AboutPrototypePanel() {
  return (
    <EuiFlexGroup direction="column" gutterSize="m">
      <EuiFlexItem grow={false}>
        <EuiText size="s">
          <p>
            <strong>
              {i18n.translate('xpack.apm.settings.tailBasedSampling.prototype.disclaimerTitle', {
                defaultMessage: 'This is a DESIGN prototype.',
              })}
            </strong>
          </p>
          <p>
            {i18n.translate('xpack.apm.settings.tailBasedSampling.prototype.disclaimerBody', {
              defaultMessage:
                'Policies, impact numbers, and YAML are mock data. Nothing is saved to the cluster. If anything is ambiguous, ask Nico.',
            })}
          </p>
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiHorizontalRule margin="none" />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="s">
          <strong>
            {i18n.translate('xpack.apm.settings.tailBasedSampling.prototype.changelogTitle', {
              defaultMessage: 'Change log',
            })}
          </strong>
        </EuiText>
        <EuiSpacer size="s" />
        <EuiFlexGroup direction="column" gutterSize="s">
          {PROTOTYPE_CHANGELOG.map((entry) => (
            <EuiFlexItem key={`${entry.date}-${entry.summary}`} grow={false}>
              <EuiText size="xs">
                <p
                  css={css`
                    margin-bottom: 0;
                  `}
                >
                  <strong>{formatChangelogDate(entry.date)}</strong>
                  {' — '}
                  {entry.summary}
                </p>
              </EuiText>
              {entry.details ? (
                <EuiText size="xs" color="subdued">
                  <p
                    css={css`
                      margin-bottom: 0;
                      margin-top: 2px;
                    `}
                  >
                    {entry.details}
                  </p>
                </EuiText>
              ) : null}
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

export function PrototypeSwitcher({
  scenario,
  onScenarioChange,
  variant,
  onVariantChange,
  monitoringLayout,
  onMonitoringLayoutChange,
  aiEnabled,
  onAiEnabledChange,
  aboveFooter = false,
}: {
  scenario: SamplingScenario;
  onScenarioChange: (scenario: SamplingScenario) => void;
  variant: SamplingVariant;
  onVariantChange: (variant: SamplingVariant) => void;
  monitoringLayout: MonitoringLayout;
  onMonitoringLayoutChange: (layout: MonitoringLayout) => void;
  aiEnabled: boolean;
  onAiEnabledChange: (enabled: boolean) => void;
  aboveFooter?: boolean;
}) {
  const { euiTheme } = useEuiTheme();
  const [isOpen, setIsOpen] = useState(false);
  const [selectedTab, setSelectedTab] = useState<PopoverTabId>('settings');
  const activeScenario = SCENARIOS.find((item) => item.id === scenario);
  const activeVariant = VARIANTS.find((item) => item.id === variant);
  const activeMonitoring = MONITORING_LAYOUTS.find((item) => item.id === monitoringLayout);
  const hasNonDefault =
    scenario !== 'empty' ||
    variant !== 'footerOnChange' ||
    monitoringLayout !== 'tabs' ||
    !aiEnabled;

  const toggle = useCallback(() => setIsOpen((prev) => !prev), []);
  const close = useCallback(() => setIsOpen(false), []);
  const switcherLabel = i18n.translate(
    'xpack.apm.settings.tailBasedSampling.prototype.switcherLabel',
    { defaultMessage: 'Prototype variations' }
  );

  return (
    <div
      css={css`
        position: fixed;
        bottom: ${aboveFooter ? `calc(80px + ${euiTheme.size.s})` : euiTheme.size.l};
        right: ${euiTheme.size.l};
        z-index: ${euiTheme.levels.flyout - 1};
      `}
    >
      <EuiPopover
        aria-label={switcherLabel}
        button={
          <EuiToolTip content={switcherLabel} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="flask"
              aria-label={switcherLabel}
              display={hasNonDefault ? 'fill' : 'base'}
              color={hasNonDefault ? 'accent' : 'text'}
              size="m"
              onClick={toggle}
              data-test-subj="apmTailSamplingPrototypeSwitcher"
              css={css`
                border-radius: 50%;
                box-shadow: 0 2px 8px ${euiTheme.colors.shadow};
              `}
            />
          </EuiToolTip>
        }
        isOpen={isOpen}
        closePopover={close}
        anchorPosition="upRight"
        panelPaddingSize="m"
      >
        <div
          css={css`
            min-width: 640px;
            max-width: min(760px, calc(100vw - ${euiTheme.size.l} * 2));
            display: flex;
            flex-direction: column;
            max-height: min(75vh, calc(100vh - ${euiTheme.size.l} * 3));
          `}
        >
          <EuiFlexGroup
            alignItems="center"
            justifyContent="spaceBetween"
            gutterSize="s"
            responsive={false}
            css={css`
              flex-shrink: 0;
            `}
          >
            <EuiFlexItem grow={true}>
              <EuiTabs size="s" bottomBorder={false}>
                <EuiTab
                  isSelected={selectedTab === 'settings'}
                  onClick={() => setSelectedTab('settings')}
                  data-test-subj="apmTailSamplingPrototypeSettingsTab"
                >
                  {i18n.translate('xpack.apm.settings.tailBasedSampling.prototype.settingsTab', {
                    defaultMessage: 'Prototype settings',
                  })}
                </EuiTab>
                <EuiTab
                  isSelected={selectedTab === 'about'}
                  onClick={() => setSelectedTab('about')}
                  data-test-subj="apmTailSamplingAboutPrototypeTab"
                >
                  {i18n.translate('xpack.apm.settings.tailBasedSampling.prototype.aboutTab', {
                    defaultMessage: 'About the prototype',
                  })}
                </EuiTab>
              </EuiTabs>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                <span data-test-subj="apmTailSamplingPrototypeVersion">v{PROTOTYPE_VERSION}</span>
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiHorizontalRule
            margin="s"
            css={css`
              flex-shrink: 0;
            `}
          />
          <div
            css={css`
              flex: 1 1 auto;
              min-height: 0;
              overflow-x: hidden;
              overflow-y: auto;
            `}
            data-test-subj="apmTailSamplingPrototypePanelScroll"
          >
            {selectedTab === 'settings' ? (
              <EuiFlexGroup direction="column" gutterSize="m">
                <EuiFlexItem grow={false}>
                  <EuiFormRow
                    label={i18n.translate(
                      'xpack.apm.settings.tailBasedSampling.prototype.variantLabel',
                      { defaultMessage: 'Variant' }
                    )}
                    fullWidth
                  >
                    <>
                      <EuiButtonGroup
                        legend={i18n.translate(
                          'xpack.apm.settings.tailBasedSampling.prototype.variantLabel',
                          { defaultMessage: 'Variant' }
                        )}
                        options={VARIANTS.map((item) => ({ id: item.id, label: item.label }))}
                        idSelected={variant}
                        onChange={(id) => {
                          if (isSamplingVariant(id)) {
                            onVariantChange(id);
                          }
                        }}
                        buttonSize="compressed"
                        isFullWidth
                        data-test-subj="apmTailSamplingPrototypeVariant"
                      />
                      {activeVariant ? (
                        <EuiText
                          size="xs"
                          color="subdued"
                          css={css`
                            margin-top: 4px;
                          `}
                        >
                          <p>{activeVariant.description}</p>
                        </EuiText>
                      ) : null}
                    </>
                  </EuiFormRow>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiFormRow
                    label={i18n.translate(
                      'xpack.apm.settings.tailBasedSampling.prototype.monitoringLabel',
                      { defaultMessage: 'Monitoring' }
                    )}
                    fullWidth
                  >
                    <>
                      <EuiButtonGroup
                        legend={i18n.translate(
                          'xpack.apm.settings.tailBasedSampling.prototype.monitoringLabel',
                          { defaultMessage: 'Monitoring' }
                        )}
                        options={MONITORING_LAYOUTS.map((item) => ({
                          id: item.id,
                          label: item.label,
                        }))}
                        idSelected={monitoringLayout}
                        onChange={(id) => {
                          if (isMonitoringLayout(id)) {
                            onMonitoringLayoutChange(id);
                          }
                        }}
                        buttonSize="compressed"
                        isFullWidth
                        data-test-subj="apmTailSamplingPrototypeMonitoring"
                      />
                      {activeMonitoring ? (
                        <EuiText
                          size="xs"
                          color="subdued"
                          css={css`
                            margin-top: 4px;
                          `}
                        >
                          <p>{activeMonitoring.description}</p>
                        </EuiText>
                      ) : null}
                    </>
                  </EuiFormRow>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiFormRow
                    label={i18n.translate(
                      'xpack.apm.settings.tailBasedSampling.prototype.scenarioLabel',
                      { defaultMessage: 'Scenario' }
                    )}
                    fullWidth
                  >
                    <>
                      <EuiButtonGroup
                        legend={i18n.translate(
                          'xpack.apm.settings.tailBasedSampling.prototype.scenarioLabel',
                          { defaultMessage: 'Scenario' }
                        )}
                        options={SCENARIOS.map((item) => ({ id: item.id, label: item.label }))}
                        idSelected={scenario}
                        onChange={(id) => {
                          if (isSamplingScenario(id)) {
                            onScenarioChange(id);
                          }
                        }}
                        buttonSize="compressed"
                        isFullWidth
                        data-test-subj="apmTailSamplingPrototypeScenario"
                      />
                      {activeScenario ? (
                        <EuiText
                          size="xs"
                          color="subdued"
                          css={css`
                            margin-top: 4px;
                          `}
                        >
                          <p>{activeScenario.description}</p>
                        </EuiText>
                      ) : null}
                    </>
                  </EuiFormRow>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiSwitch
                    label={i18n.translate(
                      'xpack.apm.settings.tailBasedSampling.prototype.enableAi',
                      { defaultMessage: 'Use AI' }
                    )}
                    checked={aiEnabled}
                    onChange={(event) => onAiEnabledChange(event.target.checked)}
                    data-test-subj="apmTailSamplingPrototypeAiToggle"
                  />
                  <EuiText
                    size="xs"
                    color="subdued"
                    css={css`
                      margin-top: 4px;
                    `}
                  >
                    <p>
                      {i18n.translate(
                        'xpack.apm.settings.tailBasedSampling.prototype.enableAiHelp',
                        {
                          defaultMessage:
                            'Shows Manage sampling with AI next to the page title. The page button and the global AI Agent button can change policies, apply them, and turn sampling on or off.',
                        }
                      )}
                    </p>
                  </EuiText>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiHorizontalRule margin="s" />
                  <EuiFormRow
                    label={i18n.translate(
                      'xpack.apm.settings.tailBasedSampling.prototype.stateLabel',
                      { defaultMessage: 'Prototype state' }
                    )}
                    fullWidth
                    helpText={
                      <EuiText size="xs" color="subdued">
                        <p>
                          {i18n.translate(
                            'xpack.apm.settings.tailBasedSampling.prototype.stateHelp',
                            { defaultMessage: 'Clears policies and turns sampling off.' }
                          )}
                        </p>
                      </EuiText>
                    }
                  >
                    <EuiButton
                      size="s"
                      fullWidth
                      iconType="refresh"
                      color="text"
                      onClick={() => onScenarioChange('empty')}
                      data-test-subj="apmTailSamplingResetPrototypeState"
                    >
                      {i18n.translate(
                        'xpack.apm.settings.tailBasedSampling.prototype.resetButton',
                        {
                          defaultMessage: 'Reset prototype state',
                        }
                      )}
                    </EuiButton>
                  </EuiFormRow>
                </EuiFlexItem>
              </EuiFlexGroup>
            ) : (
              <AboutPrototypePanel />
            )}
          </div>
        </div>
      </EuiPopover>
    </div>
  );
}
