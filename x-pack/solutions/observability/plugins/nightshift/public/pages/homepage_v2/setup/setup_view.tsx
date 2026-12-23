/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiButton,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiProgress,
  EuiSpacer,
  EuiStat,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { HeroMark } from '../../../components/ui/hero_mark';
import { IconMark } from '../../../components/ui/icon_mark';
import type { AutomaticItem, AutomaticStepId, ChecklistItemStatus } from './setup_checklist_model';

const labels = {
  enableTitle: i18n.translate('xpack.nightshift.homepageV2.setup.enable.title', {
    defaultMessage: 'Put nightshift to work on this cluster',
  }),
  enableBody: i18n.translate('xpack.nightshift.homepageV2.setup.enable.body', {
    defaultMessage:
      'One click sets nightshift up for you. It finds your data sources, starts learning from them and investigates high and critical significant events and alerts on its own. You only connect what needs your accounts.',
  }),
  enableButton: i18n.translate('xpack.nightshift.homepageV2.setup.enable.button', {
    defaultMessage: 'Set up nightshift',
  }),
  toolsNote: i18n.translate('xpack.nightshift.homepageV2.setup.enable.toolsNote', {
    defaultMessage:
      'After the setup you can connect GitHub and Slack, so nightshift can read code changes and post what it finds.',
  }),
  toolsTitle: i18n.translate('xpack.nightshift.homepageV2.setup.tools.title', {
    defaultMessage: 'Connect your tools',
  }),
  dismiss: i18n.translate('xpack.nightshift.homepageV2.setup.checklist.dismiss', {
    defaultMessage: 'Hide the setup section',
  }),
  status: {
    done: i18n.translate('xpack.nightshift.homepageV2.setup.status.done', {
      defaultMessage: 'Done',
    }),
    running: i18n.translate('xpack.nightshift.homepageV2.setup.status.running', {
      defaultMessage: 'In progress',
    }),
    failed: i18n.translate('xpack.nightshift.homepageV2.setup.status.failed', {
      defaultMessage: 'Failed',
    }),
    pending: i18n.translate('xpack.nightshift.homepageV2.setup.status.pending', {
      defaultMessage: 'Not done yet',
    }),
  },
};

const STEP_ICON: Record<AutomaticStepId, IconType> = {
  sources: 'database',
  knowledge: 'sparkles',
  automation: 'bolt',
};

const StatusIcon = ({ status }: { status: ChecklistItemStatus }) =>
  status === 'running' ? (
    <EuiLoadingSpinner size="m" aria-label={labels.status.running} />
  ) : (
    <EuiIcon
      type={status === 'done' ? 'check' : status === 'failed' ? 'error' : 'dot'}
      color={status === 'done' ? 'success' : status === 'failed' ? 'danger' : 'subdued'}
      aria-label={labels.status[status]}
    />
  );

export interface OutcomeLink {
  label: string;
  href: string;
  /** The click tag action: where the link takes the user. */
  ebtAction: string;
}

const GROW = css`
  flex-grow: 1;
`;
const NO_GROW = css`
  flex-grow: 0;
`;

