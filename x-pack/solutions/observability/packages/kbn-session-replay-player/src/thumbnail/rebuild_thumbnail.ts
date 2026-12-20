/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createEventUrlNeutralizer } from '../model/url_policy';
import { createVideoBlobUrl, revokeVideoBlobUrl } from '../model/video_events';
import { CANVAS_PLACEHOLDER_RULE } from '../rrweb/canvas_placeholder';
import { createCanvasMirror } from '../rrweb/canvas_mirror';
import type { ReplayThumbnailSnapshot } from '../types';

export interface RebuiltThumbnail {
  /** Removes the frame; safe to call more than once. */
  destroy: () => void;
}

let pending: Promise<typeof import('rrweb-snapshot')> | undefined;

/** Loads rrweb-snapshot the first time a thumbnail needs it; every caller shares one load. */
const loadRrwebSnapshot = (): Promise<typeof import('rrweb-snapshot')> => {
  if (!pending) {
    pending = import('rrweb-snapshot').catch((error: unknown) => {
      pending = undefined;
      throw error;
    });
  }
  return pending;
};

/**
 * Draws the first frame of a recording into a frame inside `root`, once. The frame is sandboxed
 * the way rrweb requires (no scripts), the snapshot goes through the URL policy before it is
 * built, and nothing runs afterwards: it is a still picture.
 */
export const rebuildThumbnail = async ({
  root,
  snapshot,
  allowedRemoteOrigins,
}: {
  root: HTMLElement;
  snapshot: ReplayThumbnailSnapshot;
  allowedRemoteOrigins?: readonly string[];
}): Promise<RebuiltThumbnail> => {
  if (snapshot.videoEvent) {
    const url = createVideoBlobUrl(snapshot.videoEvent.data.payload);
    if (!url) {
      throw new Error('A video thumbnail needs a valid base64 MP4 payload');
    }
    const video = root.ownerDocument.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.src = url;
    video.style.width = `${snapshot.viewport.width}px`;
    video.style.height = `${snapshot.viewport.height}px`;
    video.style.objectFit = 'contain';
    video.style.display = 'block';
    video.style.pointerEvents = 'none';
    video.setAttribute('aria-hidden', 'true');
    root.appendChild(video);
    return {
      destroy: () => {
        video.removeAttribute('src');
        video.remove();
        revokeVideoBlobUrl(url);
      },
    };
  }

  const { createCache, createMirror, rebuildIntoSandboxedIframe } = await loadRrwebSnapshot();
  const safe = createEventUrlNeutralizer({ allowedOrigins: allowedRemoteOrigins })(
    snapshot.fullSnapshot
  );
  if (safe.type !== 2) {
    throw new Error('A thumbnail needs a full snapshot');
  }

  const { iframe } = rebuildIntoSandboxedIframe(safe.data.node, {
    root,
    mirror: createMirror(),
    cache: createCache(),
    hackCss: true,
    iframeAttributes: { tabindex: '-1', 'aria-hidden': 'true' },
  });
  iframe.style.border = '0';
  iframe.style.width = `${snapshot.viewport.width}px`;
  iframe.style.height = `${snapshot.viewport.height}px`;
  iframe.style.pointerEvents = 'none';

  const placeholder = iframe.ownerDocument.createElement('style');
  placeholder.textContent = CANVAS_PLACEHOLDER_RULE;
  iframe.contentDocument?.head.appendChild(placeholder);

  // rrweb draws recorded canvases from images, which finish loading shortly after the build.
  const canvasMirror = createCanvasMirror(() => iframe.contentDocument);
  canvasMirror.schedule();

  return {
    destroy: () => {
      canvasMirror.cancel();
      iframe.remove();
    },
  };
};
