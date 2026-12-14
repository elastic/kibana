/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import { Router } from '@kbn/shared-ux-router';
import { getFlyoutManagerStore } from '@elastic/eui';
import { DOC_VIEWER_FLYOUT_HISTORY_KEY } from '@kbn/unified-doc-viewer';
import { useFlyoutV2UrlWriter } from './flyout_v2_url_writer';
import { FLYOUT_V2_URL_PARAM } from './flyout_v2_url_param';
import { docViewerFlyoutChain } from './flyout_v2_doc_viewer_chain';
import { documentFlyoutHistoryKey } from '../constants/flyout_history';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const renderWriter = (
  history = createMemoryHistory(),
  urlParamKey: string = FLYOUT_V2_URL_PARAM
) => {
  const wrapper: React.FC<{ children?: React.ReactNode }> = ({ children }) =>
    React.createElement(Router, { history }, children as React.ReactElement);
  const { result } = renderHook(() => useFlyoutV2UrlWriter(urlParamKey, documentFlyoutHistoryKey), {
    wrapper,
  });
  return { result, history };
};

const getParam = (
  history: ReturnType<typeof createMemoryHistory>,
  key: string = FLYOUT_V2_URL_PARAM
) => new URLSearchParams(history.location.search).get(key);

const docDescriptor = (id: string) =>
  ({ kind: 'document' as const, documentId: id, indexName: 'idx' }) as const;

