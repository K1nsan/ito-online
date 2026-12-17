'use strict';

const $ = (id) => document.getElementById(id);
const SESSION_KEY = 'itoOnlineSession';
const NAME_KEY = 'itoOnlineName';

let session = null; // {code, playerId, token, name}
let state = null;
let events = null;
let confirmingCardId = null;
let confirmTimer = null;
const hintDrafts = new Map();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

let toastTimer = null;
function toast(message) {
  const box = $('toast');
  box.textContent = message;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 3200);
}

async function api(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '通信エラーが発生しました');
  return data;
}

async function act(action, extra = {}) {
  if (!session) return;
  try {
    await api('/api/action', { code: session.code, playerId: session.playerId, token: session.token, action, ...extra });
  } catch (err) {
    toast(err.message);
  }
}

function saveSession() {
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(SESSION_KEY);
}

function enterRoom(data, name) {
  session = { code: data.code, playerId: data.playerId, token: data.token, name };
  saveSession();
  history.replaceState(null, '', `?room=${encodeURIComponent(data.code)}`);
  connect();
}

function exitToHome(message) {
  if (events) { events.close(); events = null; }
  session = null;
  state = null;
  saveSession();
  history.replaceState(null, '', location.pathname);
  $('gameScreen').hidden = true;
  $('homeScreen').hidden = false;
  $('roomBadge').hidden = true;
  if (message) $('homeError').textContent = message;
}

function connect() {
  if (events) events.close();
  const qs = new URLSearchParams({ code: session.code, playerId: session.playerId, token: session.token });
  events = new EventSource(`/api/events?${qs}`);
  let gotState = false;
  events.addEventListener('state', (ev) => {
    gotState = true;
    state = JSON.parse(ev.data);
    $('homeScreen').hidden = true;
    $('gameScreen').hidden = false;
    render();
  });
  events.addEventListener('error', () => {
    if (!events) return;
    if (events.readyState === EventSource.CLOSED) {
      exitToHome(gotState ? '部屋から退出しました（またはセッションが切れました）' : 'セッションが切れています。入り直してください');
    } else if (gotState) {
      toast('接続が切れました。再接続しています…');
    }
  });
}

// ---------- rendering ----------

const PHASE_TEXT = {
  lobby: 'ロビー（参加者待ち）',
  theme: 'お題を選んでいます',
  playing: 'プレイ中',
  stageClear: 'ステージクリア！',
  gameClear: '全ステージクリア！',
  gameOver: 'ゲームオーバー',
};

function render() {
  if (!state) return;
  const phase = state.phase;
  const isHost = state.you.isHost;

  $('roomBadge').hidden = false;
  $('roomBadge').textContent = `部屋 ${state.code}`;
  $('stageText').textContent = phase === 'lobby' ? '-' : `${state.stage} / 3`;
  $('livesText').textContent = '♥'.repeat(state.lives) + '♡'.repeat(Math.max(0, 3 - state.lives));
  $('phaseText').textContent = PHASE_TEXT[phase] || phase;

  // Lobby
  $('lobbyPanel').hidden = phase !== 'lobby';
  if (phase === 'lobby') {
    $('lobbyCode').textContent = state.code;
    renderPlayerList($('lobbyPlayers'), { showHints: false, showKick: isHost });
    const startBtn = $('startBtn');
    const enough = state.players.length >= state.minPlayers;
    startBtn.hidden = !isHost;
    startBtn.disabled = !enough;
    $('startHint').textContent = !isHost
      ? 'ホストがゲームを開始するのを待っています'
      : enough
        ? `${state.players.length}人で開始できます（最大${state.maxPlayers}人）`
        : `あと${state.minPlayers - state.players.length}人必要です（${state.minPlayers}〜${state.maxPlayers}人）`;
  }

  // Theme choice
  $('themePanel').hidden = phase !== 'theme';
  if (phase === 'theme') {
    $('themeWaitText').textContent = isHost
      ? 'どちらか選ぶか、自分でお題を作ってください。あなたのカードは下に表示されています。'
      : 'ホストがお題を選んでいます。あなたのカードは下に表示されています。';
    const box = $('themeOptions');
    box.replaceChildren(...state.themeOptions.map((theme, index) => {
      const card = el('button', 'theme-card');
      card.type = 'button';
      card.disabled = !isHost;
      card.append(
        el('div', 't-title', theme.title),
        el('div', 't-ends', `1側：${theme.low}`),
        el('div', 't-ends', `100側：${theme.high}`),
      );
      card.addEventListener('click', () => act('chooseTheme', { index }));
      return card;
    }));
    $('customThemeBox').hidden = !isHost;
  }

  // Theme banner
  const showTheme = !!state.theme && phase !== 'lobby';
  $('themeBanner').hidden = !showTheme;
  if (showTheme) {
    $('themeTitle').textContent = state.theme.title;
    $('themeLow').textContent = state.theme.low;
    $('themeHigh').textContent = state.theme.high;
  }

  // Board
  const showBoard = ['playing', 'stageClear', 'gameClear', 'gameOver'].includes(phase);
  $('boardPanel').hidden = !showBoard;
  if (showBoard) {
    $('playedCards').replaceChildren(
      ...(state.played.length
        ? state.played.map(boardCard)
        : [el('span', 'empty-note', 'まだカードは出ていません。小さいと思う人から出しましょう。')]),
    );
    $('discardedBox').hidden = state.discarded.length === 0;
    $('discardedCards').replaceChildren(...state.discarded.map(boardCard));
  }

  // Result
  const isResult = ['stageClear', 'gameClear', 'gameOver'].includes(phase);
  $('resultPanel').hidden = !isResult;
  if (isResult) {
    const titles = {
      stageClear: `ステージ${state.stage}クリア！`,
      gameClear: '全ステージクリア！みんなの勝ち 🎉',
      gameOver: 'ゲームオーバー…',
    };
    $('resultTitle').textContent = titles[phase];
    $('resultText').textContent = phase === 'stageClear'
      ? `残りライフ ${state.lives}。次のステージは1人${state.stage + 1}枚です。${state.players.length > 2 ? 'ライフが1回復します（最大3）。' : ''}`
      : phase === 'gameClear'
        ? `残りライフ ${state.lives} でクリアしました。お見事！`
        : 'ライフがなくなりました。ロビーに戻ってもう一度挑戦しましょう。';
    $('nextStageBtn').hidden = !(phase === 'stageClear' && isHost);
    $('backToLobbyBtn').hidden = !isHost;
    if (!isHost) $('resultText').textContent += ' ホストの操作を待っています。';
  }

  // Hand
  const showHand = phase === 'theme' || phase === 'playing';
  $('handPanel').hidden = !showHand;
  if (showHand) renderHand(phase);

  // Players & hints
  $('playersPanel').hidden = phase === 'lobby';
  if (phase !== 'lobby') renderPlayerList($('playersList'), { showHints: true, showKick: isHost });

  renderChat();
}

