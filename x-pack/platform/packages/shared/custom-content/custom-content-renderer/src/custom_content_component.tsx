/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProgress, useEuiTheme } from '@elastic/eui';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { AggregateQuery, Filter, Query, TimeRange, ProjectRouting } from '@kbn/es-query';
import type { ESQLControlVariable } from '@kbn/esql-types';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import useLatest from 'react-use/lib/useLatest';
import type { RequestAdapter } from '@kbn/inspector-plugin/common';
import { useCustomContentHtml } from './use_custom_content_html';
import { CustomContentEmptyPrompt } from './custom_content_empty_prompt';
import { CustomContentGeneratingPrompt } from './custom_content_generating_prompt';
import type { CustomContentRendererServices } from './types';
import {
  CUSTOM_CONTENT_IFRAME_SANDBOX_TOP_NAV_ONLY,
  CUSTOM_CONTENT_IFRAME_SANDBOX_WITH_SAME_ORIGIN,
} from './constants';
import { readInteraction, type CustomContentInteraction } from './interactions';

export interface CustomContentComponentProps {
  services: CustomContentRendererServices;
  embeddableId: string;
  /** The panel's queries: the first is `rows` in the template, the others `queries[1]`, `queries[2]`, ... None for a static panel. */
  esqlQueries: readonly string[];
  timeRange: TimeRange | undefined;
  generationVersion: number;
  savedTemplate: string | undefined;
  isApproximate: boolean;
  projectRouting: ProjectRouting | undefined;
  /** The dashboard's search session; previews outside a dashboard have none. */
  searchSessionId?: string;
  query: Query | AggregateQuery | undefined;
  filters: Filter[] | undefined;
  esqlVariables: ESQLControlVariable[] | undefined;
  isFetchContextReady?: boolean;
  previewHtml: string | null;
  /** Whether the host can hand an empty panel over to the agent. Drives the empty prompt's copy. */
  isAiAvailable?: boolean;
  /** True while the agent is generating or updating this panel, to show a generating state. */
  isGenerating?: boolean;
  /** False in a read-only view such as a dashboard preview, where nothing may navigate away. */
  isInteractive?: boolean;
  /**
   * Called when a click on the content asks for an allowlisted action (see `interactions.ts`). When
   * given, this component listens to clicks in the frame, which is same-origin but has no scripts.
   */
  onInteraction?: (interaction: CustomContentInteraction) => void;
  /** Floor for the panel height. Only lower it in a host that gives the panel a definite height. */
  minHeight?: number;
  /** Records the panel's ES|QL request so the host can offer Inspect. */
  requestAdapter?: RequestAdapter;
  onLoadingChange: (isLoading: boolean) => void;
  setApproximationApplied?: (approximationApplied: boolean | undefined) => void;
  onGenerateWithChat?: () => void;
}

const DEFAULT_MIN_HEIGHT = 200;

const iframeContainerCss = (minHeight: number) =>
  css({
    position: 'relative',
    flex: '1 1 0%',
    minHeight,
  });

const iframeCss = css({
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  border: 'none',
  background: 'transparent',
});

// Same-origin only for a panel that listens to clicks: the chat card shows unreviewed model output,
// and a panel with nothing to click has no use for it.
const getSandbox = (isInteractive: boolean, listensToClicks: boolean): string => {
  if (!isInteractive) return '';
  return listensToClicks
    ? CUSTOM_CONTENT_IFRAME_SANDBOX_WITH_SAME_ORIGIN
    : CUSTOM_CONTENT_IFRAME_SANDBOX_TOP_NAV_ONLY;
};

const IFRAME_TITLE = i18n.translate('xpack.customContent.iframeTitle', {
  defaultMessage: 'Custom panel',
});

/**
 * A new frame for a changed `sandbox`, which applies only on the next navigation, and for a document
 * that arrives before the current one has loaded, which a browser can leave on screen instead.
 */
const useFrameKey = (sandbox: string, html: string) => {
  const frame = useRef({ sandbox, html, version: 0, isLoaded: false });
  const { current } = frame;
  if (current.sandbox !== sandbox || current.html !== html) {
    const isReplaced = current.sandbox !== sandbox || !current.isLoaded;
    const version = isReplaced ? current.version + 1 : current.version;
    frame.current = { sandbox, html, version, isLoaded: false };
  }
  const onFrameLoad = useCallback(() => {
    frame.current.isLoaded = true;
  }, []);
  return { frameKey: frame.current.version, onFrameLoad };
};

