/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiForm,
  EuiFormRow,
  EuiHorizontalRule,
  EuiIcon,
  EuiPanel,
  EuiSelect,
  EuiTextArea,
  EuiPopover,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiToast,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

import oldHostsPageUrl from './assets/old_hosts_page.png';
import newExperiencePreviewUrl from './assets/new_experience_preview.png';
import mvpExperiencePreviewUrl from './assets/mvp_experience_preview.png';

/** Native pixel size of `old_hosts_page` (must match the bundled asset). */
const OLD_HOSTS_PAGE_WIDTH_PX = 3456;
const OLD_HOSTS_PAGE_HEIGHT_PX = 1828;
/** ⋮ button position in screenshot coordinates (top-left origin, 3456×1828 asset). */
const OLD_PAGE_KEBAB_TOP_PX = Math.round(66 * (OLD_HOSTS_PAGE_HEIGHT_PX / 541)) - 90;
const OLD_PAGE_KEBAB_RIGHT_PX = Math.round(130 * (OLD_HOSTS_PAGE_WIDTH_PX / 1024)) - 158;

const TOUR_FLAG_KEY = 'elasticOn_showTour';
const FEEDBACK_FORM_URL = 'https://ela.st/entity-centric-feedback';

export const setTourFlag = (): void => {
  try {
    localStorage.setItem(TOUR_FLAG_KEY, 'true');
  } catch {
    // ignore
  }
};

export const consumeTourFlag = (): boolean => {
  try {
    const val = localStorage.getItem(TOUR_FLAG_KEY);
    if (val === 'true') {
      localStorage.removeItem(TOUR_FLAG_KEY);
      return true;
    }
  } catch {
    // ignore
  }
  return false;
};

const VALUE_PROPS = [
  {
    icon: 'bolt' as const,
    title: "It's fast, even at scale.",
    description:
      'We rebuilt this from the ground up. Thousands of hosts, pods, and clusters load instantly.',
  },
  {
    icon: 'eye' as const,
    title: 'See your system two ways.',
    description:
      'A hexagon health map when you need the big picture. A list when you need to find something specific. Toggle between them anytime.',
  },
  {
    icon: 'layers' as const,
    title: 'More context, fewer clicks.',
    description:
      'The new flyout brings health signals, alerts, dashboards, logs together — without taking you anywhere else.',
  },
];

/** MVP is a list of Hosts and Kubernetes, still being built. */
const MVP_VALUE_PROPS = [
  {
    icon: 'bolt' as const,
    title: 'Fast, reliable, and schema agnostic.',
    description:
      'The list works across schemas and keeps up with thousands of hosts and Kubernetes resources.',
  },
  {
    icon: 'alert' as const,
    title: 'See what is anomalous first.',
    description:
      'Entities are sorted by active alerts, so the ones that need attention rise to the top.',
  },
  {
    icon: 'filter' as const,
    title: 'Filter down to what you need.',
    description:
      'Narrow the list to the hosts or Kubernetes resources you care about, and save that view.',
  },
];

/** GA-ready keeps the full experience and adds schema-agnostic scale plus alert sorting. */
const GA_VALUE_PROPS = [
  {
    icon: 'bolt' as const,
    title: 'Fast, reliable, and schema agnostic.',
    description:
      'It works across schemas. Thousands of hosts, pods, and clusters load instantly.',
  },
  {
    icon: 'alert' as const,
    title: 'See what is anomalous first.',
    description:
      'Entities are sorted by active alerts, so the ones that need attention rise to the top.',
  },
  {
    icon: 'eye' as const,
    title: 'See your system two ways.',
    description:
      'A hexagon health map when you need the big picture. A list when you need to find something specific. Toggle between them anytime.',
  },
  {
    icon: 'layers' as const,
    title: 'More context, fewer clicks.',
    description:
      'The new flyout brings health signals, alerts, dashboards, logs together — without taking you anywhere else.',
  },
];