/** One thing Nightshift does: what it will do before the setup, what it did after. */
const OutcomeCard = ({
  item,
  number,
  isPreview,
  link,
}: {
  item: AutomaticItem;
  number: number;
  isPreview: boolean;
  link?: OutcomeLink;
}) => {
  const isDone = !isPreview && item.status === 'done';
  const isFailed = !isPreview && item.status === 'failed';
  const showsDescription = isPreview || item.status === 'pending' || item.detail === undefined;

  return (
    <EuiPanel
      color={isFailed ? 'danger' : 'subdued'}
      hasShadow={false}
      paddingSize="m"
      data-test-subj={`nightshiftSetupItem-${item.id}`}
      data-status={isPreview ? undefined : item.status}
      css={css`
        height: 100%;
        display: flex;
        flex-direction: column;
      `}
    >
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} css={NO_GROW}>
        <EuiFlexItem grow={false}>
          <IconMark icon={STEP_ICON[item.id]} isLogo />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="xs" color="subdued">
            {i18n.translate('xpack.nightshift.homepageV2.setup.stepNumber', {
              defaultMessage: 'Step {number}',
              values: { number },
            })}
          </EuiText>
        </EuiFlexItem>
        {!isPreview && (
          <EuiFlexItem grow={false}>
            <StatusIcon status={item.status} />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      {/* A result sits at the bottom, so the results line up when one title wraps. */}
      <EuiTitle size="xxs" css={isDone && item.result ? GROW : undefined}>
        <h3>{item.title}</h3>
      </EuiTitle>
      <EuiSpacer size="xs" />
      {isDone && item.result ? (
        <EuiStat
          title={item.result.value}
          description={item.result.label}
          titleSize="m"
          reverse
          data-test-subj={`nightshiftSetupItemResult-${item.id}`}
        />
      ) : (
        <EuiText
          size="s"
          color={isFailed ? 'danger' : 'subdued'}
          data-test-subj={`nightshiftSetupItemDetail-${item.id}`}
        >
          {showsDescription ? item.description : item.detail}
        </EuiText>
      )}
      {isDone && link && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="s">
            <EuiLink
              href={link.href}
              data-test-subj={`nightshiftSetupItemLink-${item.id}`}
              {...getEbtProps({
                action: link.ebtAction,
                element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2_SETUP,
                detail: item.id,
              })}
            >
              {link.label}
            </EuiLink>
          </EuiText>
        </>
      )}
    </EuiPanel>
  );
};

const OutcomeCards = ({
  items,
  isPreview,
  links,
}: {
  items: AutomaticItem[];
  isPreview: boolean;
  links?: Partial<Record<AutomaticStepId, OutcomeLink>>;
}) => (
  <EuiFlexGroup gutterSize="m">
    {items.map((item, index) => (
      <EuiFlexItem key={item.id}>
        <OutcomeCard item={item} number={index + 1} isPreview={isPreview} link={links?.[item.id]} />
      </EuiFlexItem>
    ))}
  </EuiFlexGroup>
);

const usePanelStyles = () => {
  const { euiTheme } = useEuiTheme();
  return css`
    margin-bottom: ${euiTheme.size.l};
    position: relative;
    overflow: hidden;
  `;
};

export interface SetupIntroViewProps {
  /** The automatic steps, shown as what the setup will do. */
  items: AutomaticItem[];
  /** Why the user cannot start the setup. The button is off while it is set. */
  disabledReason?: string;
  isStarting: boolean;
  onStart: () => void;
}

/** Before the setup: what one click does, and the button that does it. */
export const SetupIntroView = ({
  items,
  disabledReason,
  isStarting,
  onStart,
}: SetupIntroViewProps): React.ReactElement => (
  <EuiPanel
    hasBorder
    paddingSize="l"
    data-test-subj="nightshiftSetupEnablePrompt"
    css={usePanelStyles()}
  >
    <EuiFlexGroup alignItems="center" gutterSize="l">
      <EuiFlexItem>
        <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <HeroMark />
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiTitle size="m">
              <h2>{labels.enableTitle}</h2>
            </EuiTitle>
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="s" />
        <EuiText
          size="s"
          color="subdued"
          css={css`
            max-width: 640px;
          `}
        >
          <p>{labels.enableBody}</p>
        </EuiText>
        {disabledReason && (
          <>
            <EuiSpacer size="s" />
            <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiIcon type="lock" size="s" color="subdued" aria-hidden={true} />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiText
                  size="xs"
                  color="subdued"
                  data-test-subj="nightshiftSetupEnableDisabledReason"
                >
                  {disabledReason}
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          </>
        )}
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButton
          fill
          iconType={disabledReason ? 'lock' : 'sparkles'}
          isDisabled={disabledReason !== undefined}
          isLoading={isStarting}
          onClick={onStart}
          data-test-subj="nightshiftSetupEnableButton"
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.ENABLE_NIGHTSHIFT,
            element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2_SETUP,
          })}
        >
          {labels.enableButton}
        </EuiButton>
      </EuiFlexItem>
    </EuiFlexGroup>

    <EuiSpacer size="l" />
    <OutcomeCards items={items} isPreview />

    <EuiSpacer size="l" />
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiIcon type="logoGithub" aria-hidden={true} />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiIcon type="logoSlack" aria-hidden={true} />
      </EuiFlexItem>
      <EuiFlexItem>
        <EuiText size="xs" color="subdued">
          {labels.toolsNote}
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  </EuiPanel>
);

