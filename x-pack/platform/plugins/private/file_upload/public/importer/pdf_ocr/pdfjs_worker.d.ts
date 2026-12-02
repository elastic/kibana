/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// pdfjs-dist ships no types for its worker entry. Importing it registers
// `globalThis.pdfjsWorker`, which lets pdf.js parse on the main thread.
declare module 'pdfjs-dist/build/pdf.worker.mjs';