interface TransitionModalProps {
  onSwitch: () => void;
  onDismiss: () => void;
  /** Anyone can switch, for themselves. The space variant keeps the admin copy. */
  personal?: boolean;
  /** Anyone MVP stage. Same layout, with in-progress copy. */
  mvp?: boolean;
  /** Anyone GA-ready stage. Full experience, with schema-agnostic and alert-sort copy. */
  ga?: boolean;
}

const TransitionModal = ({
  onSwitch,
  onDismiss,
  personal = false,
  mvp = false,
  ga = false,
}: TransitionModalProps) => {
  const { euiTheme } = useEuiTheme();
  let valueProps = VALUE_PROPS;
  if (mvp) {
    valueProps = MVP_VALUE_PROPS;
  } else if (ga) {
    valueProps = GA_VALUE_PROPS;
  }
  return (
    <div
      css={css`
        position: absolute;
        inset: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 1;
      `}
    >
      <EuiPanel
        hasShadow
        paddingSize="l"
        css={css`
          position: relative;
          max-width: 640px;
          width: 100%;
          border-radius: 8px;
          max-height: 90vh;
          overflow-y: auto;
        `}
      >
        <EuiButtonIcon
          iconType="cross"
          aria-label="Close"
          color="text"
          onClick={onDismiss}
          css={css`
            position: absolute;
            top: 12px;
            right: 12px;
            z-index: 1;
          `}
        />
        <EuiTitle size="m">
          <h2>
            {mvp
              ? 'Try the new infrastructure experience we are building'
              : ga
                ? 'A new version of the infrastructure experience is ready'
                : personal
                  ? 'Switch to the new infrastructure experience'
                  : 'Switch to the new infrastructure experience for this space'}
          </h2>
        </EuiTitle>
        <EuiSpacer size="m" />
        <EuiFlexGroup gutterSize="l" responsive={false} alignItems="flexStart">
          <EuiFlexItem>
            <EuiText size="s">
              <h4>Why switch?</h4>
            </EuiText>
            <EuiSpacer size="m" />
            {valueProps.map((prop) => (
              <React.Fragment key={prop.icon}>
                <EuiFlexGroup gutterSize="s" responsive={false} alignItems="flexStart">
                  <EuiFlexItem grow={false}>
                    <EuiIcon
                      type={prop.icon}
                      size="m"
                      color="primary"
                      css={css`
                        margin-top: 2px;
                      `}
                    />
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <EuiText size="xs">
                      <p>
                        <strong>{prop.title}</strong> {prop.description}
                      </p>
                    </EuiText>
                  </EuiFlexItem>
                </EuiFlexGroup>
                <EuiSpacer size="s" />
              </React.Fragment>
            ))}
          </EuiFlexItem>
          <EuiFlexItem
            grow={false}
            css={css`
              width: 280px;
              flex-shrink: 0;
              margin-top: 32px;
              line-height: 0;
            `}
          >
            <img
              src={mvp ? mvpExperiencePreviewUrl : newExperiencePreviewUrl}
              alt={
                mvp
                  ? 'Preview of the Kubernetes list in the new infrastructure experience'
                  : 'Preview of the new infrastructure experience'
              }
              css={css`
                width: 100%;
                display: block;
                border-radius: 6px;
              `}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiHorizontalRule margin="m" />
        <EuiText size="xs" color="subdued">
          <p>
            {mvp ? (
              <>
                <strong>Note:</strong> this version is a list of Hosts and Kubernetes. More exciting
                things are on the way. Once the new experience is on, they will flow in as they
                come. The switch is just for you, and you can switch back anytime from the three
                dots menu.
              </>
            ) : ga ? (
              <>
                <strong>Note:</strong> you have time to switch. On 30 September 2027 the classic
                experience will be deprecated completely, and only the new one will remain. Until
                then, this switch is just for you, and you can switch back from the three dots
                menu.
              </>
            ) : personal ? (
              <>
                <strong>Note:</strong> this switch is just for you. It does not change what anyone
                else sees. You can switch back anytime from the three dots menu.
              </>
            ) : (
              <>
                <strong>Note:</strong> As an admin, you can make this switch. Everyone using this
                space will see the new experience. You can switch back from the three dots menu or
                from <strong>Advanced Settings &gt; Observability</strong>.
              </>
            )}{' '}
            {ga
              ? 'If something feels off, hit "Give feedback".'
              : 'If something feels off, hit "Give feedback" — this is still being shaped and your input counts.'}
          </p>
        </EuiText>
        <EuiSpacer size="m" />
        <EuiFlexGroup justifyContent="flexEnd" gutterSize="m">
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty onClick={onDismiss} size="s">
              {mvp ? 'Remind me later' : 'Cancel'}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton fill onClick={onSwitch} iconType="merge" size="s">
              Switch
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiPanel>
    </div>
  );
};

