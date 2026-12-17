'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

let child;
let base;

before(async () => {
  child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const port = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('server did not start in time')), 10000);
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      const m = buf.match(/localhost:(\d+)/);
      if (m) { clearTimeout(timer); resolve(Number(m[1])); }
    });
    child.stderr.on('data', (chunk) => process.stderr.write(chunk));
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited early (${code})`)); });
  });
  base = `http://127.0.0.1:${port}`;
});

after(() => {
  if (child) child.kill();
});

async function post(pathname, body) {
  const res = await fetch(`${base}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

class Player {
  constructor(session) {
    Object.assign(this, session); // code, playerId, token
    this.state = null;
    this.waiters = [];
    this.controller = new AbortController();
  }

  async connect() {
    const qs = new URLSearchParams({ code: this.code, playerId: this.playerId, token: this.token });
    const res = await fetch(`${base}/api/events?${qs}`, { signal: this.controller.signal });
    assert.equal(res.status, 200);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = buf.indexOf('\n\n')) !== -1) {
            const block = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
            if (dataLine) this.onState(JSON.parse(dataLine.slice(6)));
          }
        }
      } catch { /* aborted at teardown */ }
    })();
    await this.waitFor((s) => s.phase === 'lobby');
    return this;
  }

  onState(state) {
    this.state = state;
    this.waiters = this.waiters.filter(({ pred, resolve }) => {
      if (pred(state)) { resolve(state); return false; }
      return true;
    });
  }

  waitFor(pred, label = 'state') {
    if (this.state && pred(this.state)) return Promise.resolve(this.state);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${label}; last phase=${this.state && this.state.phase}`)), 8000);
      this.waiters.push({ pred, resolve: (s) => { clearTimeout(timer); resolve(s); } });
    });
  }

  async act(action, extra = {}) {
    const { status, data } = await post('/api/action', {
      code: this.code, playerId: this.playerId, token: this.token, action, ...extra,
    });
    assert.equal(status, 200, `${action} failed: ${JSON.stringify(data)}`);
    return data;
  }

  close() { this.controller.abort(); }
}

async function playAscending(players, host) {
  const cards = players
    .flatMap((p) => p.state.you.hand.map((card) => ({ owner: p, card })))
    .sort((a, b) => a.card.value - b.card.value);
  for (let i = 0; i < cards.length; i++) {
    await cards[i].owner.act('playCard', { cardId: cards[i].card.id });
    await host.waitFor((s) => s.played.length === i + 1, `played ${i + 1}`);
  }
}

