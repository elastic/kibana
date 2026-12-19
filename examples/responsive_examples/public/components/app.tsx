/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { css } from '@emotion/react';
import moment from 'moment';
import {
  EuiBadge,
  EuiBreakpointContainer,
  EuiBreakpointScope,
  EuiButton,
  EuiComboBox,
  EuiDatePicker,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiPageTemplate,
  EuiPanel,
  EuiPopover,
  EuiPortal,
  EuiProvider,
  EuiResizableContainer,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiMaxBreakpoint,
  useEuiTheme,
} from '@elastic/eui';
import type { CoreStart } from '@kbn/core/public';
import { APP_MAIN_CONTAINER_ID } from '@kbn/core-chrome-layout-constants';

import { BreakpointReadout } from './breakpoint_readout';

const COMBO_OPTIONS = [
  { label: 'xs (< 575px)' },
  { label: 's (575px–767px)' },
  { label: 'm (768px–991px)' },
  { label: 'l (992px–1199px)' },
  { label: 'xl (>= 1200px)' },
];

const readMainPadding = () =>
  document.getElementById(APP_MAIN_CONTAINER_ID)?.style.paddingInlineEnd || '(none)';

const AppContainerPadding: React.FC = () => {
  const [padding, setPadding] = useState(readMainPadding);

  useEffect(() => {
    const container = document.getElementById(APP_MAIN_CONTAINER_ID);
    if (!container) return;
    const observer = new MutationObserver(() => setPadding(readMainPadding()));
    observer.observe(container, { attributes: true, attributeFilter: ['style'] });
    setPadding(readMainPadding());
    return () => observer.disconnect();
  }, []);

  return (
    <EuiText size="xs" color="subdued">
      <code>#app-main-container</code> padding-inline-end:{' '}
      <strong data-test-subj="responsiveMainPadding">{padding}</strong>
    </EuiText>
  );
};

const PortalInsideScopedContent: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { euiTheme } = useEuiTheme();
  const compactBanner = css`
    padding: ${euiTheme.size.m};
    border: 2px solid ${euiTheme.colors.success};
    background: ${euiTheme.colors.emptyShade};
    ${useEuiMaxBreakpoint('m')} {
      border-color: ${euiTheme.colors.warning};
    }
  `;

  return (
    <div css={compactBanner} data-test-subj="goodPortalBox">
      <BreakpointReadout
        label="Inside EuiPortal (good: styles inside portal)"
        testSubjPrefix="goodPortal"
      />
      <EuiSpacer size="s" />
      <EuiText size="xs" color="subdued">
        Border turns warning below viewport <code>m</code> because <code>useEuiMaxBreakpoint</code>{' '}
        ran inside <code>EuiPortal</code> (emits <code>@media</code>).
      </EuiText>
      <EuiSpacer size="s" />
      <EuiButton size="s" onClick={onClose}>
        Close
      </EuiButton>
    </div>
  );
};

const SeparateRootWidget: React.FC<{
  core: CoreStart;
  mode: 'marker' | 'explicit';
}> = ({ core, mode }) => {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const content =
      mode === 'marker' ? (
        core.rendering.addContext(
          <BreakpointReadout
            label="Separate root (addContext marker)"
            testSubjPrefix="separateRootMarker"
          />
        )
      ) : (
        <EuiProvider>
          <EuiBreakpointScope element={host}>
            <BreakpointReadout
              label="Separate root (explicit EuiBreakpointScope)"
              testSubjPrefix="separateRootExplicit"
            />
          </EuiBreakpointScope>
        </EuiProvider>
      );

    ReactDOM.render(content, host);
    return () => {
      ReactDOM.unmountComponentAtNode(host);
    };
  }, [core, mode]);

  return (
    <EuiPanel hasBorder paddingSize="s">
      <div ref={hostRef} />
    </EuiPanel>
  );
};

interface AppProps {
  core: CoreStart;
}