export const CustomContentComponent = ({
  services,
  embeddableId,
  esqlQueries,
  timeRange,
  generationVersion,
  savedTemplate,
  isApproximate,
  projectRouting,
  searchSessionId,
  query,
  filters,
  esqlVariables,
  isFetchContextReady,
  previewHtml,
  isAiAvailable = false,
  isGenerating = false,
  isInteractive = true,
  minHeight = DEFAULT_MIN_HEIGHT,
  requestAdapter,
  onInteraction,
  onLoadingChange,
  setApproximationApplied,
  onGenerateWithChat,
}: CustomContentComponentProps) => {
  const { euiTheme, colorMode } = useEuiTheme();
  const { html, columns, interactionNonce, listensToClicks, isLoading, error, noContent } =
    useCustomContentHtml({
      services,
      embeddableId,
      esqlQueries,
      timeRange,
      generationVersion,
      savedTemplate,
      colorMode,
      euiTheme,
      isApproximate,
      projectRouting,
      searchSessionId,
      query,
      filters,
      esqlVariables,
      isFetchContextReady,
      isInteractive,
      hostListens: isInteractive && onInteraction !== undefined,
      requestAdapter,
      setApproximationApplied,
    });

  useEffect(() => onLoadingChange(isLoading), [isLoading, onLoadingChange]);

  const sandbox = getSandbox(isInteractive, listensToClicks);
  const { frameKey, onFrameLoad } = useFrameKey(sandbox, html);
  // The listener outlives renders, so it reads what is current instead of closing over it.
  const latest = useLatest({ columns, interactionNonce, onInteraction });

  // A new srcDoc is a new document, so the listener is attached on every load and goes with it.
  const handleFrameLoad = useCallback(
    (event: React.SyntheticEvent<HTMLIFrameElement>) => {
      onFrameLoad();
      if (!listensToClicks) return;

      const frameDocument = event.currentTarget.contentDocument;
      if (!frameDocument) return;
      const onClick = (clickEvent: Event) => {
        if (!clickEvent.isTrusted) return;
        const interaction = readInteraction(clickEvent.target, {
          columns: latest.current.columns,
          nonce: latest.current.interactionNonce,
        });
        if (interaction) latest.current.onInteraction?.(interaction);
      };
      // Through the prototype, so nothing in the frame can replace the method (DOM clobbering).
      EventTarget.prototype.addEventListener.call(frameDocument, 'click', onClick);
    },
    [onFrameLoad, listensToClicks, latest]
  );

  const wrapperCss = useMemo(
    () =>
      css({
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        flex: '1 1 100%',
        minHeight,
        background: euiTheme.colors.emptyShade,
      }),
    [euiTheme.colors.emptyShade, minHeight]
  );

  const containerCss = useMemo(() => iframeContainerCss(minHeight), [minHeight]);

  return (
    <div css={wrapperCss} data-shared-item data-test-subj="customContentPanel">
      {error && (
        <KbnDangerCallout
          title={i18n.translate('xpack.customContent.error.title', {
            defaultMessage: 'Failed to render panel',
          })}
          style={{ margin: euiTheme.size.base }}
          announceOnMount
        >
          {error}
        </KbnDangerCallout>
      )}
      {!error && !isGenerating && noContent && !isLoading && previewHtml == null && (
        <CustomContentEmptyPrompt
          isAiAvailable={isAiAvailable}
          onGenerateWithChat={onGenerateWithChat}
        />
      )}
      {previewHtml != null ? (
        <div css={containerCss}>
          <iframe css={iframeCss} srcDoc={previewHtml} sandbox="" title={IFRAME_TITLE} />
        </div>
      ) : (
        !error &&
        !noContent &&
        html && (
          <div css={containerCss}>
            <iframe
              key={frameKey}
              css={iframeCss}
              srcDoc={html}
              sandbox={sandbox}
              onLoad={handleFrameLoad}
              title={IFRAME_TITLE}
            />
          </div>
        )
      )}
      {isGenerating && <CustomContentGeneratingPrompt />}
      {isLoading && <EuiProgress size="xs" color="accent" position="absolute" />}
    </div>
  );
};
