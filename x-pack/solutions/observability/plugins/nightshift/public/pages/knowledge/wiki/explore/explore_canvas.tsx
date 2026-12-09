/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { EuiButtonIcon, EuiPanel, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import type { KnowledgeNode } from '../knowledge_graph';
import { MIN_ZOOM, ZOOM_STEP, wheelZoomFactor, zoomToward } from '../map_zoom';
import {
  CAMERA_IDLE_MS,
  bubbleAt,
  buildHitGrid,
  cameraShouldFollow,
  easeView,
  viewsEqual,
  frameBox,
  frameBubble,
  hitTest,
  shouldRefit,
  zoomLevelOf,
  type ArrivalClock,
  type ExploreLayout,
  type PlacedBubble,
  type PlacedChip,
  type Point,
  type Transform,
} from './explore_model';
import {
  createGlowCache,
  drawFrame,
  withAlpha,
  type Caption,
  type Ctx,
  type FrameResult,
  type DrawScene,
  type SourceBadge,
} from './explore_draw';

export interface ExploreCanvasHandle {
  fit: () => void;
  frameBubble: (bubbleId: string) => void;
  /** One wave of light across the bubbles (the finish flourish). */
  flourish: () => void;
}

export interface ExploreCanvasProps {
  layout: ExploreLayout;
  byId: ReadonlyMap<string, KnowledgeNode>;
  edges: ReadonlyArray<{ source: string; target: string }>;
  height: number;
  colorOf: (node: KnowledgeNode) => string;
  bubbleColorOf: (bubble: PlacedBubble) => string;
  sourceBadge: (source: string) => SourceBadge;
  stateColor?: (node: KnowledgeNode) => string | undefined;
  ringOf?: (node: KnowledgeNode) => string | undefined;
  highlight?: ReadonlySet<string>;
  selectedId?: string;
  /** A rail row being pointed at: its node pulses. */
  pulseId?: string;
  clock?: ArrivalClock;
  /** What a bubble's caption says (name, count, source logos), drawn over the canvas. */
  renderCaption: (bubble: PlacedBubble) => React.ReactNode;
  /** A node was clicked: where on the canvas, for a card. */
  onNodeClick: (id: string, at: Point) => void;
  /** A click on empty space. */
  onBackgroundClick?: () => void;
  /** Floats at the top-left of the canvas: the title card. */
  topLeft?: React.ReactNode;
  /** Floats over the canvas, e.g. a node's card. */
  overlay?: React.ReactNode;
  /**
   * full: zoom in, zoom out and fit at the bottom-left (and `extraControls`, e.g. full screen).
   * fit: only a small, quiet fit button (the onboarding showcase); wheel and pinch still zoom.
   */
  controls?: 'full' | 'fit';
  extraControls?: React.ReactNode;
  /** The camera follows the content again a few seconds after someone pans or zooms. */
  autoCamera?: boolean;
  /** The bubbles drift and breathe slowly, so the scene feels alive between batches. */
  ambient?: boolean;
  /** Draws a deeper, vignetted background (the onboarding showcase). */
  showcase?: boolean;
}

/** Before the container is measured, or when it measures 0, the canvas is this wide. */
export const FALLBACK_WIDTH = 800;

const warned = new Set<string>();
/** Says once per page what went wrong, so an empty canvas is never silent. */
const warnOnce = (key: string, message: string, detail: unknown) => {
  if (!warned.has(key)) {
    warned.add(key);
    // eslint-disable-next-line no-console
    console.warn(message, detail);
  }
};

/** A caption flips between shown and hidden only after the change has held this long. */
export const CAPTION_HOLD_MS = 1000;

const settle = (from: number, to: number, rate: number) =>
  Math.abs(to - from) < 0.05 ? to : from + (to - from) * rate;

const raf = (callback: FrameRequestCallback): number =>
  typeof window.requestAnimationFrame === 'function'
    ? window.requestAnimationFrame(callback)
    : (setTimeout(() => callback(performance.now()), 16) as unknown as number);
const cancelRaf = (id: number) =>
  typeof window.cancelAnimationFrame === 'function'
    ? window.cancelAnimationFrame(id)
    : clearTimeout(id);

/**
 * The Explore canvas: team bubbles that open into named chips as you zoom, drawn on one <canvas>
 * in requestAnimationFrame. Nothing per node lives in React: the view's transform, the tweening
 * positions, the hover and the sparkles are refs, so a feed of thousands of nodes costs one render
 * per batch and one draw per frame. Pan by dragging, zoom with the wheel or the buttons.
 */
export const ExploreCanvas = forwardRef<ExploreCanvasHandle, ExploreCanvasProps>(
  function ExploreCanvas(props, ref) {
    const { layout, height, renderCaption, topLeft, overlay } = props;
    const { euiTheme, colorMode } = useEuiTheme();
    const containerRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const captionRefs = useRef(new Map<string, HTMLDivElement>());
    const [width, setWidth] = useState(FALLBACK_WIDTH);
    const view = useRef<Transform>({ x: width / 2, y: height / 2, k: 0.5 });
    const viewTarget = useRef<Transform | undefined>();
    const current = useRef(new Map<string, Point>());
    const hover = useRef<{ id?: string; bubbleId?: string }>({});
    const drag = useRef<{ x: number; y: number; moved: boolean } | undefined>();
    const interacted = useRef(false);
    const lastInteraction = useRef<number | undefined>();
    const flourishStart = useRef<number | undefined>();
    const idleTimer = useRef<ReturnType<typeof setTimeout>>();
    const frame = useRef<number | undefined>();
    const lastChips = useRef<PlacedChip[]>([]);
    const stickyChips = useRef<ReadonlySet<string>>(new Set());
    const captionState = useRef(new Map<string, { shown: boolean; pending?: number }>());
    const latest = useRef(props);
    latest.current = props;
    const glow = useMemo(() => createGlowCache(), []);
    const grid = useMemo(() => buildHitGrid(layout.positions), [layout]);
    const captionLabels = useMemo(
      () => new Map(layout.bubbles.map((bubble) => [bubble.id, bubble.label])),
      [layout]
    );
    const theme = useMemo(
      () => ({
        text: euiTheme.colors.textParagraph,
        chipBg: euiTheme.colors.backgroundBasePlain,
        pillBg: colorMode === 'DARK' ? euiTheme.colors.backgroundBaseSubdued : '#1d1e24',
        pillText: '#ffffff',
        edge: euiTheme.colors.textSubdued,
        primary: euiTheme.colors.primary,
        dark: colorMode === 'DARK',
      }),
      [euiTheme, colorMode]
    );
    const themeRef = useRef(theme);
    themeRef.current = theme;

    const draw = useCallback(
      (now: number) => {
        frame.current = undefined;
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d') as Ctx | null | undefined;
        const p = latest.current;
        // Ease the view and the positions toward where they are going.
        let moving = false;
        const target = viewTarget.current;
        if (target) {
          const next = easeView(view.current, target, p.autoCamera ? 0.08 : 0.18);
          view.current = next;
          if (viewsEqual(next, target)) {
            viewTarget.current = undefined;
          } else {
            moving = true;
          }
        }
        for (const [id, place] of p.layout.positions) {
          const at = current.current.get(id);
          if (!at) {
            current.current.set(id, { x: place.x, y: place.y });
          } else if (at.x !== place.x || at.y !== place.y) {
            const x = settle(at.x, place.x, 0.16);
            const y = settle(at.y, place.y, 0.16);
            current.current.set(id, { x, y });
            moving = true;
          }
        }
        if (!canvas || !ctx) {
          return;
        }
        const dpr = window.devicePixelRatio || 1;
        // The size the canvas is laid out at; before layout (0), the last measured width.
        const cssWidth = Math.round(canvas.getBoundingClientRect().width) || width;
        if (
          canvas.width !== Math.round(cssWidth * dpr) ||
          canvas.height !== Math.round(p.height * dpr)
        ) {
          canvas.width = Math.round(cssWidth * dpr);
          canvas.height = Math.round(p.height * dpr);
        }
        const scene: DrawScene = {
          width: cssWidth,
          height: p.height,
          dpr,
          t: view.current,
          layout: p.layout,
          current: current.current,
          byId: p.byId,
          edges: p.edges,
          colorOf: p.colorOf,
          bubbleColorOf: p.bubbleColorOf,
          highlight: p.highlight,
          stickyChips: stickyChips.current,
          hoverId: hover.current.id,
          hoverBubbleId: hover.current.bubbleId,
          pulseId: p.pulseId,
          selectedId: p.selectedId,
          clock: p.clock,
          sourceBadge: p.sourceBadge,
          stateColor: p.stateColor,
          ringOf: p.ringOf,
          ambientTime: p.ambient ? now : undefined,
          flourishStart: flourishStart.current,
          theme: themeRef.current,
          glow,
        };
        let result: FrameResult;
        try {
          result = drawFrame(ctx, scene, now, captionLabels);
        } catch (error) {
          warnOnce('draw', 'Explore canvas: a frame failed to draw', error);
          return;
        }
        lastChips.current = result.chips;
        stickyChips.current = new Set(result.chips.map((chip) => chip.id));
        const captionsSettling = placeCaptions(result.captions, now);
        if (p.layout.positions.size > 0 && result.drawn === 0) {
          warnOnce('empty', 'Explore canvas: nodes but nothing drawn', {
            nodes: p.layout.positions.size,
            width: cssWidth,
            height: p.height,
            view: view.current,
            highlighted: p.highlight?.size,
          });
        }
        if (moving || result.animating || captionsSettling) {
          frame.current = raf(draw);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      },
      [captionLabels, glow, width]
    );

    /** Returns true while a caption is waiting out its hold, so frames keep coming. */
    const placeCaptions = (captions: Map<string, Caption>, now: number): boolean => {
      let settling = false;
      for (const [id, element] of captionRefs.current) {
        const caption = captions.get(id);
        const wanted = Boolean(caption?.visible);
        const state = captionState.current.get(id) ?? { shown: wanted };
        if (wanted === state.shown) {
          state.pending = undefined;
        } else if (state.pending === undefined) {
          state.pending = now;
          settling = true;
        } else if (now - state.pending >= CAPTION_HOLD_MS) {
          state.shown = wanted;
          state.pending = undefined;
        } else {
          settling = true;
        }
        captionState.current.set(id, state);
        if (!caption || !state.shown) {
          element.style.visibility = 'hidden';
          continue;
        }
        element.style.visibility = 'visible';
        element.dataset.place = caption.place;
        const shift =
          caption.place === 'inside' ? '-50%' : caption.place === 'below' ? '0' : '-100%';
        element.style.transform = `translate(${caption.x}px, ${caption.y}px) translate(-50%, ${shift})`;
      }
      return settling;
    };

    const requestDraw = useCallback(() => {
      if (frame.current === undefined) {
        frame.current = raf(draw);
      }
    }, [draw]);
    useEffect(
      () => () => {
        if (frame.current !== undefined) {
          cancelRaf(frame.current);
          // Mounted again (StrictMode, a remount): the next request must schedule a frame.
          frame.current = undefined;
        }
      },
      []
    );

    // The canvas is as wide as its container: measured once laid out, again on the next frame
    // (a container that was still 0 wide, e.g. opening), and on every resize.
    useLayoutEffect(() => {
      const element = containerRef.current;
      if (!element) {
        return;
      }
      const measure = () => {
        const measured = Math.round(element.getBoundingClientRect().width);
        if (measured > 0) {
          setWidth(measured);
        }
      };
      measure();
      const again = raf(measure);
      const observer =
        typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => measure());
      observer?.observe(element);
      return () => {
        cancelRaf(again);
        observer?.disconnect();
      };
    }, []);

    const fitView = useCallback(
      () => frameBox(layout.bounds, width, height, { maxK: 1.2, minK: MIN_ZOOM / 3 }),
      [layout, width, height]
    );
    // Until someone pans or zooms, the view keeps fitting everything as it arrives; with the auto
    // camera it starts following again a few seconds after they stop.
    const lastSize = useRef({ width, height });
    useEffect(() => {
      const resized = lastSize.current.width !== width || lastSize.current.height !== height;
      const before = lastSize.current;
      lastSize.current = { width, height };
      if (resized && current.current.size > 0) {
        // The canvas changed size (full screen, a window resize): the view is for the old size.
        if (!interacted.current) {
          viewTarget.current = fitView();
        } else {
          // Panned or zoomed by hand: keep what is at the centre at the new centre.
          const dx = (width - before.width) / 2;
          const dy = (height - before.height) / 2;
          view.current = { ...view.current, x: view.current.x + dx, y: view.current.y + dy };
          if (viewTarget.current) {
            viewTarget.current = {
              ...viewTarget.current,
              x: viewTarget.current.x + dx,
              y: viewTarget.current.y + dy,
            };
          }
        }
        requestDraw();
        return;
      }
      if (
        !interacted.current ||
        (props.autoCamera && cameraShouldFollow(lastInteraction.current, performance.now()))
      ) {
        const fitted = fitView();
        if (current.current.size === 0) {
          view.current = fitted;
        } else if (
          !(props.autoCamera && (hover.current.id || hover.current.bubbleId)) &&
          shouldRefit(viewTarget.current ?? view.current, fitted, layout.bounds, width, height)
        ) {
          // Only when something would fall off screen or the content became much smaller: a
          // live feed's small growth leaves the camera still.
          viewTarget.current = fitted;
        }
      }
      requestDraw();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fitView, requestDraw]);
    const fitRef = useRef(fitView);
    fitRef.current = fitView;
    const requestDrawRef = useRef(requestDraw);
    requestDrawRef.current = requestDraw;
    /** Someone moved the view: leave it be, and with the auto camera, follow again when idle. */
    const markInteraction = () => {
      interacted.current = true;
      lastInteraction.current = performance.now();
      if (latest.current.autoCamera) {
        clearTimeout(idleTimer.current);
        idleTimer.current = setTimeout(() => {
          interacted.current = false;
          viewTarget.current = fitRef.current();
          requestDrawRef.current();
        }, CAMERA_IDLE_MS);
      }
    };
    useEffect(() => () => clearTimeout(idleTimer.current), []);
    // Anything else that changes the picture draws a frame.
    useEffect(() => {
      requestDraw();
    }, [
      requestDraw,
      props.highlight,
      props.pulseId,
      props.selectedId,
      props.clock,
      props.byId,
      props.colorOf,
      theme,
    ]);
    // New arrivals keep the frames coming while they sparkle.
    useEffect(() => {
      if (props.clock?.isActive(performance.now())) {
        requestDraw();
      }
    });

    useImperativeHandle(
      ref,
      () => ({
        fit: () => {
          interacted.current = false;
          viewTarget.current = fitView();
          requestDraw();
        },
        flourish: () => {
          flourishStart.current = performance.now();
          requestDraw();
        },
        frameBubble: (bubbleId: string) => {
          const bubble = layout.bubbles.find((candidate) => candidate.id === bubbleId);
          if (!bubble) {
            return;
          }
          markInteraction();
          viewTarget.current = frameBubble(bubble, width, height);
          requestDraw();
        },
      }),
      [fitView, layout, width, height, requestDraw]
    );

    const zoomAt = useCallback(
      (factor: number, px: number, py: number) => {
        markInteraction();
        const base = viewTarget.current ?? view.current;
        viewTarget.current = zoomToward(base, factor, px, py);
        requestDraw();
      },
      [requestDraw]
    );

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) {
        return;
      }
      const onWheel = (event: WheelEvent) => {
        event.preventDefault();
        const rect = canvas.getBoundingClientRect();
        markInteraction();
        viewTarget.current = undefined;
        view.current = zoomToward(
          view.current,
          wheelZoomFactor(event, rect.height),
          event.clientX - rect.left,
          event.clientY - rect.top
        );
        requestDraw();
      };
      canvas.addEventListener('wheel', onWheel, { passive: false });
      return () => canvas.removeEventListener('wheel', onWheel);
    }, [requestDraw]);

    /** The node (a chip first, then a dot) and the bubble under a point on the canvas. */
    const pick = (sx: number, sy: number) => {
      const chip = lastChips.current.find(
        (candidate) =>
          sx >= candidate.left &&
          sx <= candidate.left + candidate.width &&
          sy >= candidate.top &&
          sy <= candidate.top + candidate.height
      );
      const t = view.current;
      const wx = (sx - t.x) / t.k;
      const wy = (sy - t.y) / t.k;
      const id = chip?.id ?? hitTest(grid, layout.positions, wx, wy, 6 / t.k);
      return { id, bubble: bubbleAt(layout.bubbles, wx, wy), level: zoomLevelOf(t.k) };
    };
    const localPoint = (event: React.PointerEvent) => {
      const rect = event.currentTarget.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };

    const refit = () => {
      interacted.current = false;
      lastInteraction.current = undefined;
      viewTarget.current = fitView();
      requestDraw();
    };
    const zoomLabel = {
      in: i18n.translate('xpack.nightshift.knowledge.explore.zoomIn', {
        defaultMessage: 'Zoom in',
      }),
      out: i18n.translate('xpack.nightshift.knowledge.explore.zoomOut', {
        defaultMessage: 'Zoom out',
      }),
      fit: i18n.translate('xpack.nightshift.knowledge.explore.fit', {
        defaultMessage: 'Fit to screen',
      }),
    };

    return (
      <div
        ref={containerRef}
        data-test-subj="nightshiftExploreCanvas"
        className={css`
          position: relative;
          height: ${height}px;
          overflow: hidden;
          border-radius: ${euiTheme.border.radius.medium};
          background: ${
            props.showcase
              ? `radial-gradient(ellipse at 50% 45%, ${euiTheme.colors.backgroundBasePlain} 0%, ${euiTheme.colors.backgroundBaseSubdued} 62%, ${withAlpha(euiTheme.colors.primary, 0.08)} 100%)`
              : `radial-gradient(circle at 50% 45%, ${euiTheme.colors.backgroundBasePlain} 0%, ${euiTheme.colors.backgroundBaseSubdued} 100%)`
          };
          user-select: none;
        `}
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={i18n.translate('xpack.nightshift.knowledge.explore.ariaLabel', {
            defaultMessage: 'Map of {count} teams and groups',
            values: { count: layout.bubbles.length },
          })}
          tabIndex={0}
          style={{ width, height, display: 'block', cursor: 'grab' }}
          onKeyDown={(event) => {
            if (event.key === '+' || event.key === '=') {
              zoomAt(ZOOM_STEP, width / 2, height / 2);
            } else if (event.key === '-') {
              zoomAt(1 / ZOOM_STEP, width / 2, height / 2);
            } else if (event.key === '0') {
              interacted.current = false;
              viewTarget.current = fitView();
              requestDraw();
            }
          }}
          onPointerDown={(event) => {
            drag.current = { x: event.clientX, y: event.clientY, moved: false };
            (event.target as Element).setPointerCapture?.(event.pointerId);
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (start) {
              const dx = event.clientX - start.x;
              const dy = event.clientY - start.y;
              if (!start.moved && Math.hypot(dx, dy) < 3) {
                return;
              }
              markInteraction();
              viewTarget.current = undefined;
              drag.current = { x: event.clientX, y: event.clientY, moved: true };
              view.current = { ...view.current, x: view.current.x + dx, y: view.current.y + dy };
              requestDraw();
              return;
            }
            const point = localPoint(event);
            const { id, bubble } = pick(point.x, point.y);
            if (id !== hover.current.id || bubble?.id !== hover.current.bubbleId) {
              hover.current = { id, bubbleId: bubble?.id };
              event.currentTarget.style.cursor = id || bubble ? 'pointer' : 'grab';
              requestDraw();
            }
          }}
          onPointerLeave={() => {
            if (hover.current.id || hover.current.bubbleId) {
              hover.current = {};
              requestDraw();
            }
          }}
          onPointerUp={(event) => {
            const start = drag.current;
            drag.current = undefined;
            if (start?.moved) {
              return;
            }
            const point = localPoint(event);
            const { id, bubble, level } = pick(point.x, point.y);
            const onChip = lastChips.current.some((chip) => chip.id === id);
            // Far out a click on a bubble zooms into it; once names show, it picks the node.
            if (level === 'overview' && bubble && !onChip) {
              markInteraction();
              viewTarget.current = frameBubble(bubble, width, height);
              requestDraw();
              return;
            }
            if (id) {
              latest.current.onNodeClick(id, point);
            } else {
              latest.current.onBackgroundClick?.();
            }
          }}
        />
        <div
          aria-hidden
          className={css`
            position: absolute;
            inset: 0;
            pointer-events: none;
          `}
        >
          {layout.bubbles.map((bubble) => (
            <div
              key={bubble.id}
              ref={(element) => {
                if (element) {
                  captionRefs.current.set(bubble.id, element);
                } else {
                  captionRefs.current.delete(bubble.id);
                }
              }}
              data-test-subj={`nightshiftExploreCaption-${bubble.id}`}
              className={css`
                position: absolute;
                left: 0;
                top: 0;
                visibility: hidden;
                max-inline-size: 220px;
                will-change: transform;
              `}
            >
              {renderCaption(bubble)}
            </div>
          ))}
        </div>
        {topLeft ? (
          <div
            className={css`
              position: absolute;
              left: ${euiTheme.size.s};
              top: ${euiTheme.size.s};
              z-index: 2;
              display: flex;
              flex-direction: column;
              gap: ${euiTheme.size.s};
              align-items: flex-start;
            `}
          >
            {topLeft}
          </div>
        ) : null}
        {props.controls === 'fit' ? (
          <div
            className={css`
              position: absolute;
              right: ${euiTheme.size.m};
              bottom: ${euiTheme.size.m};
              z-index: 2;
              display: flex;
              gap: ${euiTheme.size.xs};
              align-items: center;
            `}
          >
            <EuiToolTip content={zoomLabel.fit} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="bullseye"
                size="xs"
                color="text"
                aria-label={zoomLabel.fit}
                onClick={refit}
                data-test-subj="nightshiftExploreFit"
                className={css`
                  opacity: 0.7;
                `}
              />
            </EuiToolTip>
            {props.extraControls}
          </div>
        ) : (
          <EuiPanel
            paddingSize="xs"
            hasShadow
            className={css`
              position: absolute;
              left: ${euiTheme.size.m};
              bottom: ${euiTheme.size.m};
              display: flex;
              flex-direction: column;
              gap: 2px;
              z-index: 2;
            `}
          >
            <EuiToolTip content={zoomLabel.in} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="plus"
                aria-label={zoomLabel.in}
                onClick={() => zoomAt(ZOOM_STEP, width / 2, height / 2)}
                data-test-subj="nightshiftExploreZoomIn"
              />
            </EuiToolTip>
            <EuiToolTip content={zoomLabel.out} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="minus"
                aria-label={zoomLabel.out}
                onClick={() => zoomAt(1 / ZOOM_STEP, width / 2, height / 2)}
                data-test-subj="nightshiftExploreZoomOut"
              />
            </EuiToolTip>
            <EuiToolTip content={zoomLabel.fit} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="bullseye"
                aria-label={zoomLabel.fit}
                onClick={refit}
                data-test-subj="nightshiftExploreFit"
              />
            </EuiToolTip>
            {props.extraControls}
          </EuiPanel>
        )}
        {overlay}
      </div>
    );
  }
);
