/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import React from 'react';
import { Router } from '@kbn/shared-ux-router';
import { useSelectedKi } from './use_selected_ki';

const renderSelectedKi = (path: string) => {
  const history = createMemoryHistory({ initialEntries: [path] });
  const { result } = renderHook(() => useSelectedKi(), {
    wrapper: ({ children }) => <Router history={history}>{children}</Router>,
  });
  return { history, result };
};

describe('useSelectedKi', () => {
  it('returns undefined without a doc param', () => {
    const { result } = renderSelectedKi('/ai_index/a/knowledge_documents');
    expect(result.current.selectedKi).toBeUndefined();
  });

  it('reads the index from the path and the doc id from the query', () => {
    const { result } = renderSelectedKi('/ai_index/a/knowledge_documents/idx?doc=a%2Fb');
    expect(result.current.selectedKi).toEqual({ kiId: 'a/b', index: 'idx' });
  });

  it('works without the index in the path', () => {
    const { result } = renderSelectedKi('/ai_index/a/knowledge_documents?doc=x');
    expect(result.current.selectedKi).toEqual({ kiId: 'x', index: '' });
  });

  it('pushes a new history entry with the new index and doc', () => {
    const { history, result } = renderSelectedKi('/ai_index/a/knowledge_documents/i?doc=x');
    act(() => result.current.selectKi({ id: 'a/b c', index: 'idx-2' }));
    expect(history.length).toBe(2);
    expect(history.location.pathname).toBe('/ai_index/a/knowledge_documents/idx-2');
    expect(history.location.search).toBe('?doc=a%2Fb+c');
    expect(result.current.selectedKi).toEqual({ kiId: 'a/b c', index: 'idx-2' });
  });

  it('replaces the history entry when asked', () => {
    const { history, result } = renderSelectedKi('/ai_index/a/knowledge_documents');
    act(() => result.current.selectKi({ id: 'ki-1', index: 'idx' }, { replace: true }));
    expect(history.length).toBe(1);
    expect(history.action).toBe('REPLACE');
    expect(history.location.pathname).toBe('/ai_index/a/knowledge_documents/idx');
    expect(result.current.selectedKi).toEqual({ kiId: 'ki-1', index: 'idx' });
  });

  it('drops other query params, like an old index param', () => {
    const { history, result } = renderSelectedKi(
      '/ai_index/a/knowledge_documents/i?doc=x&index=old-index'
    );
    act(() => result.current.selectKi({ id: 'y', index: 'i' }));
    expect(history.location.search).toBe('?doc=y');
  });

  describe('getKiLinkProps', () => {
    const KiLink = () => {
      const { getKiLinkProps } = useSelectedKi();
      return <a {...getKiLinkProps({ id: 'a/b c', index: 'idx-2' })}>open</a>;
    };

    const renderKiLink = () => {
      const history = createMemoryHistory({
        initialEntries: ['/ai_index/a/knowledge_documents/i?doc=x'],
      });
      render(
        <Router history={history}>
          <KiLink />
        </Router>
      );
      return { history, link: screen.getByText('open') };
    };

    it('links to the KI and opens it in place on a plain click', () => {
      const { history, link } = renderKiLink();
      expect(link).toHaveAttribute('href', '/ai_index/a/knowledge_documents/idx-2?doc=a%2Fb+c');

      expect(fireEvent.click(link)).toBe(false);
      expect(history.location.pathname).toBe('/ai_index/a/knowledge_documents/idx-2');
      expect(history.location.search).toBe('?doc=a%2Fb+c');
    });

    it('leaves a modified click to the browser', () => {
      const { history, link } = renderKiLink();

      expect(fireEvent.click(link, { metaKey: true })).toBe(true);
      expect(history.length).toBe(1);
    });
  });

  describe('getKiGraphLinkProps', () => {
    const KiGraphLink = () => {
      const { getKiGraphLinkProps } = useSelectedKi();
      return <a {...getKiGraphLinkProps({ id: 'a/b c', index: 'idx-2' })}>graph</a>;
    };

    const renderKiGraphLink = () => {
      const history = createMemoryHistory({
        initialEntries: ['/ai_index/a/knowledge_documents/i?doc=x'],
      });
      render(
        <Router history={history}>
          <KiGraphLink />
        </Router>
      );
      return { history, link: screen.getByText('graph') };
    };

    it('links to the KI in graph mode and opens it in place on a plain click', () => {
      const { history, link } = renderKiGraphLink();
      expect(link).toHaveAttribute(
        'href',
        '/ai_index/a/knowledge_documents/idx-2?doc=a%2Fb+c&mode=graph'
      );

      expect(fireEvent.click(link)).toBe(false);
      expect(history.location.pathname).toBe('/ai_index/a/knowledge_documents/idx-2');
      expect(history.location.search).toBe('?doc=a%2Fb+c&mode=graph');
    });

    it('leaves a modified click to the browser', () => {
      const { history, link } = renderKiGraphLink();

      expect(fireEvent.click(link, { metaKey: true })).toBe(true);
      expect(history.length).toBe(1);
    });
  });
});
