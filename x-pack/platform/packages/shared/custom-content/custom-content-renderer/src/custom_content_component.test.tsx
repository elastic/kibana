/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useCustomContentHtml } from './use_custom_content_html';
import { RequestAdapter } from '@kbn/inspector-plugin/common';
import { CustomContentComponent } from './custom_content_component';
import type { CustomContentRendererServices } from './types';
import { scopeInteractionAttributes } from './interactions';

const NONCE = '0123456789abcdef';

jest.mock('./use_custom_content_html', () => ({ useCustomContentHtml: jest.fn() }));

const mockUseCustomContentHtml = useCustomContentHtml as jest.MockedFunction<
  typeof useCustomContentHtml
>;

const defaultProps = {
  services: {} as CustomContentRendererServices,
  embeddableId: 'panel-1',
  esqlQueries: [],
  timeRange: undefined,
  generationVersion: 0,
  savedTemplate: '<p>hi</p>',
  isApproximate: false,
  projectRouting: undefined,
  query: undefined,
  filters: undefined,
  esqlVariables: undefined,
  previewHtml: null,
  onLoadingChange: jest.fn(),
};

beforeEach(() => {
  jest.clearAllMocks();
  mockUseCustomContentHtml.mockReturnValue({
    html: '<p>hi</p>',
    columns: new Map(),
    interactionNonce: NONCE,
    listensToClicks: false,
    isLoading: false,
    error: undefined,
    noContent: false,
  });
});

