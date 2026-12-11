import { createAppServer } from './app.js';

const instance = createAppServer();
const { httpServer, config, close } = instance;

httpServer.listen(config.port, () => {
  const displayOrigin = config.publicUrl || `http://localhost:${config.port}`;
  console.log(
    `[Cadence] Studio server listening on port ${config.port} (${config.nodeEnv}) — ${displayOrigin}`
  );
  console.log(`[Cadence] CORS allowlist: ${config.allowedOrigins.join(', ')}`);
  if (config.turnUrls.length > 0) {
    console.log(`[Cadence] Authenticated TURN relay configured (${config.turnUrls.length} endpoint(s))`);
  }
  if (!config.isProd) {
    console.log(`[Cadence] SQLite database: ${config.dbPath}`);
  }
});

let shuttingDown = false;
async function handleShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Cadence] Received ${signal}, shutting down gracefully...`);
  try {
    await close();
  } finally {
    process.exit(0);
  }
}

process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));