const analyzerDescriptor = (id: string) =>
  ({ kind: 'analyzer' as const, documentId: id, indexName: 'idx' }) as const;

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('useFlyoutV2UrlWriter', () => {
  describe('writeOnOpen — start mode (default)', () => {
    it('writes the descriptor to the URL', () => {
      const { result, history } = renderWriter();

      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-1'));
      });

      expect(getParam(history)).not.toBeNull();
      expect(history.location.search).toContain('doc-1');
    });

    it('replaces any existing URL array with [descriptor]', () => {
      const { result, history } = renderWriter();

      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-1'));
      });
      act(() => {
        result.current.writeOnOpen(analyzerDescriptor('doc-2'));
      });

      // URL should contain only the second descriptor
      expect(history.location.search).not.toContain('doc-1');
      expect(history.location.search).toContain('doc-2');
      expect(history.location.search).toContain('analyzer');
    });

    it('uses history.replace (not push): does not grow history.length', () => {
      const { result, history } = renderWriter();
      const initialLength = history.length;

      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-1'));
      });
      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-2'));
      });

      expect(history.length).toBe(initialLength);
    });
  });

  describe('writeOnOpen — inherit mode', () => {
    it('appends the descriptor to the existing URL array', () => {
      const { result, history } = renderWriter();

      act(() => {
        result.current.writeOnOpen(analyzerDescriptor('doc-1'));
      });
      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-1'), 'inherit');
      });

      const raw = getParam(history);
      expect(raw).not.toBeNull();
      // Both kinds should appear in the rison-encoded array
      expect(history.location.search).toContain('analyzer');
      expect(history.location.search).toContain('document');
    });

    it('replaces the child (keeps the root) when inherit is called again — [root, newChild]', () => {
      const { result, history } = renderWriter();

      act(() => {
        result.current.writeOnOpen(analyzerDescriptor('tool-doc')); // root (tool), session start
      });
      act(() => {
        result.current.writeOnOpen(docDescriptor('child-1'), 'inherit'); // first child
      });
      act(() => {
        // A child opened from within the first child (e.g. tool -> document -> host) REPLACES the
        // previous child. The root is kept and the array stays capped at 2 — critically, it is the
        // NEWEST child that is kept, not dropped.
        result.current.writeOnOpen(docDescriptor('child-2'), 'inherit');
      });

      expect(getParam(history)).not.toBeNull();
      expect(history.location.search).toContain('tool-doc'); // root (analyzer) kept
      expect(history.location.search).toContain('child-2'); // newest child present
      expect(history.location.search).not.toContain('child-1'); // previous child replaced
    });
  });

  describe('buildOnClose — generation-guarded close', () => {
    it('clears the URL param when the fallback is null (top-level close)', () => {
      const { result, history } = renderWriter();

      let onClose!: () => void;
      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-1'));
        onClose = result.current.buildOnClose(null);
      });

      act(() => {
        onClose();
      });

      expect(getParam(history)).toBeNull();
    });

    it('reverts to [fallback] when the flyout that opened it closes normally', () => {
      const { result, history } = renderWriter();

      let onClose!: () => void;
      act(() => {
        result.current.writeOnOpen(analyzerDescriptor('doc-1'));
        onClose = result.current.buildOnClose(docDescriptor('doc-1'));
      });

      act(() => {
        onClose();
      });

      expect(history.location.search).toContain('doc-1');
      expect(history.location.search).not.toContain('analyzer');
    });

    it('does NOT revert when a newer writeOnOpen superseded the current one (cascade-eviction)', () => {
      const { result, history } = renderWriter();

      let toolOnClose!: () => void;
      act(() => {
        result.current.writeOnOpen(analyzerDescriptor('doc-1'));
        toolOnClose = result.current.buildOnClose(docDescriptor('doc-1'));
      });

      // A newer flyout opens after the tool (e.g. clicking a node opens a child document)
      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-2'));
      });

      // EUI cascades the tool's close as a side effect of the child opening
      act(() => {
        toolOnClose();
      });

      // The child's descriptor must still be in the URL — the tool's stale onClose is a no-op
      expect(history.location.search).toContain('doc-2');
      expect(history.location.search).not.toContain('analyzer');
    });

    it('does revert when it is the most-recent write and nothing newer has superseded it', () => {
      const { result, history } = renderWriter();

      let mainOnClose!: () => void;
      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-1'));
        mainOnClose = result.current.buildOnClose(null);
      });

      act(() => {
        mainOnClose();
      });

      expect(getParam(history)).toBeNull();
    });

    it('most-recent-write wins: the last buildOnClose is the one that can revert', () => {
      const { result, history } = renderWriter();

      let firstOnClose!: () => void;
      let secondOnClose!: () => void;

      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-1'));
        firstOnClose = result.current.buildOnClose(null);
      });
      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-2'));
        secondOnClose = result.current.buildOnClose(docDescriptor('doc-1'));
      });

      // First onClose is now stale — should not revert
      act(() => {
        firstOnClose();
      });
      expect(history.location.search).toContain('doc-2');

      // Second onClose is current — should revert to doc-1
      act(() => {
        secondOnClose();
      });
      expect(history.location.search).toContain('doc-1');
    });

    it('clears the param when a root and its child both close together (full-session close)', () => {
      // Regression test: root (tool, session:'start') opens, then a child opens on top of it
      // (session:'inherit'). Closing the WHOLE session (root + child dismissed together, e.g. the
      // tools flyout is closed which also closes its child) must clear the param entirely — not
      // leave the child's revert-to-root fallback as a stale final state.
      const { result, history } = renderWriter();

      let rootOnClose!: () => void;
      let childOnClose!: () => void;

      act(() => {
        result.current.writeOnOpen(analyzerDescriptor('tool-doc')); // root (tool), session start
        rootOnClose = result.current.buildOnClose(null);
      });
      act(() => {
        result.current.writeOnOpen(docDescriptor('child-1'), 'inherit'); // child
        childOnClose = result.current.buildOnClose(analyzerDescriptor('tool-doc'));
      });

      // EUI fires the CHILD's cascade onClose first (reverts to [root] as an intermediate step)...
      act(() => {
        childOnClose();
      });
      expect(history.location.search).toContain('tool-doc');

      // ...then the ROOT's own onClose fires (the final close of the whole session) and must be
      // allowed to clear the param, even though its generation is older than the child's.
      act(() => {
        rootOnClose();
      });
      expect(getParam(history)).toBeNull();
    });

    it('clears the param when the root closes and its child closed without an onClose (Back)', () => {
      // When a session ends (Back, or closing the root), core closes the child flyout in its own
      // React root without calling its onClose, so only the root's onClose fires.
      const { result, history } = renderWriter();

      let rootOnClose!: () => void;
      act(() => {
        result.current.writeOnOpen(analyzerDescriptor('tool-doc'));
        rootOnClose = result.current.buildOnClose(null);
      });
      act(() => {
        result.current.writeOnOpen(docDescriptor('child-1'), 'inherit');
        result.current.buildOnClose(analyzerDescriptor('tool-doc'));
      });

      act(() => {
        rootOnClose();
      });

      expect(getParam(history)).toBeNull();
    });

    it('ignores a child onClose that fires after its root closed the session', () => {
      const { result, history } = renderWriter();

      let rootOnClose!: () => void;
      let childOnClose!: () => void;
      act(() => {
        result.current.writeOnOpen(analyzerDescriptor('tool-doc'));
        rootOnClose = result.current.buildOnClose(null);
      });
      act(() => {
        result.current.writeOnOpen(docDescriptor('child-1'), 'inherit');
        childOnClose = result.current.buildOnClose(analyzerDescriptor('tool-doc'));
      });

      act(() => {
        rootOnClose();
        childOnClose();
      });

      expect(getParam(history)).toBeNull();
    });

    it('does not let a stale eviction through just because a sibling happens to still be open', () => {
      // Guards against a naive "count reaches 0" only implementation: the evicted tool's onClose
      // must stay suppressed while the flyout that replaced it (doc-2) is still open.
      const { result, history } = renderWriter();

      let toolOnClose!: () => void;
      act(() => {
        result.current.writeOnOpen(analyzerDescriptor('doc-1'));
        toolOnClose = result.current.buildOnClose(docDescriptor('doc-1'));
      });
      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-2')); // new root, evicts the tool
      });

      act(() => {
        toolOnClose(); // cascade-eviction side effect of doc-2 opening
      });

      expect(history.location.search).toContain('doc-2');
      expect(history.location.search).not.toContain('analyzer');
    });
  });

  describe('buildOnClose — Back to a previous session of the history group', () => {
    // EUI's flyout manager keeps the history group's sessions: Back removes only the current one,
    // while the close button and Escape remove the whole group before calling `onClose`.
    const flyoutManager = getFlyoutManagerStore();
    let flyoutCount = 0;
    const registerSession = () => {
      flyoutCount += 1;
      flyoutManager.addFlyout(
        `flyout-${flyoutCount}`,
        `Flyout ${flyoutCount}`,
        'main',
        'm',
        documentFlyoutHistoryKey
      );
    };

    afterEach(() => {
      while (flyoutManager.getState().sessions.length > 0) {
        flyoutManager.closeAllFlyouts();
      }
    });

    const openDocumentThenTool = (result: ReturnType<typeof renderWriter>['result']) => {
      let documentOnClose!: () => void;
      let toolOnClose!: () => void;
      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-1'));
        documentOnClose = result.current.buildOnClose(null);
        registerSession();
      });
      act(() => {
        result.current.writeOnOpen(analyzerDescriptor('doc-1'));
        toolOnClose = result.current.buildOnClose(null);
        registerSession();
      });
      return { documentOnClose, toolOnClose };
    };

    it('writes the previous session back when Back closes the tool', () => {
      const { result, history } = renderWriter();
      const { toolOnClose } = openDocumentThenTool(result);
      expect(history.location.search).toContain('analyzer');

      act(() => {
        flyoutManager.goBack();
        toolOnClose();
      });

      expect(history.location.search).toContain('document');
      expect(history.location.search).not.toContain('analyzer');
      expect(result.current.readRootDescriptor()).toEqual(docDescriptor('doc-1'));
    });

    it('clears the param when the restored session is closed afterwards', () => {
      const { result, history } = renderWriter();
      const { documentOnClose, toolOnClose } = openDocumentThenTool(result);

      act(() => {
        flyoutManager.goBack();
        toolOnClose();
      });
      act(() => {
        flyoutManager.closeAllFlyouts();
        documentOnClose();
      });

      expect(getParam(history)).toBeNull();
    });

    it('writes back the previous session with its child', () => {
      const { result, history } = renderWriter();
      let toolOnClose!: () => void;
      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-1'));
        result.current.buildOnClose(null);
        registerSession();
      });
      act(() => {
        result.current.writeOnOpen(docDescriptor('child-1'), 'inherit');
        result.current.buildOnClose(docDescriptor('doc-1'));
      });
      act(() => {
        result.current.writeOnOpen(analyzerDescriptor('doc-1'));
        toolOnClose = result.current.buildOnClose(null);
        registerSession();
      });

      act(() => {
        flyoutManager.goBack();
        toolOnClose();
      });

      expect(history.location.search).toContain('doc-1');
      expect(history.location.search).toContain('child-1');
      expect(history.location.search).not.toContain('analyzer');
    });

    it('clears the param when the tool is closed with its whole history group (close button, Escape)', () => {
      const { result, history } = renderWriter();
      const { documentOnClose, toolOnClose } = openDocumentThenTool(result);

      act(() => {
        flyoutManager.closeAllFlyouts();
        toolOnClose();
      });
      expect(getParam(history)).toBeNull();

      // The backgrounded document is then closed as a cascade of the same close.
      act(() => {
        documentOnClose();
      });
      expect(getParam(history)).toBeNull();
    });

    it('clears the param when the backgrounded session closes before the tool', () => {
      const { result, history } = renderWriter();
      const { documentOnClose, toolOnClose } = openDocumentThenTool(result);

      act(() => {
        flyoutManager.closeAllFlyouts();
        documentOnClose();
      });
      expect(history.location.search).toContain('analyzer');

      act(() => {
        toolOnClose();
      });
      expect(getParam(history)).toBeNull();
    });

    it('does not write back a session EUI no longer holds when the tool opened', () => {
      // e.g. the previous flyout went away without its onClose: nothing is left to go back to.
      const { result, history } = renderWriter();
      let toolOnClose!: () => void;
      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-1'));
        result.current.buildOnClose(null);
      });
      act(() => {
        result.current.writeOnOpen(analyzerDescriptor('doc-1'));
        toolOnClose = result.current.buildOnClose(null);
        registerSession();
        registerSession();
      });

      act(() => {
        flyoutManager.goBack();
        toolOnClose();
      });

      expect(getParam(history)).toBeNull();
    });
  });

  describe('generation isolation across urlParamKey contexts', () => {
    it('a write on a different urlParamKey does NOT invalidate the current context onClose', () => {
      const historyA = createMemoryHistory();
      const { result: resultA } = renderWriter(historyA, FLYOUT_V2_URL_PARAM);
      const { result: resultB } = renderWriter(historyA, 'flyoutV2Timeline');

      let onCloseA!: () => void;
      act(() => {
        resultA.current.writeOnOpen(docDescriptor('doc-A'));
        onCloseA = resultA.current.buildOnClose(null);
      });

      // Write on a different param key (timeline context)
      act(() => {
        resultB.current.writeOnOpen(docDescriptor('doc-B'));
      });

      // onCloseA should still fire (its context was not superseded)
      act(() => {
        onCloseA();
      });

      expect(getParam(historyA, FLYOUT_V2_URL_PARAM)).toBeNull();
    });
  });

  describe('no-op when history is not usable', () => {
    it('writeOnOpen is a no-op when history has no location', () => {
      // Pass no Router wrapper — useHistory returns a minimal mock that lacks location
      // The hook degrades gracefully without throwing
      expect(() => {
        const wrapper: React.FC<{ children?: React.ReactNode }> = ({ children }) =>
          children as React.ReactElement;
        renderHook(() => useFlyoutV2UrlWriter(FLYOUT_V2_URL_PARAM, documentFlyoutHistoryKey), {
          wrapper,
        });
      }).not.toThrow();
    });
  });

  describe('readRootDescriptor', () => {
    it('returns the root descriptor from the URL', () => {
      const { result } = renderWriter();

      act(() => {
        result.current.writeOnOpen(analyzerDescriptor('doc-1'));
        result.current.writeOnOpen(docDescriptor('doc-2'), 'inherit');
      });

      expect(result.current.readRootDescriptor()).toEqual(analyzerDescriptor('doc-1'));
    });

    it('returns null when nothing is open', () => {
      const { result } = renderWriter(createMemoryHistory(), 'flyoutV2RootTest');

      expect(result.current.readRootDescriptor()).toBeNull();
    });
  });

  describe('for the doc viewer history key', () => {
    // Distinct param key so the module-scoped generation tracking does not leak across tests.
    const docViewerParamKey = 'flyoutV2DocViewerTest';

    const renderDocViewerWriter = (history = createMemoryHistory()) => {
      const wrapper: React.FC<{ children?: React.ReactNode }> = ({ children }) =>
        React.createElement(Router, { history }, children as React.ReactElement);
      const { result } = renderHook(
        () => useFlyoutV2UrlWriter(docViewerParamKey, DOC_VIEWER_FLYOUT_HISTORY_KEY),
        { wrapper }
      );
      return { result, history };
    };

    beforeEach(() => {
      docViewerFlyoutChain.stack = [];
      docViewerFlyoutChain.report = undefined;
    });

    it('writes to the doc viewer chain instead of the URL', () => {
      const report = jest.fn();
      docViewerFlyoutChain.report = report;
      const { result, history } = renderDocViewerWriter();

      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-1'));
      });

      expect(docViewerFlyoutChain.stack).toEqual([docDescriptor('doc-1')]);
      expect(report).toHaveBeenCalledWith([docDescriptor('doc-1')]);
      expect(getParam(history, docViewerParamKey)).toBeNull();
    });

    it('reads the current root from the chain for inherit opens', () => {
      docViewerFlyoutChain.stack = [analyzerDescriptor('doc-1')];
      const { result } = renderDocViewerWriter();

      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-2'), 'inherit');
      });

      expect(docViewerFlyoutChain.stack).toEqual([
        analyzerDescriptor('doc-1'),
        docDescriptor('doc-2'),
      ]);
    });

    it('keeps the parent when a child closes', () => {
      const { result } = renderDocViewerWriter();

      let onClose!: () => void;
      act(() => {
        result.current.writeOnOpen(analyzerDescriptor('doc-1'));
        const parent = result.current.readRootDescriptor();
        result.current.writeOnOpen(docDescriptor('doc-2'), 'inherit');
        onClose = result.current.buildOnClose(parent);
      });

      expect(result.current.readRootDescriptor()).toEqual(analyzerDescriptor('doc-1'));

      act(() => {
        onClose();
      });

      expect(docViewerFlyoutChain.stack).toEqual([analyzerDescriptor('doc-1')]);
    });

    it('clears the chain when the last flyout closes', () => {
      const { result } = renderDocViewerWriter();

      let onClose!: () => void;
      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-1'));
        onClose = result.current.buildOnClose(null);
      });
      act(() => {
        onClose();
      });

      expect(docViewerFlyoutChain.stack).toEqual([]);
    });

    it('clears the chain when Back closes a tool together with its child', () => {
      const { result } = renderDocViewerWriter();

      let toolOnClose!: () => void;
      act(() => {
        result.current.writeOnOpen(analyzerDescriptor('doc-1'));
        toolOnClose = result.current.buildOnClose(null);
        const parent = result.current.readRootDescriptor();
        result.current.writeOnOpen(docDescriptor('doc-2'), 'inherit');
        result.current.buildOnClose(parent);
      });

      // Only the tool's onClose fires: core closes the child without calling its onClose.
      act(() => {
        toolOnClose();
      });

      expect(docViewerFlyoutChain.stack).toEqual([]);
    });

    describe('for a child of the doc viewer itself (no stored root)', () => {
      const hostDescriptor = { kind: 'host', hostName: 'web-01' } as const;
      const userDescriptor = { kind: 'user', userName: 'alice' } as const;

      it('stores the child alone, marked as a child', () => {
        const { result } = renderDocViewerWriter();

        act(() => {
          result.current.writeOnOpen(hostDescriptor, 'inherit');
        });

        expect(docViewerFlyoutChain.stack).toEqual([{ ...hostDescriptor, asChild: true }]);
        expect(result.current.readRootDescriptor()).toBeNull();
      });

      it('keeps the chain when a child replaces it in the doc viewer child slot', () => {
        const { result } = renderDocViewerWriter();

        let hostOnClose!: () => void;
        let userOnClose!: () => void;
        act(() => {
          const hostParent = result.current.readRootDescriptor();
          result.current.writeOnOpen(hostDescriptor, 'inherit');
          hostOnClose = result.current.buildOnClose(hostParent);
        });
        act(() => {
          const userParent = result.current.readRootDescriptor();
          result.current.writeOnOpen(userDescriptor, 'inherit');
          userOnClose = result.current.buildOnClose(userParent);
        });

        expect(docViewerFlyoutChain.stack).toEqual([{ ...userDescriptor, asChild: true }]);

        // The flyout manager replaces the host in the child slot, which fires its onClose.
        act(() => {
          hostOnClose();
        });

        expect(docViewerFlyoutChain.stack).toEqual([{ ...userDescriptor, asChild: true }]);

        act(() => {
          userOnClose();
        });

        expect(docViewerFlyoutChain.stack).toEqual([]);
      });

      it('replaces the child when a tool starts a new session', () => {
        const { result } = renderDocViewerWriter();

        act(() => {
          result.current.writeOnOpen(hostDescriptor, 'inherit');
          result.current.writeOnOpen(analyzerDescriptor('doc-1'));
        });

        expect(docViewerFlyoutChain.stack).toEqual([analyzerDescriptor('doc-1')]);
        expect(result.current.readRootDescriptor()).toEqual(analyzerDescriptor('doc-1'));
      });
    });

    it('writes to the chain even when history is not usable', () => {
      const wrapper: React.FC<{ children?: React.ReactNode }> = ({ children }) =>
        children as React.ReactElement;
      const { result } = renderHook(
        () => useFlyoutV2UrlWriter(docViewerParamKey, DOC_VIEWER_FLYOUT_HISTORY_KEY),
        { wrapper }
      );

      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-1'));
      });

      expect(docViewerFlyoutChain.stack).toEqual([docDescriptor('doc-1')]);
    });

    it('does not change how the Security history key writes to the URL', () => {
      const { result, history } = renderWriter(createMemoryHistory(), docViewerParamKey);

      act(() => {
        result.current.writeOnOpen(docDescriptor('doc-1'));
      });

      expect(getParam(history, docViewerParamKey)).not.toBeNull();
      expect(docViewerFlyoutChain.stack).toEqual([]);
    });
  });
});
