const { TelegramClient, Api, utils } = require('telegram');
const { StringSession } = require('telegram/sessions');
const { NewMessage } = require('telegram/events');
const bigInt = require('big-integer');
const { sign } = require('./config');

const sleep = ms => new Promise(r => setTimeout(r, ms));

function describe(msg) {
  const media = msg.media;
  if (!(media instanceof Api.MessageMediaDocument) || !media.document) return null;
  const doc = media.document;
  const mime = doc.mimeType || 'application/octet-stream';
  const named = doc.attributes.find(a => a instanceof Api.DocumentAttributeFilename);
  const ext = (mime.split('/')[1] || 'bin').replace('x-matroska', 'mkv').replace(/[^a-z0-9]/gi, '');
  return { doc, media, mime, name: named?.fileName || `file_${msg.id}.${ext}`, size: Number(doc.size.toString()) };
}

async function startTelegram(config) {
  const client = new TelegramClient(new StringSession(config.session), config.apiId, config.apiHash,
    { connectionRetries: 10, floodSleepThreshold: 60 });
  client.setLogLevel('error');
  await client.start({ botAuthToken: config.botToken });
  if (!config.session) console.log('Save this as SESSION env var (keep it private):\n' + client.session.save());

  const files = new Map(); // id -> { at, promise }

  async function load(id) {
    const [msg] = await client.getMessages(undefined, { ids: [id] });
    const d = msg && describe(msg);
    if (!d) return null;
    let info = utils.getFileInfo(d.media);
    let dcId = info.dcId;
    const file = {
      key: d.doc.id.toString(), name: d.name, size: d.size, mime: d.mime,
      async fetch(offset, limit) {
        for (let attempt = 0; ; attempt++) {
          try {
            const sender = await client.getSender(dcId);
            const r = await client.invokeWithSender(new Api.upload.GetFile({
              location: info.location, offset: bigInt(offset), limit, precise: true,
            }), sender);
            return r.bytes;
          } catch (e) {
            if (attempt >= 4) throw e;
            if (e.newDc) dcId = e.newDc;
            else if (/FILE_REFERENCE/.test(e.errorMessage || '')) {
              const [fresh] = await client.getMessages(undefined, { ids: [id] });
              const f = fresh && describe(fresh);
              if (!f) throw e;
              info = utils.getFileInfo(f.media); dcId = info.dcId;
            } else if (e.seconds) {
              if (e.seconds > 60) throw e;
              await sleep((e.seconds + 1) * 1000);
            } else await sleep(500 * (attempt + 1));
          }
        }
      },
    };
    return file;
  }

  const getFile = id => {
    const hit = files.get(id);
    if (hit && Date.now() - hit.at < 30 * 60e3) return hit.promise;
    const promise = load(id);
    promise.then(f => { if (!f) files.delete(id); }, () => files.delete(id));
    files.set(id, { at: Date.now(), promise });
    if (files.size > 500) files.delete(files.keys().next().value);
    return promise;
  };

  client.addEventHandler(async event => {
    const msg = event.message;
    if (!event.isPrivate || msg.out) return;
    try {
      const uid = String(msg.senderId);
      if (!config.allowed.includes('*') && !config.allowed.includes(uid))
        return await msg.reply({ message: `Not allowed. Your user ID is ${uid}.\nAdd it to ALLOWED_USERS and restart.` });
      const d = describe(msg);
      if (!d) return await msg.reply({ message: 'Send or forward a video or audio file. For photos, send "as file".' });
      const path = `${msg.id}/${sign(config.secret, msg.id)}`;
      const size = d.size > 1e9 ? (d.size / 2 ** 30).toFixed(2) + ' GB' : (d.size / 2 ** 20).toFixed(1) + ' MB';
      await msg.reply({
        message: `${d.name}\n${size}\n\n▶ Watch:\n${config.baseUrl}/watch/${path}\n\n⬇ Download:\n${config.baseUrl}/dl/${path}?download\n\nKeep this chat message, deleting it kills the link.`,
        linkPreview: false,
        parseMode: false,
      });
    } catch (e) { console.error('bot', e.message); }
  }, new NewMessage({}));

  return { getFile };
}
module.exports = { startTelegram };