test('full 3-player game: lobby to gameClear, with a life loss on stage 1', async (t) => {
  // Home page smoke test
  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /ito online/);
  const appJs = await fetch(`${base}/app.js`);
  assert.equal(appJs.status, 200);

  // Create + join
  const created = await post('/api/rooms', { name: 'ホスト' });
  assert.equal(created.status, 201);
  const host = await new Player(created.data).connect();
  t.after(() => host.close());

  const joined1 = await post(`/api/rooms/${created.data.code}/join`, { name: 'あおい' });
  assert.equal(joined1.status, 200);
  const p2 = await new Player(joined1.data).connect();
  t.after(() => p2.close());

  const joined2 = await post(`/api/rooms/${created.data.code.toLowerCase()}/join`, { name: 'そら' });
  assert.equal(joined2.status, 200);
  const p3 = await new Player(joined2.data).connect();
  t.after(() => p3.close());

  const players = [host, p2, p3];
  await host.waitFor((s) => s.players.length === 3, '3 players in lobby');

  // Bad token / bad room are rejected
  const badToken = await post('/api/action', {
    code: created.data.code, playerId: created.data.playerId, token: 'wrong-token', action: 'start',
  });
  assert.equal(badToken.status, 401);
  const badRoom = await post('/api/rooms/ZZZZZ/join', { name: 'だれか' });
  assert.equal(badRoom.status, 404);
  // Non-host cannot start
  const nonHostStart = await post('/api/action', {
    code: p2.code, playerId: p2.playerId, token: p2.token, action: 'start',
  });
  assert.equal(nonHostStart.status, 403);

  // Stage 1: start, theme, hints
  await host.act('start');
  for (const p of players) {
    await p.waitFor((s) => s.phase === 'theme' && s.you.hand.length === 1, 'stage 1 deal');
  }
  assert.equal(host.state.themeOptions.length, 2);

  await host.act('chooseTheme', { index: 0 });
  for (const p of players) await p.waitFor((s) => s.phase === 'playing' && !!s.theme, 'playing');

  for (const p of players) {
    await p.act('setHint', { cardId: p.state.you.hand[0].id, hint: `${p.state.you.name}のヒント` });
  }
  await host.waitFor(
    (s) => s.players.every((pl) => pl.hints.length === 1 && pl.hints[0].hint.endsWith('のヒント')),
    'all hints visible',
  );
  // Public player data must not leak hand values
  for (const pl of host.state.players) {
    assert.equal('hand' in pl, false);
    assert.equal('value' in pl, false);
    for (const h of pl.hints) assert.deepEqual(Object.keys(h).sort(), ['cardId', 'hint']);
  }
  // Each player sees only their own card value
  const allValues = players.map((p) => p.state.you.hand[0].value);
  assert.equal(new Set(allValues).size, 3);

  // Play the smallest card: no life lost
  const sorted = players
    .map((p) => ({ owner: p, card: p.state.you.hand[0] }))
    .sort((a, b) => a.card.value - b.card.value);
  await sorted[0].owner.act('playCard', { cardId: sorted[0].card.id });
  await host.waitFor((s) => s.played.length === 1, 'smallest played');
  assert.equal(host.state.lives, 3);
  assert.equal(host.state.discarded.length, 0);

  // Play the largest remaining while the middle card remains: it is discarded, -1 life, stage clears
  await sorted[2].owner.act('playCard', { cardId: sorted[2].card.id });
  await host.waitFor((s) => s.phase === 'stageClear', 'stage 1 clear');
  assert.equal(host.state.lives, 2);
  assert.equal(host.state.discarded.length, 1);
  assert.equal(host.state.discarded[0].value, sorted[1].card.value);

  // Stage 2: 2 cards each, life recovers to 3 (3 players), ascending play clears
  await host.act('nextStage');
  for (const p of players) {
    await p.waitFor((s) => s.phase === 'theme' && s.stage === 2 && s.you.hand.length === 2, 'stage 2 deal');
  }
  assert.equal(host.state.lives, 3);
  await host.act('chooseTheme', { index: 1 });
  for (const p of players) await p.waitFor((s) => s.phase === 'playing', 'stage 2 playing');
  await playAscending(players, host);
  await host.waitFor((s) => s.phase === 'stageClear', 'stage 2 clear');
  assert.equal(host.state.lives, 3);
  assert.equal(host.state.discarded.length, 0);

  // Stage 3: 3 cards each, custom theme, ascending play -> gameClear
  await host.act('nextStage');
  for (const p of players) {
    await p.waitFor((s) => s.phase === 'theme' && s.stage === 3 && s.you.hand.length === 3, 'stage 3 deal');
  }
  await host.act('chooseTheme', { custom: { title: '人気の映画', low: 'あまり人気がない', high: '大ヒット' } });
  for (const p of players) {
    await p.waitFor((s) => s.phase === 'playing' && s.theme.title === '人気の映画', 'stage 3 playing');
  }
  await playAscending(players, host);
  await host.waitFor((s) => s.phase === 'gameClear', 'game clear');
  assert.equal(host.state.played.length, 9);
  assert.equal(host.state.lives, 3);

  // Back to lobby for a rematch
  await host.act('backToLobby');
  await host.waitFor((s) => s.phase === 'lobby' && s.stage === 1 && s.lives === 3, 'back to lobby');
});
