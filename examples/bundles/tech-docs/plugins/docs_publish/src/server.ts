// SPDX-License-Identifier: MPL-2.0
import { servePlugin } from '@otheater/sdk/plugin';
import { docsPublishPlugin } from './plugin.ts';

// The entry of the server: `node src/server.ts`, as the manifest says (Node runs the TypeScript
// directly, so an embedded plugin needs no build). The secrets of the target come in the
// environment: DOCS_SERVER_URL and DOCS_SERVER_TOKEN.
servePlugin(docsPublishPlugin());
