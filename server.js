'use strict';

/*
 * ito online (unofficial, for private play with friends)
 * Zero-dependency Node.js server: HTTP actions + Server-Sent Events.
 * Rooms live in memory, so restarting the server clears all rooms.
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = process.env.PORT === undefined ? 3000 : Number(process.env.PORT);
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_PLAYERS = 10;
const MIN_PLAYERS = 2;
const ROOM_TTL_MS = 6 * 60 * 60 * 1000;

// Original themes written for this app: [title, low end (1), high end (100)]
const THEMES = [
  ['コンビニで買いたいもの', 'あまり買わない', 'つい毎回買ってしまう'],
  ['休日に行きたい場所', 'あまり行きたくない', '今すぐ行きたい'],
  ['人気がありそうな食べ物', 'あまり人気がなさそう', 'みんな大好き'],
  ['強い動物', 'とても弱い', '最強クラス'],
  ['速い乗り物', 'とても遅い', 'めちゃくちゃ速い'],
  ['高い買い物', '安い', 'とても高い'],
  ['怖いもの', '全然怖くない', '震えるほど怖い'],
  ['嬉しいプレゼント', '微妙かも', '最高に嬉しい'],
  ['忙しい職業', 'のんびり', '超多忙'],
  ['暑い場所', '涼しい', '灼熱'],
  ['寒い場所', '暖かい', '極寒'],
  ['大きい建物', '小さい', '圧倒的に大きい'],
  ['重いもの', '軽い', '持ち上がらないほど重い'],
  ['うるさい音', '静か', '耳が痛いほどうるさい'],
  ['甘い食べ物', '甘くない', '激甘'],
  ['辛い食べ物', '全然辛くない', '火を噴く辛さ'],
  ['有名な観光地', 'あまり知られていない', '世界的に有名'],
  ['便利な家電', 'あまり使わない', 'ないと困る'],
  ['疲れる運動', '楽ちん', 'へとへとになる'],
  ['眠くなるもの', '目が覚める', '即寝落ち'],
  ['テンションが上がる曲の場面', '落ち着く', '大盛り上がり'],
  ['雨の日にしたいこと', 'あまりしたくない', '雨の日こそ最高'],
  ['夏に食べたいもの', '夏には重い', '夏の定番'],
  ['冬に食べたいもの', '冬には合わない', '冬の定番'],
  ['旅行に持っていきたいもの', 'なくても平気', '絶対に必要'],
  ['無人島に持っていきたいもの', '役に立たなさそう', '命綱レベル'],
  ['モテそうな趣味', 'あまりモテなさそう', 'モテモテ'],
  ['頭が良さそうなイメージのもの', 'そうでもない', '天才の象徴'],
  ['お金持ちが持っていそうなもの', '庶民的', '大富豪の象徴'],
  ['子どもが喜ぶもの', 'あまり喜ばない', '大歓声'],
  ['大人っぽい飲み物', '子ども向け', '大人の味'],
  ['懐かしいもの', '最近のもの', '昭和の香り'],
  ['未来っぽいもの', '昔ながら', 'SFの世界'],
  ['かわいい動物', 'かわいくない', '悶絶級にかわいい'],
  ['かっこいい職業', '地味', '憧れの的'],
  ['危険なスポーツ', '安全', '命がけ'],
  ['難しい楽器', '簡単', '達人レベル'],
  ['長く続く趣味', 'すぐ飽きる', '一生もの'],
  ['朝にしたいこと', '朝は無理', '最高の朝'],
  ['夜更かしの理由', 'すぐ寝る', '朝まで起きてしまう'],
  ['行列ができそうなお店', '空いていそう', '大行列必至'],
  ['写真映えする場所', '映えない', 'SNSでバズる'],
  ['癒されるもの', '癒されない', '極上の癒し'],
  ['ストレスがたまる場面', '平和', '爆発寸前'],
  ['集中できそうな場所', '気が散る', '完全没入'],
  ['忘れ物しそうなもの', '忘れない', '毎回忘れる'],
  ['部屋に置きたいもの', '置きたくない', '部屋の主役'],
  ['長距離移動で欲しいもの', 'いらない', 'ないとつらい'],
  ['キャンプで役立つもの', '役立たない', 'キャンプの必需品'],
  ['海でやりたいこと', '海じゃなくてもいい', '海ならでは'],
  ['山でやりたいこと', '山じゃなくてもいい', '山ならでは'],
  ['学校の思い出', '地味な思い出', '伝説級の思い出'],
  ['部活のきつさ', 'ゆるい', '地獄の練習'],
  ['試験の難しさ', '簡単', '難関中の難関'],
  ['仕事で嬉しい瞬間', '普通', '最高の瞬間'],
  ['家事の大変さ', '楽ちん', '重労働'],
  ['料理の難しさ', '誰でも作れる', 'プロの技'],
  ['おいしい朝ごはん', '微妙', '最高の朝ごはん'],
  ['夜食に食べたいもの', '夜は重い', '誘惑に勝てない'],
  ['お酒に合いそうなおつまみ', '合わない', '相性抜群'],
  ['映画館で観たいジャンル', '家で十分', '大画面で観たい'],
  ['本の分厚さ', '薄い', '辞書レベル'],
  ['ゲームの難しさ', '誰でもクリア', '心が折れる'],
  ['ボードゲームの盛り上がり', '静か', '大騒ぎ'],
  ['カラオケで盛り上がる曲', 'しっとり', '全員で大合唱'],
  ['ダンスの難しさ', '簡単な振り付け', 'プロ級'],
  ['ファッションのおしゃれ度', '部屋着レベル', 'ランウェイ級'],
  ['髪型の個性', '無難', '強烈なインパクト'],
  ['香りの強さ', 'ほぼ無臭', '部屋中に広がる'],
  ['花の華やかさ', '地味', '主役級の華やかさ'],
  ['星空のきれいな場所', '見えない', '天の川が見える'],
  ['温泉の気持ちよさ', '普通のお風呂', '天国'],
  ['遊園地のアトラクションの怖さ', '穏やか', '絶叫必至'],
  ['宝くじが当たったらしたいこと', '地味', '夢の大豪遊'],
];

const rooms = new Map();

function id() {
  return crypto.randomBytes(9).toString('hex');
}

function token() {
  return crypto.randomBytes(24).toString('hex');
}

function roomCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 5 }, () => chars[crypto.randomInt(chars.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function cleanText(value, max) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function makePlayer(name) {
  return {
    id: id(),
    token: token(),
    name: cleanText(name, 12) || 'プレイヤー',
    hand: [],
    clients: new Set(),
    hostTimer: null,
  };
}

function makeRoom(hostName) {
  const host = makePlayer(hostName);
  const room = {
    code: roomCode(),
    hostId: host.id,
    players: [host],
    phase: 'lobby', // lobby | theme | playing | stageClear | gameClear | gameOver
    stage: 1,
    lives: 3,
    theme: null,
    themeOptions: [],
    played: [],
    discarded: [],
    chat: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  rooms.set(room.code, room);
  systemChat(room, `${host.name} が部屋を作りました`);
  return { room, player: host };
}

function systemChat(room, text) {
  room.chat.push({ id: id(), name: null, text, ts: Date.now(), system: true });
  room.chat = room.chat.slice(-100);
}

function publicState(room, me) {
  return {
    code: room.code,
    phase: room.phase,
    stage: room.stage,
    lives: room.lives,
    theme: room.theme,
    themeOptions: room.themeOptions,
    hostId: room.hostId,
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
    played: room.played,
    discarded: room.discarded,
    chat: room.chat,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      connected: p.clients.size > 0,
      isHost: p.id === room.hostId,
      handCount: p.hand.length,
      hints: p.hand.map((c) => ({ cardId: c.id, hint: c.hint })),
    })),
    you: {
      id: me.id,
      name: me.name,
      isHost: me.id === room.hostId,
      hand: me.hand.map((c) => ({ id: c.id, value: c.value, hint: c.hint })),
    },
  };
}

function broadcast(room) {
  room.updatedAt = Date.now();
  for (const player of room.players) {
    if (player.clients.size === 0) continue;
    const payload = `event: state\ndata: ${JSON.stringify(publicState(room, player))}\n\n`;
    for (const res of player.clients) {
      try { res.write(payload); } catch { /* client gone */ }
    }
  }
}

