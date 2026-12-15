/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFHexString,
  PDFString,
} from 'pdf-lib';

/** The drawing operators of a page of a PDF, as text. */
export const contentOfPage = async (pdf: Uint8Array, pageIndex: number): Promise<string> => {
  const document = await PDFDocument.load(pdf);
  const contents = document.getPages()[pageIndex].node.Contents();
  const streams = contents && 'asArray' in contents ? contents.asArray() : [contents];
  return streams
    .map((ref) => document.context.lookup(ref))
    .filter((stream): stream is PDFRawStream => stream instanceof PDFRawStream)
    .map((stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1'))
    .join('\n');
};

/**
 * How the PDF's standard fonts write a text of Latin-1 in a page's content: as the hex of its
 * characters, `Name` as `4E616D65`.
 */
export const asDrawn = (text: string): string =>
  Array.from(text)
    .map((character) => (character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(2, '0'))
    .join('');

/** The URLs the links of a page of a PDF open, in the order they were drawn. */
export const linksOfPage = async (pdf: Uint8Array, pageIndex: number): Promise<string[]> => {
  const document = await PDFDocument.load(pdf);
  const annotations = document
    .getPages()
    [pageIndex].node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  return (annotations?.asArray() ?? []).flatMap((reference) => {
    const annotation = document.context.lookup(reference, PDFDict);
    const action = annotation.lookupMaybe(PDFName.of('A'), PDFDict);
    const uri = action?.lookupMaybe(PDFName.of('URI'), PDFString, PDFHexString);
    return uri ? [uri.decodeText()] : [];
  });
};

/** The keys of the action of each link of a page, to see that a URL did not add any. */
export const linkActionKeysOfPage = async (
  pdf: Uint8Array,
  pageIndex: number
): Promise<string[][]> => {
  const document = await PDFDocument.load(pdf);
  const annotations = document
    .getPages()
    [pageIndex].node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  return (annotations?.asArray() ?? []).flatMap((reference) => {
    const action = document.context
      .lookup(reference, PDFDict)
      .lookupMaybe(PDFName.of('A'), PDFDict);
    return action
      ? [
          action
            .keys()
            .map((key) => key.asString())
            .sort(),
        ]
      : [];
  });
};