describe('CustomContentComponent', () => {
  // Screenshotting waits for `[data-shared-item]` to reach the dashboard's panel count before
  // capturing; without it a report waits the full render timeout on every export.
  it('marks its root as a shared item so reporting can count it', () => {
    const { container } = render(<CustomContentComponent {...defaultProps} />);
    expect(container.querySelector('[data-shared-item]')).not.toBeNull();
  });

  it('keeps a 200px floor on the panel and its iframe container by default', () => {
    const { container } = render(<CustomContentComponent {...defaultProps} />);
    const root = container.querySelector('[data-shared-item]');
    expect(root).toHaveStyle({ minHeight: '200px' });
    expect(container.querySelector('iframe')?.parentElement).toHaveStyle({ minHeight: '200px' });
  });

  it('lets the host lower the floor on the panel and its iframe container', () => {
    const { container } = render(<CustomContentComponent {...defaultProps} minHeight={0} />);
    const root = container.querySelector('[data-shared-item]');
    expect(root).toHaveStyle({ minHeight: '0' });
    expect(container.querySelector('iframe')?.parentElement).toHaveStyle({ minHeight: '0' });
  });

  it('reports loading state to the panel', () => {
    const onLoadingChange = jest.fn();
    mockUseCustomContentHtml.mockReturnValue({
      html: '',
      columns: new Map(),
      interactionNonce: NONCE,
      listensToClicks: false,
      isLoading: true,
      error: undefined,
      noContent: false,
    });

    render(<CustomContentComponent {...defaultProps} onLoadingChange={onLoadingChange} />);

    expect(onLoadingChange).toHaveBeenCalledWith(true);
  });

  it('reports loading while it waits for the fetch context, so a dashboard export waits for it', () => {
    const onLoadingChange = jest.fn();
    mockUseCustomContentHtml.mockReturnValue({
      html: '',
      isLoading: true,
      error: undefined,
      noContent: false,
      columns: new Map(),
      interactionNonce: NONCE,
      listensToClicks: false,
    });

    render(
      <CustomContentComponent
        {...defaultProps}
        isFetchContextReady={false}
        onLoadingChange={onLoadingChange}
      />
    );

    expect(mockUseCustomContentHtml).toHaveBeenCalledWith(
      expect.objectContaining({ isFetchContextReady: false })
    );
    expect(onLoadingChange).toHaveBeenLastCalledWith(true);
  });

  it.each([
    ['listens to clicks', true, { onInteraction: jest.fn() }],
    ['does not listen to clicks', false, {}],
    ['listens but is not interactive', false, { onInteraction: jest.fn(), isInteractive: false }],
  ])('tells the sanitizer whether the host %s', (_, listensToClicks, props) => {
    render(<CustomContentComponent {...defaultProps} {...props} />);

    expect(mockUseCustomContentHtml).toHaveBeenLastCalledWith(
      expect.objectContaining({ hostListens: listensToClicks })
    );
  });

  // The chat card renders model output and has no use for the origin of Kibana: a host that does not
  // listen to clicks must not get it.
  it('sandboxes a host that does not listen to clicks to user-initiated top navigation only', () => {
    const { container } = render(<CustomContentComponent {...defaultProps} />);

    expect(container.querySelector('iframe')!.getAttribute('sandbox')).toBe(
      'allow-top-navigation-by-user-activation'
    );
  });

  describe('interactions', () => {
    const hostColumns = [
      { query: 'FROM logs | STATS count = COUNT(*) BY host.name', type: 'keyword' },
    ];
    const columns = new Map([['host.name', hostColumns]]);
    const FILTER_HOST = {
      'data-cc-action': 'filter',
      'data-cc-field': 'host.name',
      'data-cc-value': 'a',
    };

    // The real hook answers from what the host says and from the template, so the mock does too.
    const mountWithColumns = (onInteraction?: jest.Mock, props = {}, hasElementsToClick = true) => {
      mockUseCustomContentHtml.mockImplementation(({ hostListens }) => ({
        html: '<button>x</button>',
        columns,
        interactionNonce: NONCE,
        listensToClicks: Boolean(hostListens) && hasElementsToClick,
        isLoading: false,
        error: undefined,
        noContent: false,
      }));
      const view = render(
        <CustomContentComponent {...defaultProps} onInteraction={onInteraction} {...props} />
      );
      const iframe = view.container.querySelector('iframe')!;
      return { iframe, ...view };
    };

    // jsdom has no user input and its `isTrusted` cannot be forged, so the click listener is
    // captured as the component registers it and called with the event a browser would build.
    const clickInFrame = (
      iframe: HTMLIFrameElement,
      attributes: Record<string, string>,
      { isTrusted = true, isScoped = true } = {}
    ) => {
      const frameDocument = iframe.contentDocument!;
      // Built with the DOM API: the attributes are test input, not markup to parse.
      const button = frameDocument.createElement('button');
      button.id = 'b';
      Object.entries(attributes).forEach(([name, value]) =>
        button.setAttribute(isScoped ? scopeInteractionAttributes(name, NONCE) : name, value)
      );
      frameDocument.body.replaceChildren(button);
      const addEventListener = jest.spyOn(EventTarget.prototype, 'addEventListener');
      fireEvent.load(iframe);
      const clickCall = addEventListener.mock.calls.findIndex(
        ([type], index) =>
          type === 'click' && addEventListener.mock.contexts[index] === frameDocument
      );
      const [, listener] = addEventListener.mock.calls[clickCall];
      addEventListener.mockRestore();
      (listener as (event: Pick<MouseEvent, 'isTrusted' | 'target'>) => void)({
        isTrusted,
        target: frameDocument.getElementById('b'),
      });
    };

    // Whether the component put a click listener on the document of the frame.
    const hasClickListener = (iframe: HTMLIFrameElement) => {
      const addEventListener = jest.spyOn(EventTarget.prototype, 'addEventListener');
      iframe.contentDocument!.body.replaceChildren(iframe.contentDocument!.createElement('button'));
      fireEvent.load(iframe);
      const listening = addEventListener.mock.calls.some(
        ([type], index) =>
          type === 'click' && addEventListener.mock.contexts[index] === iframe.contentDocument
      );
      addEventListener.mockRestore();
      return listening;
    };

    it('keeps a panel with nothing to click on top navigation only, and does not listen', () => {
      const { iframe } = mountWithColumns(jest.fn(), {}, false);

      expect(iframe.getAttribute('sandbox')).toBe('allow-top-navigation-by-user-activation');
      expect(hasClickListener(iframe)).toBe(false);
    });

    it('adds same-origin to the sandbox for a host that listens, and never scripts', () => {
      const tokens = mountWithColumns(jest.fn()).iframe.getAttribute('sandbox')!.split(' ');
      expect(tokens.sort()).toEqual([
        'allow-same-origin',
        'allow-top-navigation-by-user-activation',
      ]);
    });

    it('attaches no listener when the host does not listen', () => {
      expect(hasClickListener(mountWithColumns(undefined).iframe)).toBe(false);
    });

    it('listens when the host does', () => {
      expect(hasClickListener(mountWithColumns(jest.fn()).iframe)).toBe(true);
    });

    it('reports a click on an element that declares a valid filter', () => {
      const onInteraction = jest.fn();
      const { iframe } = mountWithColumns(onInteraction);
      clickInFrame(iframe, FILTER_HOST);
      expect(onInteraction).toHaveBeenCalledWith({
        action: 'filter',
        field: 'host.name',
        value: 'a',
        negate: false,
        columns: hostColumns,
      });
    });

    it('ignores a click that names a column the query did not return', () => {
      const onInteraction = jest.fn();
      const { iframe } = mountWithColumns(onInteraction);
      clickInFrame(iframe, { ...FILTER_HOST, 'data-cc-field': 'user.id' });
      expect(onInteraction).not.toHaveBeenCalled();
    });

    it('ignores attributes without the token of the panel, as data that reached the page would write them', () => {
      const onInteraction = jest.fn();
      const { iframe } = mountWithColumns(onInteraction);
      clickInFrame(iframe, FILTER_HOST, { isScoped: false });
      expect(onInteraction).not.toHaveBeenCalled();
    });

    it('ignores a click that is not from the user', () => {
      const onInteraction = jest.fn();
      const { iframe } = mountWithColumns(onInteraction);
      clickInFrame(iframe, FILTER_HOST, { isTrusted: false });
      expect(onInteraction).not.toHaveBeenCalled();
    });

    // A browser applies a changed `sandbox` only when the frame navigates, so the frame has to be a
    // new one: the old one would keep the flags, and the listener, of the mode it was loaded in.
    it('loads a new frame, without the listener, when the view becomes non-interactive', () => {
      const { iframe, container, rerender } = mountWithColumns(jest.fn());
      expect(hasClickListener(iframe)).toBe(true);

      rerender(
        <CustomContentComponent {...defaultProps} onInteraction={jest.fn()} isInteractive={false} />
      );

      const next = container.querySelector('iframe')!;
      expect(iframe.isConnected).toBe(false);
      expect(next.getAttribute('sandbox')).toBe('');
      expect(hasClickListener(next)).toBe(false);
    });

    it('loads a new frame, with the listener, when the view becomes interactive', () => {
      const { iframe, container, rerender } = mountWithColumns(jest.fn(), { isInteractive: false });
      expect(hasClickListener(iframe)).toBe(false);

      rerender(<CustomContentComponent {...defaultProps} onInteraction={jest.fn()} />);

      const next = container.querySelector('iframe')!;
      expect(iframe.isConnected).toBe(false);
      expect(next.getAttribute('sandbox')).toContain('allow-same-origin');
      expect(hasClickListener(next)).toBe(true);
    });

    it('never offers interactions in a non-interactive view, even when the host asks', () => {
      const { iframe } = mountWithColumns(jest.fn(), { isInteractive: false });
      expect(iframe.getAttribute('sandbox')).toBe('');
      expect(hasClickListener(iframe)).toBe(false);
    });
  });

  // A browser can keep showing a frame's first document when its `srcdoc` changes before it loads,
  // as when the first query's render is followed within milliseconds by the final one.
  describe('a new document', () => {
    const renderHtml = (html: string, view?: ReturnType<typeof render>) => {
      mockUseCustomContentHtml.mockReturnValue({
        html,
        columns: new Map(),
        interactionNonce: NONCE,
        listensToClicks: false,
        isLoading: false,
        error: undefined,
        noContent: false,
      });
      if (!view) return render(<CustomContentComponent {...defaultProps} />);
      view.rerender(<CustomContentComponent {...defaultProps} />);
      return view;
    };

    it('gets a new frame when the current document has not loaded yet', () => {
      const view = renderHtml('<p>first</p>');
      const first = view.container.querySelector('iframe')!;

      renderHtml('<p>final</p>', view);

      const next = view.container.querySelector('iframe')!;
      expect(first.isConnected).toBe(false);
      expect(next.getAttribute('srcdoc')).toBe('<p>final</p>');
    });

    it('replaces the document in the same frame once the current one has loaded', () => {
      const view = renderHtml('<p>first</p>');
      const first = view.container.querySelector('iframe')!;
      fireEvent.load(first);

      renderHtml('<p>final</p>', view);

      expect(view.container.querySelector('iframe')).toBe(first);
      expect(first.getAttribute('srcdoc')).toBe('<p>final</p>');
    });
  });

  it('blocks all navigation from the iframe in a non-interactive view', () => {
    const { container } = render(
      <CustomContentComponent {...defaultProps} isInteractive={false} />
    );

    expect(container.querySelector('iframe')!.getAttribute('sandbox')).toBe('');
  });

  it('passes the interactive flag to the HTML hook', () => {
    render(<CustomContentComponent {...defaultProps} isInteractive={false} />);

    expect(mockUseCustomContentHtml).toHaveBeenCalledWith(
      expect.objectContaining({ isInteractive: false })
    );
  });

  it('passes the request adapter to the HTML hook', () => {
    const requestAdapter = new RequestAdapter();

    render(<CustomContentComponent {...defaultProps} requestAdapter={requestAdapter} />);

    expect(mockUseCustomContentHtml).toHaveBeenCalledWith(
      expect.objectContaining({ requestAdapter })
    );
  });

  it('keeps the preview iframe fully sandboxed so a click cannot navigate away from the editor', () => {
    mockUseCustomContentHtml.mockReturnValue({
      html: '',
      columns: new Map(),
      interactionNonce: NONCE,
      listensToClicks: false,
      isLoading: false,
      error: undefined,
      noContent: false,
    });
    const { container } = render(
      <CustomContentComponent {...defaultProps} previewHtml="<p>preview</p>" />
    );

    expect(container.querySelector('iframe')!.getAttribute('sandbox')).toBe('');
  });

  it('shows the generating prompt while the agent is working', () => {
    render(<CustomContentComponent {...defaultProps} isGenerating />);

    expect(screen.getByTestId('customContentGeneratingPrompt')).toBeInTheDocument();
    expect(screen.getByText('Generating your panel...')).toBeInTheDocument();
  });
});