function boardCard(card) {
  const node = el('div', 'played-card');
  node.append(
    el('div', 'num', String(card.value)),
    el('div', 'who', card.name),
  );
  if (card.hint) node.append(el('div', 'phint', card.hint));
  return node;
}

function renderPlayerList(list, { showHints, showKick }) {
  list.replaceChildren(...state.players.map((player) => {
    const li = el('li');
    const dot = el('span', `dot${player.connected ? ' on' : ''}`);
    dot.title = player.connected ? '接続中' : '切断中';
    li.append(dot, el('span', 'pname', player.name));
    if (player.isHost) li.append(el('span', 'tag host', 'ホスト'));
    if (player.id === state.you.id) li.append(el('span', 'tag you', 'あなた'));
    if (showHints) {
      li.append(el('span', 'hand-count', `手札 ${player.handCount}枚`));
      if (player.hints.length) {
        const hints = el('div', 'phints');
        for (const h of player.hints) {
          hints.append(el('span', `hint-chip${h.hint ? '' : ' empty'}`, h.hint || 'ヒント待ち…'));
        }
        li.append(hints);
      }
    }
    if (showKick && player.id !== state.you.id) {
      const kick = el('button', 'btn small ghost kick-btn', '外す');
      kick.type = 'button';
      kick.addEventListener('click', () => {
        if (confirm(`${player.name} を部屋から外しますか？`)) act('kick', { playerId: player.id });
      });
      li.append(kick);
    }
    return li;
  }));
}

function renderHand(phase) {
  const active = document.activeElement;
  const focusedCardId = active && active.dataset ? active.dataset.hintFor : null;
  const selection = focusedCardId ? [active.selectionStart, active.selectionEnd] : null;

  const box = $('handCards');
  if (state.you.hand.length === 0) {
    box.replaceChildren(el('p', 'muted', '手札はもうありません。みんなのカードを見守りましょう。'));
    return;
  }
  box.replaceChildren(...state.you.hand.map((card) => {
    const node = el('div', 'hand-card');
    const num = el('div', 'num');
    num.append(el('small', null, 'YOUR NUMBER'), document.createTextNode(String(card.value)));

    const input = el('input');
    input.maxLength = 60;
    input.placeholder = phase === 'playing' ? 'たとえを書く（例：コンビニのおにぎり）' : 'お題が決まったら書けます';
    input.value = hintDrafts.has(card.id) ? hintDrafts.get(card.id) : card.hint;
    input.disabled = phase !== 'playing';
    input.dataset.hintFor = card.id;
    input.setAttribute('aria-label', `数字${card.value}のヒント`);
    input.addEventListener('input', () => hintDrafts.set(card.id, input.value));
    const share = () => {
      hintDrafts.delete(card.id);
      act('setHint', { cardId: card.id, hint: input.value });
    };
    input.addEventListener('change', share);
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); share(); input.blur(); } });

    const shareBtn = el('button', 'btn small ghost', 'ヒントを共有');
    shareBtn.type = 'button';
    shareBtn.disabled = phase !== 'playing';
    shareBtn.addEventListener('click', share);

    const confirming = confirmingCardId === card.id;
    const playBtn = el('button', `btn primary${confirming ? ' confirm' : ''}`,
      confirming ? '本当に出す？もう一度タップ' : 'このカードを出す');
    playBtn.type = 'button';
    playBtn.disabled = phase !== 'playing';
    playBtn.addEventListener('click', () => {
      if (confirmingCardId !== card.id) {
        confirmingCardId = card.id;
        clearTimeout(confirmTimer);
        confirmTimer = setTimeout(() => { confirmingCardId = null; render(); }, 4000);
        render();
        return;
      }
      clearTimeout(confirmTimer);
      confirmingCardId = null;
      act('playCard', { cardId: card.id });
    });

    node.append(num, input, shareBtn, playBtn);
    return node;
  }));

  if (focusedCardId) {
    const next = box.querySelector(`input[data-hint-for="${CSS.escape(focusedCardId)}"]`);
    if (next && !next.disabled) {
      next.focus();
      try { next.setSelectionRange(selection[0], selection[1]); } catch { /* ignore */ }
    }
  }
}

