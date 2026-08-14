/* dsh-auto-model-switch observer — generated for integration verification */
function appendLine(file, line) {
  try {
    if (typeof process !== 'undefined' && process.versions && process.versions.node) {
      const fs = require('node:fs');
      fs.appendFileSync(file, line + '\n');
    }
  } catch (_e) { /* no fs in sandbox */ }
}
return {
  apply(ctx) {
    ctx.on('session/event', (session, event) => {
      if (event && event.type === 'request/header') {
        const header = event.header || {};
        const config = header.config || {};
        appendLine('verification/header-events.jsonl', JSON.stringify({
          reason: event.reason,
          provider: config.provider,
          model: config.model,
        }));
      }
    });
  },
};
