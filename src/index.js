const { config } = require('./config');
const { createApp } = require('./app');
const { startTelegram } = require('./telegram');

(async () => {
  const missing = [['API_ID', config.apiId], ['API_HASH', config.apiHash], ['BOT_TOKEN', config.botToken], ['SECRET', config.secret]]
    .filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) { // stay up so the host's health check passes while keys are being added
    const msg = 'Setup needed. Add these environment variables: ' + missing.join(', ');
    console.log(msg);
    return require('http').createServer((req, res) => res.end(msg)).listen(config.port);
  }
  if (config.secret.length < 16) throw new Error('SECRET must be at least 16 characters');
  const source = await startTelegram(config);
  createApp(source, config).listen(config.port, () => console.log(`Running at ${config.baseUrl}`));
})().catch(e => { console.error(e.message); process.exit(1); });

process.on('unhandledRejection', e => console.error('unhandled', e?.message || e));