interface OldExperiencePageProps {
  onSwitch: () => void;
  /** When provided, renders the ⋮ kebab toggle on the old-page overlay. */
  onToggleNewExperience?: (enabled: boolean) => void;
  /** Whether to show the transition modal on mount (default: true). */
  showTransitionModal?: boolean;
  /** Called when the switch modal is closed without switching. */
  onDeclineSwitch?: () => void;
  /** Mirrors the current new-experience choice. */
  newExperienceEnabled?: boolean;
  /** Ask why they left, only after an explicit turn-off. */
  showRevertFeedback?: boolean;
  /** Anyone-can-switch variant. Rewrites the modal and skips Advanced Settings. */
  personalSwitch?: boolean;
  /** Anyone MVP stage. Uses the in-progress modal copy. */
  mvp?: boolean;
  /** Anyone GA-ready stage. Uses the schema-agnostic and alert-sort copy. */
  ga?: boolean;
}

/**
 * Small kebab menu overlaid on the old-experience screenshot so users
 * can flip back to the new experience without visiting Settings.
 */
const OldPageKebab = ({
  onToggle,
  newExperienceEnabled,
}: {
  onToggle: (enabled: boolean) => void;
  newExperienceEnabled: boolean;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div
      css={css`
        position: absolute;
        top: ${(OLD_PAGE_KEBAB_TOP_PX / OLD_HOSTS_PAGE_HEIGHT_PX) * 100}%;
        right: ${(OLD_PAGE_KEBAB_RIGHT_PX / OLD_HOSTS_PAGE_WIDTH_PX) * 100}%;
        z-index: 100001;
      `}
    >
      <EuiPopover
        button={
          <EuiButtonIcon
            iconType="boxesVertical"
            aria-label={i18n.translate('xpack.streams.entityCentricLab.oldPage.moreActions', {
              defaultMessage: 'More actions',
            })}
            color="text"
            display="base"
            size="s"
            onClick={() => setIsOpen(!isOpen)}
            data-test-subj="oldPageMoreActions"
          />
        }
        isOpen={isOpen}
        closePopover={() => setIsOpen(false)}
        anchorPosition="downRight"
        panelPaddingSize="none"
        repositionOnScroll
      >
        <EuiContextMenuPanel
          size="s"
          items={[
            <EuiContextMenuItem
              key="new-experience-toggle"
              icon="visGauge"
              onClick={() => {
                setIsOpen(false);
                onToggle(!newExperienceEnabled);
              }}
              css={css`
                cursor: pointer;
              `}
              data-test-subj="oldPageNewExperienceItem"
            >
              <EuiFlexGroup
                alignItems="center"
                justifyContent="spaceBetween"
                gutterSize="s"
                responsive={false}
              >
                <EuiFlexItem grow={false}>
                  {i18n.translate('xpack.streams.entityCentricLab.oldPage.newExperience', {
                    defaultMessage: 'New experience',
                  })}
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiSwitch
                    label=""
                    showLabel={false}
                    checked={newExperienceEnabled}
                    onChange={(e) => {
                      setIsOpen(false);
                      onToggle(e.target.checked);
                    }}
                    compressed
                    data-test-subj="oldPageNewExperienceSwitch"
                  />
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiContextMenuItem>,
            <EuiHorizontalRule key="old-page-more-actions-hr" margin="none" />,
            <EuiContextMenuItem
              key="documentation"
              icon="documentation"
              onClick={() => {
                setIsOpen(false);
                window.open('https://ela.st/entity-centric-docs', '_blank');
              }}
              data-test-subj="oldPageDocumentation"
            >
              {i18n.translate('xpack.streams.entityCentricLab.entities.moreActions.documentation', {
                defaultMessage: 'View documentation',
              })}
            </EuiContextMenuItem>,
            <EuiContextMenuItem
              key="feedback"
              icon="editorComment"
              onClick={() => {
                setIsOpen(false);
                window.open(FEEDBACK_FORM_URL, '_blank', 'noopener,noreferrer');
              }}
              data-test-subj="oldPageFeedback"
            >
              {i18n.translate('xpack.streams.entityCentricLab.entities.moreActions.feedback', {
                defaultMessage: 'Feedback',
              })}
            </EuiContextMenuItem>,
          ]}
        />
      </EuiPopover>
    </div>
  );
};

