'use strict';

// Import the actual entry point, but never start HTTP, connect MongoDB or run jobs.
// This catches missing dependencies and route-module import errors during builds.
try {
  const app = require('../App');
  if (typeof app.start !== 'function' || typeof app.stop !== 'function') {
    throw new Error('API startup exports are missing.');
  }
  console.log('[startup] configuration and API route imports passed; no server or database started');
  process.exit(0);
} catch (error) {
  console.error(`[startup] ${error.message}`);
  process.exit(1);
}