export interface SetupProgressViewProps {
  title: string;
  body: string;
  isRunning: boolean;
  items: AutomaticItem[];
  links: Partial<Record<AutomaticStepId, OutcomeLink>>;
  /** Shown when the setup state could not be read. */
  errorMessage?: string;
  /** The control that starts or retries the automatic part, when there is something to run. */
  runAction?: React.ReactNode;
  onDismiss: () => void;
  /** Unset when the deployment offers no tool to connect. */
  toolsProgress?: { done: number; total: number };
  /** The rows of the tools the user connects. */
  tools: React.ReactNode;
}

/** After the click: the result of each automatic step, then the tools left for the user. */
export const SetupProgressView = ({
  title,
  body,
  isRunning,
  items,
  links,
  errorMessage,
  runAction,
  onDismiss,
  toolsProgress,
  tools,
}: SetupProgressViewProps): React.ReactElement => (
  <EuiPanel
    hasBorder
    paddingSize="l"
    data-test-subj="nightshiftSetupChecklist"
    css={usePanelStyles()}
  >
    {isRunning && <EuiProgress size="xs" color="primary" position="absolute" />}
    <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
      <EuiFlexItem grow={false}>
        <HeroMark />
      </EuiFlexItem>
      <EuiFlexItem>
        <EuiTitle size="s">
          <h2>{title}</h2>
        </EuiTitle>
        <EuiText size="s" color="subdued">
          {body}
        </EuiText>
      </EuiFlexItem>
      {runAction && <EuiFlexItem grow={false}>{runAction}</EuiFlexItem>}
      <EuiFlexItem grow={false}>
        <EuiToolTip content={labels.dismiss} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="cross"
            color="text"
            aria-label={labels.dismiss}
            onClick={onDismiss}
            data-test-subj="nightshiftSetupDismiss"
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.DISMISS_SETUP_CHECKLIST,
              element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2_SETUP,
            })}
          />
        </EuiToolTip>
      </EuiFlexItem>
    </EuiFlexGroup>

    {errorMessage && (
      <>
        <EuiSpacer size="m" />
        <KbnDangerCallout
          announceOnMount
          size="s"
          title={errorMessage}
          data-test-subj="nightshiftSetupStateError"
        />
      </>
    )}

    <EuiSpacer size="l" />
    <OutcomeCards items={items} isPreview={false} links={links} />

    <EuiSpacer size="l" />
    <EuiFlexGroup alignItems="baseline" gutterSize="s" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiTitle size="xxs">
          <h3>{labels.toolsTitle}</h3>
        </EuiTitle>
      </EuiFlexItem>
      {toolsProgress && (
        <EuiFlexItem>
          <EuiText size="xs" color="subdued" data-test-subj="nightshiftSetupToolsProgress">
            {i18n.translate('xpack.nightshift.homepageV2.setup.tools.progress', {
              defaultMessage: '{done} of {total} connected',
              values: toolsProgress,
            })}
          </EuiText>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
    <EuiSpacer size="s" />
    {tools}
  </EuiPanel>
);