/**
 * Shown on the classic screenshot after the new experience is turned off.
 * Share feedback reveals a short form about why they switched back.
 */
const ClassicRevertModal = ({
  personal,
  onDismiss,
  onSent,
}: {
  personal: boolean;
  onDismiss: () => void;
  onSent: () => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const [showFeedbackForm, setShowFeedbackForm] = useState(false);
  const [reason, setReason] = useState('');
  const [task, setTask] = useState('');
  const [details, setDetails] = useState('');
  const closeLabel = i18n.translate(
    'xpack.streams.entityCentricLab.oldPage.revertModal.close',
    { defaultMessage: 'Close' }
  );
  const reasonOptions = [
    {
      value: 'missing',
      text: i18n.translate('xpack.streams.entityCentricLab.oldPage.revertModal.reasonMissing', {
        defaultMessage: 'Something I need is missing',
      }),
    },
    {
      value: 'harder',
      text: i18n.translate('xpack.streams.entityCentricLab.oldPage.revertModal.reasonHarder', {
        defaultMessage: 'The new experience was harder to use',
      }),
    },
    {
      value: 'looking',
      text: i18n.translate('xpack.streams.entityCentricLab.oldPage.revertModal.reasonLooking', {
        defaultMessage: 'I was only taking a look',
      }),
    },
    {
      value: 'wrong',
      text: i18n.translate('xpack.streams.entityCentricLab.oldPage.revertModal.reasonWrong', {
        defaultMessage: 'Something looked wrong',
      }),
    },
    {
      value: 'other',
      text: i18n.translate('xpack.streams.entityCentricLab.oldPage.revertModal.reasonOther', {
        defaultMessage: 'Another reason',
      }),
    },
  ];

  return (
    <>
      <div
        css={css`
          position: absolute;
          inset: 0;
          z-index: 100002;
          background: ${euiTheme.colors.backgroundBaseInteractiveOverlay};
        `}
      />
      <div
        css={css`
          position: absolute;
          inset: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 100003;
          padding: ${euiTheme.size.l};
        `}
        data-test-subj="entityCentricLabClassicRevertModal"
      >
        <EuiPanel
          hasShadow
          paddingSize="l"
          css={css`
            position: relative;
            max-width: 520px;
            width: 100%;
            max-height: 90vh;
            overflow-y: auto;
            border-radius: ${euiTheme.border.radius.medium};
          `}
        >
          <EuiButtonIcon
            iconType="cross"
            aria-label={closeLabel}
            color="text"
            onClick={onDismiss}
            css={css`
              position: absolute;
              top: 12px;
              right: 12px;
              z-index: 1;
            `}
            data-test-subj="entityCentricLabClassicRevertModalDismiss"
          />
          <EuiTitle size="m">
            <h2>
              {personal ? (
                <FormattedMessage
                  id="xpack.streams.entityCentricLab.oldPage.revertModal.personalTitle"
                  defaultMessage="You are back on the classic experience"
                />
              ) : (
                <FormattedMessage
                  id="xpack.streams.entityCentricLab.oldPage.revertModal.spaceTitle"
                  defaultMessage="This space is back on the classic experience"
                />
              )}
            </h2>
          </EuiTitle>
          <EuiSpacer size="m" />
          <EuiText size="s">
            <p>
              {personal ? (
                <FormattedMessage
                  id="xpack.streams.entityCentricLab.oldPage.revertModal.personalBody"
                  defaultMessage="This only changes what you see."
                />
              ) : (
                <FormattedMessage
                  id="xpack.streams.entityCentricLab.oldPage.revertModal.spaceBody"
                  defaultMessage="Everyone using this space sees the classic infrastructure experience again."
                />
              )}
            </p>
            <p>
              <FormattedMessage
                id="xpack.streams.entityCentricLab.oldPage.revertModal.reason"
                defaultMessage="We want to learn more about why you came back to the classic experience."
              />
            </p>
          </EuiText>
          {showFeedbackForm ? (
            <>
              <EuiSpacer size="m" />
              <EuiForm
                component="form"
                onSubmit={(event) => event.preventDefault()}
                data-test-subj="entityCentricLabClassicRevertModalForm"
              >
                <EuiFormRow
                  label={i18n.translate(
                    'xpack.streams.entityCentricLab.oldPage.revertModal.reasonLabel',
                    { defaultMessage: 'Why did you switch back?' }
                  )}
                >
                  <EuiSelect
                    hasNoInitialSelection
                    options={reasonOptions}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    data-test-subj="entityCentricLabClassicRevertModalReason"
                  />
                </EuiFormRow>
                <EuiFormRow
                  label={i18n.translate(
                    'xpack.streams.entityCentricLab.oldPage.revertModal.taskLabel',
                    { defaultMessage: 'What were you trying to do?' }
                  )}
                >
                  <EuiFieldText
                    value={task}
                    maxLength={200}
                    onChange={(event) => setTask(event.target.value)}
                    data-test-subj="entityCentricLabClassicRevertModalTask"
                  />
                </EuiFormRow>
                <EuiFormRow
                  label={i18n.translate(
                    'xpack.streams.entityCentricLab.oldPage.revertModal.detailsLabel',
                    { defaultMessage: 'Anything else we should know?' }
                  )}
                >
                  <EuiTextArea
                    value={details}
                    maxLength={1000}
                    rows={3}
                    onChange={(event) => setDetails(event.target.value)}
                    data-test-subj="entityCentricLabClassicRevertModalDetails"
                  />
                </EuiFormRow>
              </EuiForm>
            </>
          ) : null}
          <EuiSpacer size="l" />
          <EuiFlexGroup justifyContent="flexEnd" gutterSize="m">
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty onClick={onDismiss} size="s">
                {closeLabel}
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              {showFeedbackForm ? (
                <EuiButton
                  fill
                  size="s"
                  disabled={reason.length === 0}
                  onClick={onSent}
                  data-test-subj="entityCentricLabClassicRevertModalSend"
                >
                  <FormattedMessage
                    id="xpack.streams.entityCentricLab.oldPage.revertModal.send"
                    defaultMessage="Send feedback"
                  />
                </EuiButton>
              ) : (
                <EuiButton
                  fill
                  size="s"
                  iconType="editorComment"
                  onClick={() => setShowFeedbackForm(true)}
                  data-test-subj="entityCentricLabClassicRevertModalFeedback"
                >
                  <FormattedMessage
                    id="xpack.streams.entityCentricLab.oldPage.revertModal.feedback"
                    defaultMessage="Share feedback"
                  />
                </EuiButton>
              )}
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiPanel>
      </div>
    </>
  );
};

export const OldExperiencePage = ({
  onSwitch,
  onToggleNewExperience,
  showTransitionModal = true,
  onDeclineSwitch,
  newExperienceEnabled = false,
  showRevertFeedback = false,
  personalSwitch = false,
  mvp = false,
  ga = false,
}: OldExperiencePageProps) => {
  const { euiTheme } = useEuiTheme();
  const [showModal, setShowModal] = useState(showTransitionModal);
  const [revertModalDismissed, setRevertModalDismissed] = useState(false);
  const [feedbackThanksVisible, setFeedbackThanksVisible] = useState(false);

  useEffect(() => {
    if (!feedbackThanksVisible) {
      return;
    }
    const timeoutId = window.setTimeout(() => setFeedbackThanksVisible(false), 5000);
    return () => window.clearTimeout(timeoutId);
  }, [feedbackThanksVisible]);

  // Parent turned off the transition flow — never leave the scrim up.
  useEffect(() => {
    if (!showTransitionModal) {
      setShowModal(false);
    }
  }, [showTransitionModal]);

  // Parent turned the transition flow back on — show modal + scrim again.
  useEffect(() => {
    if (showTransitionModal) {
      setShowModal(true);
    }
  }, [showTransitionModal]);

  const modalActive = showTransitionModal && showModal;

  const handleSwitch = () => {
    onSwitch();
  };

  return createPortal(
    <div
      css={css`
        position: fixed;
        inset: 0;
        z-index: 100000;
        overflow: hidden;
        background: ${euiTheme.colors.backgroundBasePlain};
      `}
    >
      <div
        css={css`
          position: relative;
          /* Largest “contain” box that fits the viewport (same as object-fit: contain). */
          width: min(100vw, calc(100vh * ${OLD_HOSTS_PAGE_WIDTH_PX} / ${OLD_HOSTS_PAGE_HEIGHT_PX}));
          height: min(
            100vh,
            calc(100vw * ${OLD_HOSTS_PAGE_HEIGHT_PX} / ${OLD_HOSTS_PAGE_WIDTH_PX})
          );
        `}
      >
        <img
          src={oldHostsPageUrl}
          alt="Old Infrastructure Inventory"
          width={OLD_HOSTS_PAGE_WIDTH_PX}
          height={OLD_HOSTS_PAGE_HEIGHT_PX}
          css={css`
            display: block;
            width: 100%;
            height: 100%;
            pointer-events: none;
          `}
        />
        {!modalActive && onToggleNewExperience ? (
          <OldPageKebab
            onToggle={onToggleNewExperience}
            newExperienceEnabled={newExperienceEnabled}
          />
        ) : null}
      </div>
      {!modalActive && showRevertFeedback && !newExperienceEnabled && !revertModalDismissed ? (
        <ClassicRevertModal
          personal={personalSwitch}
          onDismiss={() => setRevertModalDismissed(true)}
          onSent={() => {
            setRevertModalDismissed(true);
            setFeedbackThanksVisible(true);
          }}
        />
      ) : null}
      {modalActive ? (
        <>
          <div
            css={css`
              position: absolute;
              inset: 0;
              background: ${euiTheme.colors.backgroundBaseInteractiveOverlay};
            `}
          />
          <TransitionModal
            onSwitch={handleSwitch}
            onDismiss={() => {
              setShowModal(false);
              onDeclineSwitch?.();
            }}
            personal={personalSwitch}
            mvp={mvp}
            ga={ga}
          />
        </>
      ) : null}
      {feedbackThanksVisible ? (
        <div
          css={css`
            position: absolute;
            z-index: 100004;
            right: ${euiTheme.size.l};
            bottom: ${euiTheme.size.l};
            width: 360px;
            max-width: calc(100% - ${euiTheme.size.xl});
          `}
        >
          <EuiToast
            title={
              <FormattedMessage
                id="xpack.streams.entityCentricLab.oldPage.revertModal.thanksTitle"
                defaultMessage="Thanks for the feedback"
              />
            }
            color="success"
            onClose={() => setFeedbackThanksVisible(false)}
            data-test-subj="entityCentricLabClassicRevertThanksToast"
          >
            <p>
              <FormattedMessage
                id="xpack.streams.entityCentricLab.oldPage.revertModal.thanksText"
                defaultMessage="It helps us improve the new experience."
              />
            </p>
          </EuiToast>
        </div>
      ) : null}
    </div>,
    document.body
  );
};