function renderChat() {
  const log = $('chatLog');
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  log.replaceChildren(...state.chat.map((msg) => {
    if (msg.system) return el('div', 'msg system', msg.text);
    const node = el('div', 'msg');
    node.append(el('span', 'who', msg.name), document.createTextNode(msg.text));
    return node;
  }));
  if (nearBottom) log.scrollTop = log.scrollHeight;
}

// ---------- wiring ----------

function playerName() {
  const name = $('nameInput').value.trim().slice(0, 12);
  if (name) localStorage.setItem(NAME_KEY, name);
  return name;
}

async function createRoom() {
  $('homeError').textContent = '';
  $('createBtn').disabled = true;
  try {
    const name = playerName();
    const data = await api('/api/rooms', { name });
    enterRoom(data, name);
  } catch (err) {
    $('homeError').textContent = err.message;
  } finally {
    $('createBtn').disabled = false;
  }
}

async function joinRoom() {
  $('homeError').textContent = '';
  const code = $('codeInput').value.trim().toUpperCase();
  if (!code) { $('homeError').textContent = '部屋コードを入力してください'; return; }
  $('joinBtn').disabled = true;
  try {
    const name = playerName();
    const data = await api(`/api/rooms/${encodeURIComponent(code)}/join`, { name });
    enterRoom(data, name);
  } catch (err) {
    $('homeError').textContent = err.message;
  } finally {
    $('joinBtn').disabled = false;
  }
}

$('createBtn').addEventListener('click', createRoom);
$('joinBtn').addEventListener('click', joinRoom);
$('codeInput').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') joinRoom(); });
$('nameInput').addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter') return;
  if ($('codeInput').value.trim()) joinRoom(); else createRoom();
});

$('startBtn').addEventListener('click', () => act('start'));
$('rerollBtn').addEventListener('click', () => act('rerollThemes'));
$('customThemeBtn').addEventListener('click', () => {
  const title = $('customTitle').value.trim();
  if (!title) { toast('お題を入力してください'); return; }
  act('chooseTheme', { custom: { title, low: $('customLow').value.trim(), high: $('customHigh').value.trim() } });
});
$('nextStageBtn').addEventListener('click', () => act('nextStage'));
$('backToLobbyBtn').addEventListener('click', () => act('backToLobby'));

$('copyLinkBtn').addEventListener('click', async () => {
  const link = `${location.origin}${location.pathname}?room=${encodeURIComponent(state ? state.code : session.code)}`;
  try {
    await navigator.clipboard.writeText(link);
    toast('招待リンクをコピーしました');
  } catch {
    prompt('このリンクを友達に送ってください', link);
  }
});

$('leaveBtn').addEventListener('click', async () => {
  if (!confirm('部屋から退出しますか？')) return;
  const leaving = session;
  exitToHome('');
  if (leaving) {
    try {
      await api('/api/action', { code: leaving.code, playerId: leaving.playerId, token: leaving.token, action: 'leave' });
    } catch { /* already gone */ }
  }
});

$('chatForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const text = $('chatInput').value.trim();
  if (!text) return;
  $('chatInput').value = '';
  act('chat', { text });
});

// ---------- init ----------

(function init() {
  const savedName = localStorage.getItem(NAME_KEY);
  if (savedName) $('nameInput').value = savedName;
  const roomParam = new URLSearchParams(location.search).get('room');
  if (roomParam) $('codeInput').value = roomParam.toUpperCase().slice(0, 5);

  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    if (saved && saved.code && saved.playerId && saved.token) {
      // An invite link for a different room wins over the saved session.
      if (!roomParam || roomParam.toUpperCase() === saved.code) {
        session = saved;
        connect();
        return;
      }
    }
  } catch { /* ignore broken storage */ }
  $('nameInput').focus();
})();