function deal(room) {
  const deck = shuffle(Array.from({ length: 100 }, (_, i) => i + 1));
  let cursor = 0;
  for (const player of room.players) {
    player.hand = deck
      .slice(cursor, cursor + room.stage)
      .sort((a, b) => a - b)
      .map((value) => ({ id: id(), value, hint: '' }));
    cursor += room.stage;
  }
  room.played = [];
  room.discarded = [];
  room.theme = null;
  room.themeOptions = shuffle(THEMES).slice(0, 2).map(([title, low, high]) => ({ title, low, high }));
  room.phase = 'theme';
}

function startGame(room) {
  room.stage = 1;
  room.lives = 3;
  deal(room);
  systemChat(room, 'ゲームスタート！ホストがお題を選んでください');
}

function checkStageEnd(room) {
  const remaining = room.players.reduce((n, p) => n + p.hand.length, 0);
  if (room.lives <= 0) {
    room.lives = 0;
    room.phase = 'gameOver';
    systemChat(room, 'ライフがなくなりました…ゲームオーバー');
    return;
  }
  if (remaining > 0) return;
  if (room.stage >= 3) {
    room.phase = 'gameClear';
    systemChat(room, '全ステージクリア！みんなの勝ちです🎉');
  } else {
    room.phase = 'stageClear';
    systemChat(room, `ステージ${room.stage}クリア！`);
  }
}

