const MAX_CONNS_PER_USER = 10;
const HEARTBEAT_MS = 25000;

let seq = 0;
const clients = new Set();

function formatSse({ id, event, data }) {
  return `id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function safeWrite(client, chunk) {
  try {
    if (client.res.writableEnded || client.res.destroyed) {
      cleanupClient(client);
      return false;
    }
    client.res.write(chunk);
    return true;
  } catch {
    cleanupClient(client);
    return false;
  }
}

function cleanupClient(client) {
  if (client.closed) return;
  client.closed = true;
  if (client.heartbeat) clearInterval(client.heartbeat);
  clients.delete(client);
  try {
    if (!client.res.writableEnded) client.res.end();
  } catch {}
}

function registerClient(req, res, { userId = null, role = 'public', sellerStatus = 'none' } = {}) {
  // Enforce per-user cap (close oldest tab connection for that user only if exceeded)
  if (userId) {
    const mine = [...clients].filter((c) => c.userId === String(userId));
    while (mine.length >= MAX_CONNS_PER_USER) {
      const oldest = mine.shift();
      cleanupClient(oldest);
    }
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const client = {
    res,
    userId: userId ? String(userId) : null,
    role,
    sellerStatus,
    closed: false,
    heartbeat: null,
  };
  clients.add(client);

  // Send initial connected frame with current sequence so client tracks epoch/state cleanly.
  const initFrame = formatSse({
    id: ++seq,
    event: 'connected',
    data: { type: 'connected', scope: userId ? 'private' : 'public', seq, at: Date.now() },
  });
  safeWrite(client, 'retry: 2000\n' + initFrame);

  client.heartbeat = setInterval(() => {
    safeWrite(client, `: ping ${Date.now()}\n\n`);
  }, HEARTBEAT_MS);
  if (typeof client.heartbeat.unref === 'function') client.heartbeat.unref();

  req.on('close', () => cleanupClient(client));
  req.on('error', () => cleanupClient(client));

  return client;
}

function buildPayload(type, payload, scope) {
  const id = ++seq;
  return {
    id,
    frame: formatSse({
      id,
      event: type,
      data: { ...(payload || {}), type, scope, seq: id, at: Date.now() },
    }),
  };
}

function emitToUsers(userIds, type, payload = {}) {
  const targets = new Set((userIds || []).filter(Boolean).map(String));
  if (!targets.size || !clients.size) return;
  const { frame } = buildPayload(type, payload, 'private');
  for (const c of clients) {
    if (c.userId && targets.has(c.userId)) safeWrite(c, frame);
  }
}

function emitToAdmins(type, payload = {}) {
  if (!clients.size) return;
  const { frame } = buildPayload(type, payload, 'admin');
  for (const c of clients) {
    if (c.role === 'admin') safeWrite(c, frame);
  }
}

function emitToAdminsAndUsers(userIds, type, payload = {}) {
  const targets = new Set((userIds || []).filter(Boolean).map(String));
  if (!clients.size) return;
  const { frame } = buildPayload(type, payload, 'private');
  for (const c of clients) {
    if (c.role === 'admin' || (c.userId && targets.has(c.userId))) {
      safeWrite(c, frame);
    }
  }
}

function emitPublic(type, payload = {}) {
  if (!clients.size) return;
  const { frame } = buildPayload(type, payload, 'public');
  for (const c of clients) {
    safeWrite(c, frame);
  }
}

function stats() {
  return {
    totalClients: clients.size,
    authenticatedClients: [...clients].filter((c) => Boolean(c.userId)).length,
    publicClients: [...clients].filter((c) => !c.userId).length,
    seq,
  };
}

module.exports = {
  registerClient,
  emitToUsers,
  emitToAdmins,
  emitToAdminsAndUsers,
  emitPublic,
  stats,
};