export const App: React.FC<AppProps> = ({ core }) => {
  const { euiTheme } = useEuiTheme();
  const flyoutHistoryKey = useMemo(() => Symbol('responsive-examples-flyouts'), []);

  // Flyouts
  const [isPushLFlyoutOpen, setIsPushLFlyoutOpen] = useState(false);
  const [isChildFlyoutOpen, setIsChildFlyoutOpen] = useState(false);
  const [isPushXlFlyoutOpen, setIsPushXlFlyoutOpen] = useState(false);
  const [isStandalonePushOpen, setIsStandalonePushOpen] = useState(false);
  const [isOverlayFlyoutOpen, setIsOverlayFlyoutOpen] = useState(false);

  // Portals / overlays
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const [isInsertedPortalOpen, setIsInsertedPortalOpen] = useState(false);
  const [portalStyleDemo, setPortalStyleDemo] = useState<'none' | 'good' | 'antipattern'>('none');
  const [selectedDate, setSelectedDate] = useState(moment());
  const [selectedComboOptions, setSelectedComboOptions] = useState([COMBO_OPTIONS[2]]);
  const portalAnchorRef = useRef<HTMLDivElement>(null);

  // Sticky / fixed / bottom bar
  const [showPageBottomBar, setShowPageBottomBar] = useState(false);
  const [showFixedBottomBar, setShowFixedBottomBar] = useState(false);

  // Computed inside #app-main-container (emits @container euiBreakpointContainer)
  const appCompactGrid = css`
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: ${euiTheme.size.s};
    ${useEuiMaxBreakpoint('s')} {
      grid-template-columns: 1fr;
    }
  `;

  // Deliberate anti-pattern: computed ABOVE EuiPortal while inside #app-main-container
  const leakedPortalStyle = css`
    position: fixed;
    bottom: ${euiTheme.size.xl};
    right: ${euiTheme.size.xl};
    z-index: ${euiTheme.levels.modal};
    max-width: 420px;
    padding: ${euiTheme.size.m};
    border: 2px solid ${euiTheme.colors.danger};
    background: ${euiTheme.colors.emptyShade};
    ${useEuiMaxBreakpoint('m')} {
      border-color: ${euiTheme.colors.warning};
    }
  `;

  const floatingPortalWrapper = css`
    position: fixed;
    bottom: ${euiTheme.size.xl};
    right: ${euiTheme.size.xl};
    z-index: ${euiTheme.levels.modal};
    max-width: 440px;
  `;

  const openOverlayServiceFlyout = () => {
    const ref = core.overlays.openFlyout(
      (element) => {
        ReactDOM.render(
          core.rendering.addContext(
            <>
              <EuiFlyoutHeader hasBorder>
                <EuiTitle size="m">
                  <h2>Overlay Service Push Flyout</h2>
                </EuiTitle>
              </EuiFlyoutHeader>
              <EuiFlyoutBody>
                <BreakpointReadout
                  label="Inside overlays.openFlyout"
                  testSubjPrefix="overlayServiceFlyout"
                />
                <EuiSpacer size="m" />
                <EuiText size="s">
                  <p>
                    Opened via <code>core.overlays.openFlyout</code> (separate React root on{' '}
                    <code>document.body</code>). Should stay in viewport mode while pushing{' '}
                    <code>#app-main-container</code>.
                  </p>
                </EuiText>
              </EuiFlyoutBody>
            </>
          ),
          element
        );
        return () => ReactDOM.unmountComponentAtNode(element);
      },
      { type: 'push', size: '500px', resizable: true, pushMinBreakpoint: 'l' }
    );
    return ref;
  };

  const openOverlayServiceModal = () => {
    const ref = core.overlays.openModal((element) => {
      ReactDOM.render(
        core.rendering.addContext(
          <EuiModal aria-label="Overlay Service Modal" onClose={() => ref.close()}>
            <EuiModalHeader>
              <EuiModalHeaderTitle>Overlay Service Modal</EuiModalHeaderTitle>
            </EuiModalHeader>
            <EuiModalBody>
              <BreakpointReadout
                label="Inside overlays.openModal"
                testSubjPrefix="overlayServiceModal"
              />
              <EuiSpacer size="s" />
              <EuiText size="s">
                <p>
                  Separate root mounted on <code>document.body</code>. Should stay in viewport mode.
                </p>
              </EuiText>
            </EuiModalBody>
            <EuiModalFooter>
              <EuiButton onClick={() => ref.close()}>Close</EuiButton>
            </EuiModalFooter>
          </EuiModal>
        ),
        element
      );
      return () => ReactDOM.unmountComponentAtNode(element);
    });
  };

  return (
    <EuiPageTemplate restrictWidth={false} panelled={false} grow={false}>
      <EuiPageTemplate.Header
        iconType="logoElastic"
        pageTitle="Responsive Container Queries Examples"
        description="Interactive sandbox for EuiBreakpointContainer edge cases in Kibana. Toggle the left nav, drag the Chrome sidebar, or open flyouts and modals below."
      />

      {/* 1. App Area Live Readout & CSS/JS Parity */}
      <EuiPageTemplate.Section>
        <EuiTitle size="s">
          <h2>1. App Area Live Readout & CSS/JS Parity</h2>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiPanel hasBorder>
          <BreakpointReadout label="App Area" testSubjPrefix="appArea" />
          <EuiSpacer size="xs" />
          <AppContainerPadding />
          <EuiSpacer size="m" />
          <EuiFlexGroup data-test-subj="appAreaFlexGroup">
            <EuiFlexItem>
              <EuiPanel color="subdued" hasBorder paddingSize="s">
                EuiFlexGroup col 1 (stacks below <code>m</code> = 768px)
              </EuiPanel>
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiPanel color="subdued" hasBorder paddingSize="s">
                EuiFlexGroup col 2
              </EuiPanel>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="s" />
          <div css={appCompactGrid} data-test-subj="appAreaCompactGrid">
            <EuiPanel color="subdued" hasBorder paddingSize="s">
              CSS <code>useEuiMaxBreakpoint(&apos;s&apos;)</code> col 1 (stacks below 575px)
            </EuiPanel>
            <EuiPanel color="subdued" hasBorder paddingSize="s">
              CSS <code>useEuiMaxBreakpoint(&apos;s&apos;)</code> col 2
            </EuiPanel>
          </div>
        </EuiPanel>
      </EuiPageTemplate.Section>

      {/* 2. Push, Overlay & Nested Flyouts */}
      <EuiPageTemplate.Section>
        <EuiTitle size="s">
          <h2>2. Push, Overlay & Nested Flyouts</h2>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiPanel hasBorder>
          <EuiFlexGroup responsive={false} wrap gutterSize="s">
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                data-test-subj="openPushLFlyoutBtn"
                onClick={() => setIsPushLFlyoutOpen(true)}
              >
                Push flyout (min: l, resizable)
              </EuiButton>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                data-test-subj="openPushXlFlyoutBtn"
                onClick={() => setIsPushXlFlyoutOpen(true)}
              >
                Push flyout (min: xl, 544px)
              </EuiButton>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                data-test-subj="openStandalonePushFlyoutBtn"
                onClick={() => setIsStandalonePushOpen(true)}
              >
                Standalone push (container=null)
              </EuiButton>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                data-test-subj="openOverlayFlyoutBtn"
                onClick={() => setIsOverlayFlyoutOpen(true)}
              >
                Overlay flyout
              </EuiButton>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                data-test-subj="openOverlayServiceFlyoutBtn"
                onClick={openOverlayServiceFlyout}
              >
                core.overlays.openFlyout (push)
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiPanel>
      </EuiPageTemplate.Section>

      {/* 3. Portals, Overlays & Scroll Lock */}
      <EuiPageTemplate.Section>
        <EuiTitle size="s">
          <h2>3. Portals, DatePicker & Scroll Lock (no body fallback)</h2>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiPanel hasBorder>
          <EuiFlexGroup responsive={false} wrap gutterSize="s" alignItems="center">
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                data-test-subj="openModalBtn"
                onClick={() => setIsModalOpen(true)}
              >
                Open EuiModal (check scroll lock + viewport mode)
              </EuiButton>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiPopover
                aria-label="Portaled popover breakpoint readout"
                button={
                  <EuiButton
                    size="s"
                    data-test-subj="openPopoverBtn"
                    onClick={() => setIsPopoverOpen((v) => !v)}
                  >
                    Toggle EuiPopover
                  </EuiButton>
                }
                isOpen={isPopoverOpen}
                closePopover={() => setIsPopoverOpen(false)}
              >
                <div style={{ maxWidth: 420 }}>
                  <BreakpointReadout label="Inside EuiPopover" testSubjPrefix="popover" />
                </div>
              </EuiPopover>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                data-test-subj="toggleInsertedPortalBtn"
                onClick={() => setIsInsertedPortalOpen((v) => !v)}
              >
                {isInsertedPortalOpen ? 'Hide' : 'Show'} EuiPortal inserted inside container
              </EuiButton>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                color={portalStyleDemo === 'good' ? 'success' : 'primary'}
                data-test-subj="showGoodPortalBtn"
                onClick={() => setPortalStyleDemo((v) => (v === 'good' ? 'none' : 'good'))}
              >
                Portal styles: good
              </EuiButton>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                color={portalStyleDemo === 'antipattern' ? 'danger' : 'primary'}
                data-test-subj="showAntiPatternPortalBtn"
                onClick={() =>
                  setPortalStyleDemo((v) => (v === 'antipattern' ? 'none' : 'antipattern'))
                }
              >
                Portal styles: anti-pattern
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>

          <EuiSpacer size="m" />
          <div ref={portalAnchorRef} />
          {isInsertedPortalOpen && portalAnchorRef.current && (
            <EuiPortal insert={{ sibling: portalAnchorRef.current, position: 'after' }}>
              <EuiPanel color="subdued" hasBorder paddingSize="s" style={{ marginBottom: 12 }}>
                <BreakpointReadout
                  label="EuiPortal inserted into #app-main-container"
                  testSubjPrefix="insertedPortal"
                />
              </EuiPanel>
            </EuiPortal>
          )}

          <EuiFlexGroup gutterSize="m" alignItems="flexStart">
            <EuiFlexItem grow={false}>
              <EuiText size="xs">
                <strong>DatePicker (portaled popover):</strong>
              </EuiText>
              <EuiSpacer size="xs" />
              <EuiDatePicker
                selected={selectedDate}
                onChange={(d) => d && setSelectedDate(d)}
                showTimeSelect
                aria-label="Portaled date picker"
                data-test-subj="portaledDatePicker"
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="xs">
                <strong>ComboBox (portaled dropdown):</strong>
              </EuiText>
              <EuiSpacer size="xs" />
              <EuiComboBox
                aria-label="Breakpoint options"
                options={COMBO_OPTIONS}
                selectedOptions={selectedComboOptions}
                onChange={(opts) => setSelectedComboOptions(opts)}
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="xs">
                <strong>DatePicker (inline inside container):</strong>
              </EuiText>
              <EuiSpacer size="xs" />
              <EuiDatePicker
                inline
                selected={selectedDate}
                onChange={(d) => d && setSelectedDate(d)}
                aria-label="Inline date picker"
                data-test-subj="inlineDatePicker"
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiPanel>
      </EuiPageTemplate.Section>

      {/* 4. Nested EuiBreakpointContainer & Cross-Root EuiBreakpointScope */}
      <EuiPageTemplate.Section>
        <EuiTitle size="s">
          <h2>4. Nested EuiBreakpointContainer & Cross-Root EuiBreakpointScope</h2>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiPanel hasBorder>
          <EuiResizableContainer style={{ minHeight: 200 }}>
            {(EuiResizablePanel, EuiResizableButton) => (
              <>
                <EuiResizablePanel initialSize={60} minSize="220px" paddingSize="s">
                  <EuiBreakpointContainer data-test-subj="nestedBreakpointContainer">
                    <BreakpointReadout label="Nested Container" testSubjPrefix="nestedContainer" />
                    <EuiSpacer size="s" />
                    <EuiFlexGroup data-test-subj="nestedFlexGroup">
                      <EuiFlexItem>
                        <EuiPanel color="subdued" hasBorder paddingSize="s">
                          Nested col 1 (stacks at inner 768px)
                        </EuiPanel>
                      </EuiFlexItem>
                      <EuiFlexItem>
                        <EuiPanel color="subdued" hasBorder paddingSize="s">
                          Nested col 2
                        </EuiPanel>
                      </EuiFlexItem>
                    </EuiFlexGroup>
                  </EuiBreakpointContainer>
                </EuiResizablePanel>
                <EuiResizableButton />
                <EuiResizablePanel initialSize={40} minSize="120px" color="subdued" paddingSize="s">
                  <EuiText size="s">
                    <p>
                      Drag divider to shrink the nested container independently of{' '}
                      <code>#app-main-container</code> (same pattern as 2Panel / side panels).
                    </p>
                  </EuiText>
                </EuiResizablePanel>
              </>
            )}
          </EuiResizableContainer>

          <EuiSpacer size="m" />
          <EuiFlexGroup gutterSize="s">
            <EuiFlexItem>
              <SeparateRootWidget core={core} mode="marker" />
            </EuiFlexItem>
            <EuiFlexItem>
              <SeparateRootWidget core={core} mode="explicit" />
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="s" />
          <EuiButton
            size="s"
            data-test-subj="openOverlayServiceModalBtn"
            onClick={openOverlayServiceModal}
          >
            Open core.overlays.openModal (separate root on document.body)
          </EuiButton>
        </EuiPanel>
      </EuiPageTemplate.Section>

      {/* 5. Sticky, position: fixed & BottomBar */}
      <EuiPageTemplate.Section>
        <EuiTitle size="s">
          <h2>5. Sticky, position: fixed & Page BottomBar</h2>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiPanel hasBorder>
          <EuiFlexGroup responsive={false} wrap gutterSize="s">
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                data-test-subj="togglePageBottomBarBtn"
                onClick={() => setShowPageBottomBar((v) => !v)}
              >
                {showPageBottomBar ? 'Hide' : 'Show'} EuiPageTemplate.BottomBar
              </EuiButton>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                data-test-subj="toggleFixedBottomBarBtn"
                onClick={() => setShowFixedBottomBar((v) => !v)}
              >
                {showFixedBottomBar ? 'Hide' : 'Show'} inline position: fixed bar (CSSWG #10544)
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="m" />
          <div
            data-test-subj="stickyScrollBox"
            style={{
              height: 180,
              overflowY: 'auto',
              border: `1px solid ${euiTheme.border.color}`,
            }}
          >
            <div
              data-test-subj="stickyHeader"
              style={{
                position: 'sticky',
                top: 0,
                padding: '8px 12px',
                background: euiTheme.colors.lightShade,
                borderBottom: `1px solid ${euiTheme.border.color}`,
                zIndex: euiTheme.levels.content,
              }}
            >
              <strong>Sticky header inside scrollable region</strong>
            </div>
            <div style={{ padding: 12 }}>
              {Array.from({ length: 12 }, (_, idx) => (
                <p key={idx} style={{ marginBlock: '6px' }}>
                  Scrollable row #{idx + 1} — scroll to verify sticky header and open EuiModal to
                  verify page scroll lock.
                </p>
              ))}
            </div>
          </div>
        </EuiPanel>
      </EuiPageTemplate.Section>

      {showPageBottomBar && (
        <EuiPageTemplate.BottomBar>
          <BreakpointReadout label="Inside PageTemplate.BottomBar" testSubjPrefix="pageBottomBar" />
        </EuiPageTemplate.BottomBar>
      )}

      {showFixedBottomBar && (
        <div
          data-test-subj="inlineFixedBottomBar"
          css={{
            position: 'fixed',
            bottom: 0,
            left: 0,
            right: 0,
            zIndex: euiTheme.levels.header,
            padding: euiTheme.size.s,
            background: euiTheme.colors.backgroundBaseSubdued,
            borderTop: euiTheme.border.thin,
            color: euiTheme.colors.textParagraph,
          }}
        >
          <EuiFlexGroup responsive={false} alignItems="center" justifyContent="spaceBetween">
            <EuiFlexItem grow={false}>
              <EuiBadge color="accent">position: fixed (unportaled inside container)</EuiBadge>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton size="s" onClick={() => setShowFixedBottomBar(false)}>
                Dismiss
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        </div>
      )}

      {/* Flyouts */}
      {isPushLFlyoutOpen && (
        <EuiFlyout
          id="responsiveExamplesPushLFlyout"
          type="push"
          pushMinBreakpoint="l"
          size="500px"
          resizable
          session="start"
          historyKey={flyoutHistoryKey}
          onClose={() => {
            setIsChildFlyoutOpen(false);
            setIsPushLFlyoutOpen(false);
          }}
          aria-label="Push flyout (min l)"
          data-test-subj="pushLFlyout"
        >
          <EuiFlyoutHeader hasBorder>
            <EuiTitle size="m">
              <h2>Push Flyout (pushMinBreakpoint=&quot;l&quot;)</h2>
            </EuiTitle>
          </EuiFlyoutHeader>
          <EuiFlyoutBody>
            <BreakpointReadout label="Inside Push Flyout" testSubjPrefix="pushLFlyout" />
            <EuiSpacer size="m" />
            <EuiText size="s" color="subdued">
              <p>
                Resize this flyout or narrow the window: Section 1&apos;s App Area breakpoint drops
                as push padding narrows <code>#app-main-container</code>, while this flyout stays in
                viewport mode.
              </p>
            </EuiText>
            <EuiSpacer size="m" />
            <EuiButton
              size="s"
              data-test-subj="openChildFlyoutBtn"
              onClick={() => setIsChildFlyoutOpen(true)}
            >
              Open nested child flyout
            </EuiButton>
          </EuiFlyoutBody>
        </EuiFlyout>
      )}

      {isChildFlyoutOpen && (
        <EuiFlyout
          id="responsiveExamplesChildFlyout"
          size="s"
          session="inherit"
          historyKey={flyoutHistoryKey}
          onClose={() => setIsChildFlyoutOpen(false)}
          aria-label="Nested child flyout"
          data-test-subj="childFlyout"
        >
          <EuiFlyoutHeader hasBorder>
            <EuiTitle size="m">
              <h2>Nested Child Flyout</h2>
            </EuiTitle>
          </EuiFlyoutHeader>
          <EuiFlyoutBody>
            <BreakpointReadout label="Inside Child Flyout" testSubjPrefix="childFlyout" />
          </EuiFlyoutBody>
        </EuiFlyout>
      )}

      {isPushXlFlyoutOpen && (
        <EuiFlyout
          type="push"
          pushMinBreakpoint="xl"
          size="544px"
          resizable
          onClose={() => setIsPushXlFlyoutOpen(false)}
          aria-label="Push flyout (min xl)"
          data-test-subj="pushXlFlyout"
        >
          <EuiFlyoutHeader hasBorder>
            <EuiTitle size="m">
              <h2>Push Flyout (pushMinBreakpoint=&quot;xl&quot;, 544px)</h2>
            </EuiTitle>
          </EuiFlyoutHeader>
          <EuiFlyoutBody>
            <BreakpointReadout label="Inside XL Push Flyout" testSubjPrefix="pushXlFlyout" />
            <EuiSpacer size="m" />
            <EuiText size="s" color="subdued">
              <p>
                Pushes when <code>#app-main-container</code> border-box is at least 1200px (e.g.
                1440px viewport), narrowing the app content-box without oscillating back to overlay.
                Switches cleanly to overlay when the container narrows below 1200px (e.g. 1280px
                viewport).
              </p>
            </EuiText>
          </EuiFlyoutBody>
        </EuiFlyout>
      )}

      {isStandalonePushOpen && (
        <EuiFlyout
          type="push"
          container={null}
          pushMinBreakpoint="l"
          size="420px"
          onClose={() => setIsStandalonePushOpen(false)}
          aria-label="Standalone push flyout"
          data-test-subj="standalonePushFlyout"
        >
          <EuiFlyoutHeader hasBorder>
            <EuiTitle size="m">
              <h2>Standalone Push Flyout (container=null)</h2>
            </EuiTitle>
          </EuiFlyoutHeader>
          <EuiFlyoutBody>
            <BreakpointReadout label="Inside Standalone Flyout" testSubjPrefix="standaloneFlyout" />
            <EuiSpacer size="m" />
            <EuiText size="s" color="subdued">
              <p>
                Opts out of Kibana&apos;s <code>#app-main-container</code> default via{' '}
                <code>container=&#123;null&#125;</code>: positions against the viewport and pads{' '}
                <code>document.body</code> instead of <code>#app-main-container</code>.
              </p>
            </EuiText>
            <EuiSpacer size="m" />
            <EuiButton
              size="s"
              data-test-subj="closeStandalonePushFlyoutBtn"
              onClick={() => setIsStandalonePushOpen(false)}
            >
              Close standalone flyout
            </EuiButton>
          </EuiFlyoutBody>
        </EuiFlyout>
      )}

      {isOverlayFlyoutOpen && (
        <EuiFlyout
          type="overlay"
          size="m"
          onClose={() => setIsOverlayFlyoutOpen(false)}
          aria-label="Overlay flyout"
          data-test-subj="overlayFlyout"
        >
          <EuiFlyoutHeader hasBorder>
            <EuiTitle size="m">
              <h2>Overlay Flyout</h2>
            </EuiTitle>
          </EuiFlyoutHeader>
          <EuiFlyoutBody>
            <BreakpointReadout label="Inside Overlay Flyout" testSubjPrefix="overlayFlyout" />
          </EuiFlyoutBody>
        </EuiFlyout>
      )}

      {/* Modal */}
      {isModalOpen && (
        <EuiModal
          aria-label="Portaled EuiModal"
          onClose={() => setIsModalOpen(false)}
          data-test-subj="responsiveModal"
        >
          <EuiModalHeader>
            <EuiModalHeaderTitle>Portaled EuiModal</EuiModalHeaderTitle>
          </EuiModalHeader>
          <EuiModalBody>
            <BreakpointReadout label="Inside EuiModal" testSubjPrefix="modal" />
            <EuiSpacer size="s" />
            <EuiText size="s">
              <p>
                Verify this modal stays in viewport mode and that background page scroll is locked
                while open.
              </p>
            </EuiText>
          </EuiModalBody>
          <EuiModalFooter>
            <EuiButton onClick={() => setIsModalOpen(false)}>Close</EuiButton>
          </EuiModalFooter>
        </EuiModal>
      )}

      {/* Portal style scoping demo */}
      {portalStyleDemo === 'good' && (
        <EuiPortal>
          <div css={floatingPortalWrapper}>
            <PortalInsideScopedContent onClose={() => setPortalStyleDemo('none')} />
          </div>
        </EuiPortal>
      )}

      {portalStyleDemo === 'antipattern' && (
        <EuiPortal>
          <div css={leakedPortalStyle} data-test-subj="antiPatternPortalBox">
            <BreakpointReadout
              label="Anti-pattern (CSS computed ABOVE EuiPortal)"
              testSubjPrefix="antiPatternPortal"
            />
            <EuiSpacer size="s" />
            <EuiText size="xs" color="subdued">
              <code>leakedPortalStyle</code> was created in the parent inside{' '}
              <code>#app-main-container</code>, so it emitted{' '}
              <code>@container euiBreakpointContainer</code> — which never matches in{' '}
              <code>document.body</code>. Border stays danger even below viewport <code>m</code>.
            </EuiText>
            <EuiSpacer size="s" />
            <EuiButton size="s" onClick={() => setPortalStyleDemo('none')}>
              Close
            </EuiButton>
          </div>
        </EuiPortal>
      )}
    </EuiPageTemplate>
  );
};
