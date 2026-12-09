/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EuiButtonIcon, EuiPortal, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';

export interface FullScreen {
  active: boolean;
  /** The canvas height that fills the full-screen layer under its toolbar. */
  canvasHeight: number;
  /** The enter / exit button for the canvas's control stack. */
  button: React.ReactNode;
  /** Renders the view in place, or in the full-screen layer with the toolbar on top. */
  render: (body: React.ReactNode, toolbar?: React.ReactNode) => React.ReactElement;
}

/**
 * Full screen for Explore, as the wiki's map had it: the view's own element moves into a fixed
 * layer the size of the viewport (below flyouts and the page's fixed headers), not re-created, so
 * zoom, selection and highlights survive going in and out. The state is held by the page (in the
 * URL) so filter, Group by and Colour by changes never drop out of it. Esc leaves (unless something
 * on top took the key), and focus goes back to the button. The browser's Fullscreen API is not used.
 */
export const useFullScreen = (
  active: boolean,
  onChange: ((fullScreen: boolean) => void) | undefined
): FullScreen => {
  const { euiTheme } = useEuiTheme();
  const [slotEl, setSlotEl] = useState<HTMLDivElement | null>(null);
  const [layerEl, setLayerEl] = useState<HTMLDivElement | null>(null);
  const [toolbarEl, setToolbarEl] = useState<HTMLDivElement | null>(null);
  const [layerHeight, setLayerHeight] = useState<number>();
  const [toolbarHeight, setToolbarHeight] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const wasActive = useRef(false);
  const host = useMemo(() => document.createElement('div'), []);

  useLayoutEffect(() => {
    const target = active ? layerEl : slotEl;
    if (target && host.parentNode !== target) {
      target.appendChild(host);
    }
  }, [active, layerEl, slotEl, host]);
  useEffect(() => () => host.remove(), [host]);

  useEffect(() => {
    if (!layerEl || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(([entry]) =>
      setLayerHeight(Math.round(entry.contentRect.height))
    );
    observer.observe(layerEl);
    return () => observer.disconnect();
  }, [layerEl]);
  useEffect(() => {
    if (!toolbarEl) {
      setToolbarHeight(0);
      return;
    }
    setToolbarHeight(Math.round(toolbarEl.getBoundingClientRect().height));
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(([entry]) =>
      setToolbarHeight(Math.round(entry.target.getBoundingClientRect().height))
    );
    observer.observe(toolbarEl);
    return () => observer.disconnect();
  }, [toolbarEl]);

  // Esc leaves full screen, unless something on top (a popover, a menu) took the key first.
  useEffect(() => {
    if (!active) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        onChange?.(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [active, onChange]);
  // Back in the page, focus is on the button that was used.
  useEffect(() => {
    if (wasActive.current && !active) {
      button.current?.focus();
    }
    wasActive.current = active;
  }, [active]);

  const label = active
    ? i18n.translate('xpack.nightshift.knowledge.explore.exitFullScreen', {
        defaultMessage: 'Exit full screen',
      })
    : i18n.translate('xpack.nightshift.knowledge.explore.fullScreen', {
        defaultMessage: 'Full screen',
      });
  const fullHeight = layerHeight ?? (typeof window === 'undefined' ? 800 : window.innerHeight);

  return {
    active,
    canvasHeight: Math.max(320, fullHeight - toolbarHeight - 16),
    button: (
      <EuiToolTip content={label} disableScreenReaderOutput>
        <EuiButtonIcon
          buttonRef={button}
          iconType={active ? 'fullScreenExit' : 'fullScreen'}
          aria-label={label}
          aria-pressed={active}
          onClick={() => onChange?.(!active)}
          data-test-subj="nightshiftExploreFullScreen"
        />
      </EuiToolTip>
    ),
    render: (body, toolbar) => (
      <>
        <div ref={setSlotEl} data-test-subj="nightshiftExploreSlot" />
        {active ? (
          <EuiPortal>
            <div
              ref={setLayerEl}
              role="dialog"
              aria-label={i18n.translate('xpack.nightshift.knowledge.explore.fullScreenLabel', {
                defaultMessage: 'Explore, full screen',
              })}
              data-test-subj="nightshiftExploreFullScreenLayer"
              className={css`
                position: fixed;
                inset-inline: 0;
                inset-block-end: 0;
                /* Below the page's fixed headers, and below flyouts so an entry opens above it. */
                inset-block-start: var(--euiFixedHeadersOffset, 0px);
                z-index: ${Number(euiTheme.levels.maskBelowHeader)};
                background: ${euiTheme.colors.backgroundBasePlain};
                padding: ${euiTheme.size.s};
              `}
            />
          </EuiPortal>
        ) : null}
        {createPortal(
          <>
            {active && toolbar ? (
              <div
                ref={setToolbarEl}
                data-test-subj="nightshiftExploreToolbar"
                className={css`
                  padding: ${euiTheme.size.s} ${euiTheme.size.m};
                  margin-block-end: ${euiTheme.size.s};
                  background: ${euiTheme.colors.backgroundBasePlain};
                  border-block-end: ${euiTheme.border.thin};
                `}
              >
                {toolbar}
              </div>
            ) : null}
            {body}
          </>,
          host
        )}
      </>
    ),
  };
};
