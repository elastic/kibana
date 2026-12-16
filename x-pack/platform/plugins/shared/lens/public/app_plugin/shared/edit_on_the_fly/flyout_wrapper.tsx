/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiTitle,
  EuiToolTip,
  EuiButton,
  EuiLink,
  EuiBetaBadge,
  EuiSpacer,
  EuiText,
  EuiCallOut,
  useEuiTheme,
} from '@elastic/eui';
import { css, Global } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { useChromeStyle } from '@kbn/core-chrome-browser-hooks';
import { DRAG_DROP_EXTRA_TARGETS_WIDTH, DRAG_DROP_EXTRA_TARGETS_PADDING } from '@kbn/lens-common';
import type { FlyoutWrapperProps } from './types';

const applyAndCloseLabel = i18n.translate('xpack.lens.config.applyFlyoutLabel', {
  defaultMessage: 'Apply and close',
});

const closeConfigurationLabel = i18n.translate('xpack.lens.config.closeFlyoutAriaLabel', {
  defaultMessage: 'Close configuration',
});

export const FlyoutWrapper = ({
  children,
  toolbar,
  layerTabs,
  isInlineFlyoutVisible,
  isScrollable,
  displayFlyoutHeader,
  isSaveable,
  onCancel,
  navigateToLensEditor,
  onApply,
  isReadOnly,
  applyButtonLabel = applyAndCloseLabel,
  applyButtonDisabledTooltip,
}: FlyoutWrapperProps) => {
  const { euiTheme } = useEuiTheme();
  const chromeStyle = useChromeStyle();
  /**
   * EUI clips right flyouts at -50% of their width, and project chrome replaces
   * it with a rounded inset(0 0 0 -50%). On narrow flyouts that cuts the
   * drag-drop extras, so extend the left edge by the extra-target gutter.
   * Only project chrome is framed and has the flyout touching the frame corners;
   * classic chrome keeps the app top bar above the flyout, so corners stay square.
   */
  const rightCornerRadius = chromeStyle === 'project' ? euiTheme.border.radius.frame : '0px';
  const customizeLensClipPathFix = css`
    body
      .euiFlyout[class*='right'][data-test-subj='customizeLens']:not(
        [data-managed-flyout-layout-mode='side-by-side'][data-managed-flyout-level='child']
      ) {
      clip-path: inset(
        0 0 0 -${DRAG_DROP_EXTRA_TARGETS_PADDING}px round 0 ${rightCornerRadius}
          ${rightCornerRadius} 0
      ) !important;
    }
  `;
  return (
    <>
      <Global styles={customizeLensClipPathFix} />
      {isInlineFlyoutVisible && displayFlyoutHeader && (
        <EuiFlyoutHeader
          hasBorder={false}
          css={css`
            pointer-events: auto;
            background-color: ${euiTheme.colors.emptyShade};
          `}
          data-test-subj="editFlyoutHeader"
        >
          {/* Header row 1: Title + close (same onCancel as footer Cancel) */}
          <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiTitle size="xs" data-test-subj="inlineEditingFlyoutLabel">
                <h2>
                  <EuiFlexGroup alignItems="center" responsive={false} gutterSize="xs">
                    <EuiFlexItem grow={false}>
                      {i18n.translate('xpack.lens.config.showVisualizationLabel', {
                        defaultMessage: 'Configuration',
                      })}
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      <EuiToolTip
                        title={i18n.translate('xpack.lens.config.experimentalLabelDataview.title', {
                          defaultMessage: 'Technical preview',
                        })}
                        content={i18n.translate(
                          'xpack.lens.config.experimentalLabelDataview.content',
                          {
                            defaultMessage:
                              'Inline editing currently offers limited configuration options.',
                          }
                        )}
                      >
                        <EuiBetaBadge
                          tabIndex={0}
                          label=""
                          iconType="flask"
                          size="s"
                          css={css`
                            vertical-align: middle;
                          `}
                        />
                      </EuiToolTip>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                </h2>
              </EuiTitle>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiToolTip content={closeConfigurationLabel} disableScreenReaderOutput>
                <EuiButtonIcon
                  color="text"
                  iconType="cross"
                  onClick={onCancel}
                  data-test-subj="euiFlyoutCloseButton"
                  aria-label={closeConfigurationLabel}
                />
              </EuiToolTip>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="m" />
          {/* Header row 2: Edit in Lens and button groups */}
          {(navigateToLensEditor || toolbar) && (
            <>
              <EuiFlexGroup
                gutterSize="xs"
                justifyContent="spaceBetween"
                alignItems="center"
                responsive={false}
              >
                {navigateToLensEditor && !isReadOnly && (
                  <EuiFlexItem grow={false}>
                    <EuiText size="xs">
                      <EuiLink
                        onClick={navigateToLensEditor}
                        data-test-subj="navigateToLensEditorLink"
                      >
                        {i18n.translate('xpack.lens.config.editLinkLabel', {
                          defaultMessage: 'Edit in Lens',
                        })}
                      </EuiLink>
                    </EuiText>
                  </EuiFlexItem>
                )}
                {/* Empty growing flex item to push toolbar to the right */}
                <EuiFlexItem grow={true} />
                {toolbar ?? null}
              </EuiFlexGroup>
            </>
          )}
          {/* Header row 3: Layer tabs */}
          {layerTabs ? (
            <div
              // Adding negative margin to compensate for EuiFlyout header padding.
              // The min height reserves the spacing below the toolbar when
              // LayerTabs renders nothing (single layer).
              css={css({
                marginInline: `-${euiTheme.size.base}`,
                minBlockSize: euiTheme.size.base,
              })}
            >
              {layerTabs}
            </div>
          ) : null}
        </EuiFlyoutHeader>
      )}
      {isInlineFlyoutVisible && isReadOnly ? (
        <div
          // Same inline inset as the flyout header so the callout aligns with it
          css={css({
            padding: euiTheme.size.base,
            paddingBlockEnd: 0,
            pointerEvents: 'auto',
            backgroundColor: euiTheme.colors.emptyShade,
          })}
        >
          <EuiCallOut
            announceOnMount={false}
            title={i18n.translate('xpack.lens.config.readOnly', {
              defaultMessage: 'Read-only: Changes will be reverted on close',
            })}
            color="warning"
            iconType="warning"
            size="s"
          />
        </div>
      ) : null}

      <EuiFlyoutBody
        className="lnsEditFlyoutBody"
        css={css`
          // styles needed to display extra drop targets that are outside of the config panel main area
          overflow-y: auto;
          padding-left: ${DRAG_DROP_EXTRA_TARGETS_PADDING}px;
          margin-left: -${DRAG_DROP_EXTRA_TARGETS_PADDING}px;
          pointer-events: none;
          // Override the default max-width of drag-drop extra targets to reduce
          // horizontal overflow space requirements
          .domDroppable__extraTargets {
            width: ${DRAG_DROP_EXTRA_TARGETS_WIDTH}px;
          }
          .euiFlyoutBody__overflow {
            transform: initial;
            -webkit-mask-image: none;
            padding-left: inherit;
            margin-left: inherit;
            ${
              !isScrollable &&
              `
                overflow-y: hidden;
              `
            }
            > * {
              pointer-events: auto;
            }
          }
          // && outranks the host flyout's paddingSize rule, which can be inserted after this one
          && .euiFlyoutBody__overflowContent {
            background-color: ${euiTheme.colors.emptyShade};
            padding: 0;
          }
        `}
      >
        {children}
      </EuiFlyoutBody>
      {isInlineFlyoutVisible && (
        <EuiFlyoutFooter>
          <EuiFlexGroup justifyContent="spaceBetween">
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                id="lnsCancelEditOnFlyFlyout"
                onClick={onCancel}
                flush="left"
                aria-label={i18n.translate('xpack.lens.config.cancelFlyoutAriaLabel', {
                  defaultMessage: 'Cancel applied changes',
                })}
                data-test-subj="cancelFlyoutButton"
              >
                <FormattedMessage
                  id="xpack.lens.config.cancelFlyoutLabel"
                  defaultMessage="Cancel"
                />
              </EuiButtonEmpty>
            </EuiFlexItem>
            {isReadOnly ? null : (
              <EuiFlexItem grow={false}>
                <EuiToolTip
                  content={applyButtonDisabledTooltip}
                  display={applyButtonDisabledTooltip ? 'inlineBlock' : 'block'}
                >
                  <EuiButton
                    onClick={onApply}
                    fill
                    disabled={!isSaveable}
                    hasAriaDisabled
                    iconType="check"
                    data-test-subj="applyFlyoutButton"
                  >
                    {applyButtonLabel}
                  </EuiButton>
                </EuiToolTip>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        </EuiFlyoutFooter>
      )}
    </>
  );
};
