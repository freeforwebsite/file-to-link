const crypto = require('crypto');
const env = process.env;

const config = {
  apiId: Number(env.API_ID),
  apiHash: env.API_HASH,
  botToken: env.BOT_TOKEN,
  session: env.SESSION || '',
  secret: env.SECRET || '',
  port: Number(env.PORT || 3000),
  baseUrl: (env.BASE_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/$/, ''),
  allowed: (env.ALLOWED_USERS || '').split(',').map(s => s.trim()).filter(Boolean),
  maxStreams: Number(env.MAX_STREAMS || 3),
  cacheMB: Number(env.CACHE_MB || 48),
  parallel: Number(env.PARALLEL || 4),
};

const sign = (secret, id) =>
  crypto.createHmac('sha256', secret).update(String(id)).digest('base64url').slice(0, 22);

const verify = (secret, id, sig) => {
  const a = Buffer.from(sign(secret, id)), b = Buffer.from(String(sig));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

module.exports = { config, sign, verify };