function playCard(room, player, cardId) {
  const index = player.hand.findIndex((c) => c.id === cardId);
  if (index === -1) throw httpError(400, 'そのカードは手札にありません');
  const [card] = player.hand.splice(index, 1);
  room.played.push({
    id: card.id, playerId: player.id, name: player.name, value: card.value, hint: card.hint,
  });

  // Any smaller card still in someone's hand can no longer be played:
  // it is set aside and the team loses one life per such card.
  const smaller = [];
  for (const p of room.players) {
    p.hand = p.hand.filter((c) => {
      if (c.value < card.value) {
        smaller.push({ id: c.id, playerId: p.id, name: p.name, value: c.value, hint: c.hint });
        return false;
      }
      return true;
    });
  }
  if (smaller.length > 0) {
    room.discarded.push(...smaller.sort((a, b) => a.value - b.value));
    room.lives -= smaller.length;
    const list = smaller.map((c) => `${c.name}の${c.value}`).join('、');
    systemChat(room, `ストップ！${list} が出せなくなり、ライフが${smaller.length}減りました`);
  } else {
    systemChat(room, `${player.name} が ${card.value} を出しました`);
  }
  checkStageEnd(room);
}

function removePlayer(room, player, reason) {
  room.players = room.players.filter((p) => p.id !== player.id);
  for (const res of player.clients) {
    try { res.end(); } catch { /* ignore */ }
  }
  if (room.players.length === 0) {
    rooms.delete(room.code);
    return;
  }
  if (room.hostId === player.id) {
    const next = room.players.find((p) => p.clients.size > 0) || room.players[0];
    room.hostId = next.id;
    systemChat(room, `${next.name} が新しいホストになりました`);
  }
  systemChat(room, `${player.name} が${reason}`);
  if (room.phase === 'playing') checkStageEnd(room);
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function requireHost(room, player) {
  if (room.hostId !== player.id) throw httpError(403, 'ホストだけができる操作です');
}

function handleAction(room, player, body) {
  const action = body.action;
  switch (action) {
    case 'start': {
      requireHost(room, player);
      if (room.phase !== 'lobby') throw httpError(400, 'すでにゲームが始まっています');
      if (room.players.length < MIN_PLAYERS) throw httpError(400, `${MIN_PLAYERS}人以上で開始できます`);
      startGame(room);
      break;
    }
    case 'chooseTheme': {
      requireHost(room, player);
      if (room.phase !== 'theme') throw httpError(400, '今はお題を選ぶタイミングではありません');
      let theme;
      if (body.custom) {
        const title = cleanText(body.custom.title, 60);
        if (!title) throw httpError(400, 'お題を入力してください');
        theme = {
          title,
          low: cleanText(body.custom.low, 30) || '1に近い',
          high: cleanText(body.custom.high, 30) || '100に近い',
        };
      } else {
        theme = room.themeOptions[Number(body.index)];
        if (!theme) throw httpError(400, 'お題が見つかりません');
      }
      room.theme = theme;
      room.themeOptions = [];
      room.phase = 'playing';
      systemChat(room, `お題は「${theme.title}」です。数字を言わずにたとえてください`);
      break;
    }
    case 'rerollThemes': {
      requireHost(room, player);
      if (room.phase !== 'theme') throw httpError(400, '今はお題を変えられません');
      room.themeOptions = shuffle(THEMES).slice(0, 2).map(([title, low, high]) => ({ title, low, high }));
      break;
    }
    case 'setHint': {
      if (room.phase !== 'playing') throw httpError(400, '今はヒントを書けません');
      const card = player.hand.find((c) => c.id === body.cardId);
      if (!card) throw httpError(400, 'そのカードは手札にありません');
      card.hint = cleanText(body.hint, 60);
      break;
    }
    case 'playCard': {
      if (room.phase !== 'playing') throw httpError(400, '今はカードを出せません');
      playCard(room, player, body.cardId);
      break;
    }
    case 'chat': {
      const text = cleanText(body.text, 200);
      if (!text) throw httpError(400, 'メッセージを入力してください');
      room.chat.push({ id: id(), name: player.name, text, ts: Date.now(), system: false });
      room.chat = room.chat.slice(-100);
      break;
    }
    case 'nextStage': {
      requireHost(room, player);
      if (room.phase !== 'stageClear') throw httpError(400, 'まだ次のステージに進めません');
      if (room.players.length > 2) room.lives = Math.min(3, room.lives + 1);
      room.stage += 1;
      deal(room);
      systemChat(room, `ステージ${room.stage}開始！1人${room.stage}枚です`);
      break;
    }
    case 'backToLobby': {
      requireHost(room, player);
      room.phase = 'lobby';
      room.stage = 1;
      room.lives = 3;
      room.theme = null;
      room.themeOptions = [];
      room.played = [];
      room.discarded = [];
      for (const p of room.players) p.hand = [];
      systemChat(room, 'ロビーに戻りました');
      break;
    }
    case 'kick': {
      requireHost(room, player);
      const target = room.players.find((p) => p.id === body.playerId);
      if (!target || target.id === player.id) throw httpError(400, 'そのプレイヤーは外せません');
      removePlayer(room, target, 'ホストにより外されました');
      break;
    }
    case 'leave': {
      removePlayer(room, player, '退出しました');
      return; // room may be gone; nothing to broadcast to the leaver
    }
    default:
      throw httpError(400, '不明な操作です');
  }
  if (rooms.has(room.code)) broadcast(room);
}

// ---------- HTTP layer ----------

function sendJson(res, status, obj) {
  const data = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 64 * 1024) {
        reject(httpError(413, 'リクエストが大きすぎます'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(httpError(400, 'JSONの形式が正しくありません'));
      }
    });
    req.on('error', reject);
  });
}

