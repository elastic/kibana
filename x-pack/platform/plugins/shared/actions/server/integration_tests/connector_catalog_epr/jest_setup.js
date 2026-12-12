/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Kibana runs server code here under jsdom. When jsdom's XMLHttpRequest exists as axios loads,
// axios uses its browser adapter, and connector calls to the mock API fail with
// "Cross origin ... forbidden". Without it, axios uses its Node http adapter, as in production.
delete globalThis.XMLHttpRequest;
