/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEuiFontSize, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { useMemo } from 'react';

/** Marks the visible row of a tree item, so the focus ring can be drawn on it. */
export const KI_TREE_ROW_ATTRIBUTE = 'data-ki-tree-row';

/** Rows follow EuiTreeView: the same height, padding, hover colour and focus ring. */
export const useKiTreeStyles = () => {
  const euiThemeContext = useEuiTheme();
  const { euiTheme } = euiThemeContext;
  const small = useEuiFontSize('s');
  const extraSmall = useEuiFontSize('xs');

  return useMemo(() => {
    const rowHeight = euiTheme.size.xl;
    const chevronWidth = euiTheme.size.base;
    // Rows run edge to edge, so hover and selection fill the tree's width. Each level starts
    // under the name of the level above it.
    const rowStart = euiTheme.size.base;
    const levelStep = `(${chevronWidth} + ${euiTheme.size.s})`;
    const typeStart = `calc(${rowStart} + ${levelStep})`;
    const docStart = `calc(${rowStart} + 2 * ${levelStep})`;
    // The guide line runs under the type's chevron.
    const guideLeft = `calc(${rowStart} + ${levelStep} + ${chevronWidth} / 2)`;

    return {
      tree: css({
        margin: 0,
        padding: 0,
        listStyle: 'none',
      }),
      group: css({
        margin: 0,
        padding: 0,
        listStyle: 'none',
      }),
      docGroup: css({
        margin: 0,
        padding: 0,
        listStyle: 'none',
      }),
      item: css({
        listStyle: 'none',
        '&:focus': {
          outline: 'none',
        },
        [`&:focus-visible > [${KI_TREE_ROW_ATTRIBUTE}]`]: {
          outline: `${euiTheme.focus.width} solid ${euiTheme.focus.color}`,
          outlineOffset: `-${euiTheme.focus.width}`,
        },
      }),
      row: css({
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        gap: euiTheme.size.s,
        minHeight: rowHeight,
        paddingInline: `${rowStart} ${euiTheme.size.base}`,
        cursor: 'pointer',
        color: euiTheme.colors.textParagraph,
        fontSize: small.fontSize,
        lineHeight: small.lineHeight,
        '&:hover': {
          backgroundColor: euiTheme.components.treeViewItemBackgroundHover,
        },
      }),
      typeRow: css({
        paddingInlineStart: typeStart,
        // Room for the floating spinner, kept whether it shows or not, so long names never shift.
        paddingInlineEnd: euiTheme.size.l,
      }),
      // A row under a type: documents, "Show more" and the Discover note. A guide line under the
      // type's chevron ties them to it.
      docRow: css({
        paddingInlineStart: docStart,
        '&::before': {
          content: '""',
          position: 'absolute',
          insetBlock: 0,
          insetInlineStart: guideLeft,
          width: euiTheme.border.width.thin,
          backgroundColor: euiTheme.colors.borderBasePlain,
        },
      }),
      // The selected document fills the row, and its stretch of the guide line turns primary.
      selectedDocRow: css({
        '&::before': {
          width: euiTheme.border.width.thick,
          backgroundColor: euiTheme.colors.primary,
        },
      }),
      selectedRow: css({
        backgroundColor: euiTheme.colors.backgroundBaseInteractiveSelect,
        color: euiTheme.colors.textHeading,
        fontWeight: euiTheme.font.weight.semiBold,
        '&:hover': {
          backgroundColor: euiTheme.colors.backgroundBaseInteractiveSelect,
        },
      }),
      chevron: css({
        flexShrink: 0,
        width: chevronWidth,
        // One text line high, so it lines up with the first line of a two-line group heading.
        height: small.lineHeight,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: euiTheme.colors.textSubdued,
      }),
      // A group heading: a tinted band with the name, a line on what it holds and its total.
      groupRow: css({
        alignItems: 'flex-start',
        paddingBlock: `calc(${euiTheme.size.s} + ${euiTheme.size.xxs})`,
        backgroundColor: euiTheme.colors.backgroundBaseSubdued,
        '&:hover': {
          backgroundColor: euiTheme.components.treeViewItemBackgroundHover,
        },
      }),
      groupText: css({
        flex: '1 1 auto',
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
      }),
      groupLabel: css({
        fontWeight: euiTheme.font.weight.semiBold,
        color: euiTheme.colors.textHeading,
      }),
      groupDescription: css({
        fontSize: extraSmall.fontSize,
        lineHeight: extraSmall.lineHeight,
        color: euiTheme.colors.textSubdued,
      }),
      groupCount: css({
        flexShrink: 0,
        fontSize: extraSmall.fontSize,
        lineHeight: small.lineHeight,
        color: euiTheme.colors.textSubdued,
      }),
      label: css({
        flex: '1 1 auto',
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      }),
      expandedTypeLabel: css({
        fontWeight: euiTheme.font.weight.semiBold,
        color: euiTheme.colors.textHeading,
      }),
      deletedLabel: css({
        textDecoration: 'line-through',
        color: euiTheme.colors.textSubdued,
      }),
      trailing: css({
        flexShrink: 0,
        display: 'inline-flex',
        alignItems: 'center',
        gap: euiTheme.size.xs,
      }),
      actionRow: css({
        color: euiTheme.colors.textPrimary,
      }),
      errorRow: css({
        color: euiTheme.colors.textDanger,
      }),
      noteRow: css({
        cursor: 'default',
        color: euiTheme.colors.textSubdued,
        fontSize: extraSmall.fontSize,
        lineHeight: extraSmall.lineHeight,
        paddingBlock: euiTheme.size.xs,
        whiteSpace: 'normal',
        '&:hover': {
          backgroundColor: 'transparent',
        },
      }),
      linkText: css({
        color: euiTheme.colors.textPrimary,
        textDecoration: 'underline',
      }),
      // Out of the flow, at the right end of the row: showing or hiding it moves nothing.
      // Centred with flex, not a transform: the spinner animates its own transform to rotate.
      floatingSpinner: css({
        position: 'absolute',
        insetBlock: 0,
        insetInlineEnd: euiTheme.size.base,
        display: 'flex',
        alignItems: 'center',
      }),
    };
  }, [euiTheme, extraSmall, small]);
};