function auth(room, playerId, playerToken) {
  const player = room.players.find((p) => p.id === playerId);
  if (!player || player.token !== playerToken) throw httpError(401, 'セッションが切れています。入り直してください');
  return player;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = path.join(PUBLIC_DIR, rel);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      // SPA fallback
      fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (err2, index) => {
        if (err2) { res.writeHead(404); res.end('Not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME['.html'] });
        res.end(index);
      });
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname === '/healthz') {
      sendJson(res, 200, { ok: true, rooms: rooms.size });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/rooms') {
      const body = await readBody(req);
      const { room, player } = makeRoom(body.name);
      sendJson(res, 201, { code: room.code, playerId: player.id, token: player.token });
      return;
    }

    const joinMatch = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)\/join$/);
    if (req.method === 'POST' && joinMatch) {
      const room = rooms.get(joinMatch[1].toUpperCase());
      if (!room) throw httpError(404, 'その部屋コードの部屋が見つかりません');
      if (room.phase !== 'lobby') throw httpError(400, 'ゲームが始まっているため途中参加できません');
      if (room.players.length >= MAX_PLAYERS) throw httpError(400, `満員です（最大${MAX_PLAYERS}人）`);
      const body = await readBody(req);
      const player = makePlayer(body.name);
      room.players.push(player);
      systemChat(room, `${player.name} が参加しました`);
      broadcast(room);
      sendJson(res, 200, { code: room.code, playerId: player.id, token: player.token });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/action') {
      const body = await readBody(req);
      const room = rooms.get(String(body.code || '').toUpperCase());
      if (!room) throw httpError(404, '部屋が見つかりません');
      const player = auth(room, body.playerId, body.token);
      handleAction(room, player, body);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/events') {
      const room = rooms.get(String(url.searchParams.get('code') || '').toUpperCase());
      if (!room) throw httpError(404, '部屋が見つかりません');
      const player = auth(room, url.searchParams.get('playerId'), url.searchParams.get('token'));
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write('retry: 2000\n\n');
      player.clients.add(res);
      if (player.hostTimer) { clearTimeout(player.hostTimer); player.hostTimer = null; }
      res.write(`event: state\ndata: ${JSON.stringify(publicState(room, player))}\n\n`);
      broadcast(room); // let others see this player as connected

      const heartbeat = setInterval(() => {
        try { res.write(': ping\n\n'); } catch { /* ignore */ }
      }, 25000);

      req.on('close', () => {
        clearInterval(heartbeat);
        player.clients.delete(res);
        if (!rooms.has(room.code)) return;
        // If the host stays disconnected, hand the host role to someone else.
        if (player.clients.size === 0 && room.hostId === player.id && room.players.length > 1) {
          player.hostTimer = setTimeout(() => {
            if (player.clients.size > 0 || !rooms.has(room.code)) return;
            const next = room.players.find((p) => p.id !== player.id && p.clients.size > 0);
            if (next) {
              room.hostId = next.id;
              systemChat(room, `ホストが切断したため、${next.name} が新しいホストになりました`);
              broadcast(room);
            }
          }, 15000);
        }
        broadcast(room);
      });
      return;
    }

    if (req.method === 'GET') {
      serveStatic(req, res, url.pathname);
      return;
    }

    res.writeHead(405); res.end('Method Not Allowed');
  } catch (err) {
    sendJson(res, err.status || 500, { error: err.message || 'サーバーエラー' });
  }
});

// Drop rooms nobody has touched for a while.
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const anyoneConnected = room.players.some((p) => p.clients.size > 0);
    if (!anyoneConnected && now - room.updatedAt > ROOM_TTL_MS) rooms.delete(code);
  }
}, 10 * 60 * 1000).unref();

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`ito online listening on http://localhost:${server.address().port}`);
  });
}

module.exports = { server, rooms, THEMES };
