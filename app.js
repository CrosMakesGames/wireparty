/**
 * WireParty shell.
 *
 * One page, three views: join, lobby, game. Nothing redirects. The join screen
 * is two halves; hosting claims a four letter code on the chosen server, and
 * joining looks that code up in the server's shared variables.
 *
 * Everything a table needs lives in one global, "wp:CODE", and the chat rides
 * the wirestring room of the same name.
 */
(function () {
  'use strict';

  var LS = {
    serverId: 'wireparty.server.id',
    name: 'wireparty.name',
    muted: 'wireparty.muted',
    theme: 'wireparty.theme'
  };

  var VERSION = '0.1.0';

  // The workers this build talks to. There is no address box any more: the
  // list is fixed, and na1 only answers its own origin, so it is offered only
  // there and everything else falls through to na2.
  var SERVERS = [
    {
      id: 'na1',
      label: 'na1',
      url: 'https://wirestring-na1.crosbyjh2029.workers.dev',
      onlyOn: 'crosmakesgames.com',
      note: 'crosmakesgames.com only'
    },
    {
      id: 'na2',
      label: 'na2',
      url: 'https://wirestring-na2.posts-wastedbraincells.workers.dev',
      onlyOn: null,
      note: 'open to any page'
    }
  ];

  var appEl = document.getElementById('app');
  var modalRoot = document.getElementById('modal-root');
  var toastRoot = document.getElementById('toast-root');
  var brandSlot = document.getElementById('brand-slot');
  var connEl = document.getElementById('conn');
  var connText = document.getElementById('conn-text');

  var S = {
    url: '',
    servers: [],      // [{ url, name, state }]
    active: 0,
    name: '',
    muted: false,
    server: null,
    code: null,
    key: null,
    gameId: 'pool',
    state: null,
    view: 'join',
    room: null,
    game: null,
    messages: [],
    starting: false
  };

  /* ------------------------------------------------------------------ *
   * small helpers
   * ------------------------------------------------------------------ */

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function esc(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function withTimeout(promise, ms) {
    return Promise.race([
      promise,
      new Promise(function (resolve, reject) {
        setTimeout(function () { reject(new Error('timeout')); }, ms);
      })
    ]);
  }

  function toast(text, ms) {
    var el = document.createElement('div');
    el.className = 'toast';
    el.textContent = text;
    toastRoot.appendChild(el);
    setTimeout(function () {
      el.style.transition = 'opacity .3s';
      el.style.opacity = '0';
      setTimeout(function () { el.remove(); }, 320);
    }, ms || 3200);
  }

  function setConn(tone, label) {
    connEl.dataset.state = tone || '';
    connText.textContent = label || 'Not set up';
  }

  /* ------------------------------------------------------------------ *
   * a server that is busy or out of allowance
   * ------------------------------------------------------------------ */

  // the worker answers a limit with 503 (quota) or 429 (rate limit) and a
  // retry-after header, so the page can say what happened instead of going quiet
  var LIMIT = {};       // server url -> { kind, reason, retryAt, at }
  var TOLD = {};        // server url + kind -> when we last said it out loud

  function serverFor(url) {
    var text = String(url || '');
    for (var i = 0; i < S.servers.length; i += 1) {
      if (text.indexOf(S.servers[i].url) === 0) return S.servers[i];
    }
    return null;
  }

  function inWords(ms) {
    var mins = Math.max(1, Math.round(ms / 60000));
    if (mins < 60) return 'about ' + mins + (mins === 1 ? ' minute' : ' minutes');
    var hours = Math.round(mins / 60);
    return 'about ' + hours + (hours === 1 ? ' hour' : ' hours');
  }

  function limitText(info, entry) {
    var name = (entry && serverLabel(entry)) || 'This server';
    if (info.kind === 'rate_limit') {
      return name + ' is rate limited right now. Nothing is lost; give it a minute and try again.';
    }
    var until = info.retryAt
      ? ' It resets at 00:00 UTC, ' + inWords(Math.max(0, info.retryAt - Date.now())) + ' from now.'
      : '';
    if (info.reason === 'row_writes') {
      return name + ' has used its daily row writes, so no move can be saved there until it resets.' + until;
    }
    if (info.reason === 'row_reads') {
      return name + ' has used its daily row reads, so it cannot serve a game until it resets.' + until;
    }
    if (info.reason === 'storage') {
      return name + ' has run out of database space.' + until;
    }
    return name + ' is out of its daily database allowance.' + until;
  }

  function noteLimited(url, info) {
    var entry = serverFor(url);
    if (!entry) return;
    var was = LIMIT[entry.url];
    LIMIT[entry.url] = {
      kind: info.kind === 'rate_limit' ? 'rate_limit' : 'quota',
      reason: info.reason || '',
      retryAt: info.retryAt || (info.kind === 'rate_limit' ? Date.now() + 60000 : null),
      at: Date.now()
    };
    entry.state = info.kind === 'rate_limit' ? 'busy' : 'quota';
    paintServers();
    showNotice();
    var key = entry.url + ':' + LIMIT[entry.url].kind;
    var now = Date.now();
    // say it once, then leave it on the banner
    if (!TOLD[key] || now - TOLD[key] > 120000) {
      TOLD[key] = now;
      toast(limitText(LIMIT[entry.url], entry), 6000);
    }
    if (S.active === S.servers.indexOf(entry)) {
      setConn(entry.state, entry.state === 'busy' ? 'Rate limited' : 'Out of allowance');
    }
    void was;
  }

  function showNotice() {
    if (!noticeEl) return;
    var entry = S.servers[S.active];
    var info = entry ? LIMIT[entry.url] : null;
    if (!info) {
      noticeEl.hidden = true;
      noticeEl.textContent = '';
      return;
    }
    noticeEl.hidden = false;
    noticeEl.innerHTML =
      '<span class="notice-dot" aria-hidden="true"></span>' +
      '<span class="notice-text">' + esc(limitText(info, entry)) + '</span>' +
      '<button class="notice-btn" type="button" id="notice-retry">Check again</button>' +
      '<button class="notice-btn quiet" type="button" id="notice-hide">Hide</button>';
    var retry = noticeEl.querySelector('#notice-retry');
    if (retry) {
      retry.addEventListener('click', async function () {
        delete LIMIT[entry.url];
        entry.state = '';
        paintServers();
        showNotice();
        await probeAll();
        // a limit tears the connection down, so build a fresh one and rejoin
        if ((S.view === 'lobby' || S.view === 'game') && S.code) {
          try {
            await withTimeout((async function () {
              if (S.room) { try { S.room.leave(); } catch (err) { /* ignore */ } S.room = null; }
              S.server = null;
              await ensureServer();
              await enterRoom(S.code);
            })(), 7000);
            toast('Back on ' + (serverLabel(entry) || 'the server') + '.', 2600);
          } catch (err) {
            toast('That server still is not answering. Reload the page to try again.', 4000);
          }
        }
      });
    }
    var hide = noticeEl.querySelector('#notice-hide');
    if (hide) hide.addEventListener('click', function () { noticeEl.hidden = true; });
  }

  /** Watch every request to a configured server for a limit answer. */
  function watchServers() {
    var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
    if (!nativeFetch) return;
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      return nativeFetch(input, init).then(function (response) {
        if (response.status === 429 || response.status === 503) {
          response.clone().json().then(function (body) {
            if (body && body.error === 'limited') {
              noteLimited(url, body);
            } else if (response.status === 429) {
              // a limit from the edge rather than the worker
              noteLimited(url, { kind: 'rate_limit', reason: '', retryAt: Date.now() + 60000 });
            }
          }).catch(function () {
            if (response.status === 429) {
              noteLimited(url, { kind: 'rate_limit', reason: '', retryAt: Date.now() + 60000 });
            }
          });
        } else if (response.status === 200) {
          var entry = serverFor(url);
          // a good answer means the allowance is back
          if (entry && LIMIT[entry.url]) {
            delete LIMIT[entry.url];
            if (entry.state === 'quota' || entry.state === 'busy') entry.state = 'on';
            paintServers();
            showNotice();
          }
        }
        return response;
      }, function (err) {
        var entry = serverFor(url);
        if (entry) {
          entry.state = 'bad';
          paintServers();
          showNotice();
        }
        throw err;
      });
    };
  }

  function meId() {
    return S.server ? S.server.clientId : null;
  }

  function gameModule(id) {
    return (window.WirePartyGames && window.WirePartyGames[id]) || window.WirePartyGames.pool;
  }

  function cleanName(value) {
    return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 16);
  }

  /* ------------------------------------------------------------------ *
   * settings
   * ------------------------------------------------------------------ */

  /** True when this page is allowed to talk to that worker at all. */
  function usable(entry) {
    if (!entry) return false;
    return !entry.onlyOn || location.hostname === entry.onlyOn;
  }

  function loadSettings() {
    var picked = null;
    try {
      S.name = localStorage.getItem(LS.name) || '';
      S.muted = localStorage.getItem(LS.muted) === '1';
      picked = localStorage.getItem(LS.serverId);
      S.theme = localStorage.getItem(LS.theme) || 'dark';
    } catch (err) { /* private mode */ }
    var list = SERVERS.slice();
    // when the page is served by the worker itself, that worker is the obvious
    // server to talk to. handy while developing, never offered anywhere else
    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
      list = [{ id: 'local', label: 'local', url: location.origin, onlyOn: null, note: 'this machine' }].concat(list);
    }
    S.servers = list.map(function (entry) {
      return { id: entry.id, url: entry.url, label: entry.label, onlyOn: entry.onlyOn, note: entry.note, name: '', state: '' };
    });
    var index = 0;
    for (var i = 0; i < S.servers.length; i += 1) {
      if (S.servers[i].id === picked) index = i;
    }
    // na1 is no good anywhere but its own origin, so everywhere else the page
    // starts on the next server that is
    if (!usable(S.servers[index])) {
      for (var j = 0; j < S.servers.length; j += 1) {
        if (usable(S.servers[j])) { index = j; break; }
      }
    }
    S.active = index;
    S.url = S.servers[index].url;
    window.WIREPARTY_MUTED = S.muted;
    applyTheme();
  }

  function selectServer(index) {
    if (index < 0 || index >= S.servers.length) return;
    if (!usable(S.servers[index])) {
      toast(serverLabel(S.servers[index]) + ' only works on ' + S.servers[index].onlyOn + '.');
      return;
    }
    S.active = index;
    S.url = S.servers[index].url;
    try { localStorage.setItem(LS.serverId, S.servers[index].id); } catch (err) { /* ignore */ }
    setConn(S.servers[index].state === 'on' ? 'on' : S.servers[index].state,
      S.servers[index].name || S.servers[index].state === 'bad' ? (S.servers[index].name || 'Unreachable') : 'Ready');
    paintServers();
    if (S.view === 'join') renderJoin();
  }

  function serverLabel(entry) {
    if (!entry) return '';
    if (entry.name) return entry.name;
    return entry.label || entry.url;
  }

  function wirestringVersion() {
    return (window.wirestring && window.wirestring.version) || 'not loaded';
  }

  /** Ask every configured worker how it is doing, in parallel. */
  async function probeAll() {
    if (!S.servers.length) { setConn('', 'Not set up'); return; }
    S.servers.forEach(function (entry) {
      entry.state = usable(entry) ? 'wait' : '';
    });
    paintServers();
    await Promise.all(S.servers.map(async function (entry) {
      if (!usable(entry)) return;
      try {
        var response = await fetch(entry.url + '/health', { cache: 'no-store' });
        var data = await response.json();
        if (!data.databaseBound) { entry.state = 'bad'; entry.name = 'No database'; return; }
        if (data.originAllowed === false) { entry.state = 'bad'; entry.name = 'Wrong origin'; return; }
        entry.state = LIMIT[entry.url] ? (LIMIT[entry.url].kind === 'rate_limit' ? 'busy' : 'quota') : 'on';
        entry.name = data.server || '';
      } catch (err) {
        entry.state = 'bad';
        entry.name = '';
      }
    }));
    paintServers();
    var active = S.servers[S.active];
    // the default worker is only a default: if it is down or spent and another
    // is fine, the page moves over on its own
    if (active && active.state !== 'on') {
      var good = S.servers.filter(function (e) { return e.state === 'on' && usable(e); })[0];
      if (good) {
        var why = active.state === 'bad' ? 'did not answer'
          : active.state === 'busy' ? 'is rate limited' : 'is out of allowance';
        selectServer(S.servers.indexOf(good));
        toast((serverLabel(active) || 'The first server') + ' ' + why + '. Using ' +
          (serverLabel(good) || 'another server') + '.', 3600);
        return;
      }
    }
    if (!active) { setConn('', 'Not set up'); return; }
    setConn(active.state, active.state === 'on' ? (active.name || 'Ready')
      : active.state === 'wait' ? 'Checking' : 'Unreachable');
  }

  function openSettings() {
    var modal = document.createElement('div');
    modal.className = 'modal';

    var rows = S.servers.map(function (entry, i) {
      var allowed = usable(entry);
      return '<button class="server-row' + (i === S.active ? ' on' : '') + (allowed ? '' : ' off') +
        '" type="button" data-i="' + i + '"' + (allowed ? '' : ' disabled') + '>' +
        '<span class="server-dot" data-state="' + esc(entry.state) + '"></span>' +
        '<span class="server-row-text">' +
          '<span class="server-row-name">' + esc(entry.label) + '</span>' +
          '<span class="server-row-note">' + esc(allowed ? (entry.name || entry.note || '') : entry.note) + '</span>' +
        '</span>' +
        '<span class="server-check" aria-hidden="true"></span>' +
      '</button>';
    }).join('');

    modal.innerHTML =
      '<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="m-title">' +
        '<div class="modal-head">' +
          '<div>' +
            '<h2 class="modal-title" id="m-title">Settings</h2>' +
            '<p class="modal-sub">Selected Server</p>' +
          '</div>' +
          '<button class="icon-btn" type="button" id="m-close" aria-label="Close">' +
            '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>' +
          '</button>' +
        '</div>' +
        '<div class="modal-body">' +
          '<div class="server-rows">' + rows + '</div>' +
          '<div class="status-line" id="m-status"><i></i><span>Not checked yet</span></div>' +
          '<label class="switch-row" for="m-sound">' +
            '<span><span class="switch-title">Sound</span><span class="switch-sub">Clicks, breaks and moves</span></span>' +
            '<input type="checkbox" id="m-sound" class="switch"' + (S.muted ? '' : ' checked') + '>' +
          '</label>' +
          '<div class="modal-meta">' +
            '<div><span>Version</span><b>' + VERSION + '</b></div>' +
            '<div><span>Wirestring version</span><b>' + esc(wirestringVersion()) + '</b></div>' +
          '</div>' +
        '</div>' +
        '<div class="modal-foot">' +
          '<button class="btn btn-ghost" type="button" id="m-test">Test</button>' +
          '<button class="btn btn-primary" type="button" id="m-save">Done</button>' +
        '</div>' +
      '</div>';
    modalRoot.appendChild(modal);

    var status = modal.querySelector('#m-status');
    var sound = modal.querySelector('#m-sound');
    var picked = S.active;

    function close() {
      modal.remove();
      document.removeEventListener('keydown', onKey);
    }

    function onKey(event) {
      if (event.key === 'Escape') close();
    }

    function say(tone, text) {
      status.dataset.tone = tone || '';
      status.querySelector('span').textContent = text;
    }

    modal.querySelectorAll('.server-row').forEach(function (row) {
      row.addEventListener('click', function () {
        picked = parseInt(row.getAttribute('data-i'), 10);
        modal.querySelectorAll('.server-row').forEach(function (other) {
          other.classList.toggle('on', other === row);
        });
      });
    });

    modal.querySelector('#m-close').addEventListener('click', close);
    modal.addEventListener('click', function (event) {
      if (event.target === modal) close();
    });
    document.addEventListener('keydown', onKey);

    modal.querySelector('#m-test').addEventListener('click', async function () {
      var entry = S.servers[picked];
      if (!entry) return;
      say('', 'Checking ' + entry.label + '…');
      try {
        var response = await fetch(entry.url + '/health', { cache: 'no-store' });
        var data = await response.json();
        if (!data.databaseBound) { say('bad', entry.label + ' has no database bound'); return; }
        if (data.originAllowed === false) { say('bad', entry.label + ' refuses this page'); return; }
        say('ok', entry.label + ' ready · ' + (data.server || 'server'));
      } catch (err) {
        say('bad', entry.label + ' did not answer');
      }
    });

    modal.querySelector('#m-save').addEventListener('click', function () {
      S.muted = !sound.checked;
      window.WIREPARTY_MUTED = S.muted;
      try { localStorage.setItem(LS.muted, S.muted ? '1' : '0'); } catch (err) { /* ignore */ }
      if (picked !== S.active) selectServer(picked);
      close();
      if (S.view === 'join') renderJoin();
      probeAll();
    });
  }

  function probe() {
    probeAll();
  }

  /* ------------------------------------------------------------------ *
   * server
   * ------------------------------------------------------------------ */

  /** True when this server looks able to take a game right now. */
  async function answers(entry) {
    try {
      var response = await fetch(entry.url + '/health', { cache: 'no-store' });
      var data = await response.json();
      if (!data.databaseBound) return false;
      // a worker can be locked to other origins; it will refuse this page
      if (data.originAllowed === false) return false;
      entry.name = data.server || '';
      return true;
    } catch (err) {
      return false;
    }
  }

  /**
   * Move to the next server that answers. Called when the chosen one throws,
   * so a dead worker costs a second rather than the page.
   */
  async function failover(from) {
    var order = [];
    for (var i = 1; i < S.servers.length; i += 1) {
      var entry = S.servers[(S.active + i) % S.servers.length];
      if (entry && entry !== from && usable(entry) && order.indexOf(entry) < 0) order.push(entry);
    }
    for (var j = 0; j < order.length; j += 1) {
      var next = order[j];
      if (!(await answers(next))) { next.state = 'bad'; continue; }
      next.state = 'on';
      S.active = S.servers.indexOf(next);
      S.url = next.url;
      try { localStorage.setItem(LS.active, String(S.active)); } catch (err) { /* ignore */ }
      paintServers();
      if (S.view === 'join') renderJoin();
      toast((from ? serverLabel(from) + ' did not answer. ' : '') +
        'Using ' + (serverLabel(next) || 'another server') + '.', 3600);
      return next;
    }
    return null;
  }

  async function ensureServer() {
    if (S.server && S.server.connected) return S.server;
    if (!S.url) throw new Error('Add your server in Settings first.');
    setConn('wait', 'Connecting');
    var client = null;
    for (var attempt = 0; attempt <= S.servers.length; attempt += 1) {
      try {
        client = await openConnection();
        break;
      } catch (err) {
        var from = serverFor(S.url);
        if (from) from.state = 'bad';
        paintServers();
        var next = await failover(from);
        if (!next) throw err;
      }
    }
    if (!client) throw new Error('No server is answering.');
    return client;
  }

  function openConnection() {
    return wirestring.connectWorker(S.url, {
      name: S.name || 'player',
      label: 'home'
    }).then(function (client) {
      S.server = client;

      client.global.on('change', function (event) {
        if (!S.key || event.name !== S.key) return;
        onState(event.value);
      });
      client.on('disconnect', function () { setConn('bad', 'Offline'); });
      client.on('limited', function (info) {
        setConn('bad', 'At its limit');
        toast('This server is out of allowance until ' + new Date(info.retryAt).toLocaleTimeString());
      });
      client.on('send:failed', function () { toast('Message did not reach the server'); });

      setConn('on', client.serverName || 'Connected');
      return client;
    });
  }

  /* ------------------------------------------------------------------ *
   * join screen
   * ------------------------------------------------------------------ */

  function games() {
    return Object.keys(window.WirePartyGames || {}).map(function (id) {
      return window.WirePartyGames[id];
    });
  }

  function serverBarHtml() {
    if (!S.servers.length) {
      return '<div class="server-bar" id="server-bar">' +
        '<span class="server-label">Server</span>' +
        '<button class="server-add" type="button" id="server-add">Add a worker address</button>' +
      '</div>';
    }
    var chips = S.servers.map(function (entry, i) {
      var allowed = usable(entry);
      return '<button class="server-chip' + (i === S.active ? ' on' : '') + (allowed ? '' : ' off') +
        '" type="button" data-i="' + i + '"' + (allowed ? '' : ' disabled') +
        ' title="' + esc(allowed ? entry.url : entry.note) + '">' +
        '<i data-state="' + esc(entry.state) + '"></i>' +
        '<span>' + esc(entry.label) + '</span>' +
      '</button>';
    }).join('');
    return '<div class="server-bar" id="server-bar">' +
      '<span class="server-label">Server</span>' +
      '<div class="server-list" id="server-list">' + chips + '</div>' +
      '<button class="server-add" type="button" id="server-add">Edit</button>' +
    '</div>';
  }

  function paintServers() {
    var bar = document.getElementById('server-bar');
    if (!bar) return;
    S.servers.forEach(function (entry, i) {
      var chip = bar.querySelector('[data-i="' + i + '"]');
      if (!chip) return;
      chip.classList.toggle('on', i === S.active);
      var dot = chip.querySelector('i');
      if (dot) dot.dataset.state = entry.state || '';
      var label = chip.querySelector('span');
      if (label) label.textContent = serverLabel(entry);
    });
  }

  function wireServerBar() {
    var add = document.getElementById('server-add');
    if (add) add.addEventListener('click', openSettings);
    var list = document.getElementById('server-list');
    if (list) {
      list.addEventListener('click', function (event) {
        var chip = event.target.closest('[data-i]');
        if (!chip) return;
        selectServer(parseInt(chip.getAttribute('data-i'), 10));
      });
    }
  }

  /** One dropdown per option a game declares, under the game picker. */
  function optionsHtml(game) {
    var list = (game && game.options) || [];
    return list.map(function (opt) {
      // a number is typed, everything else is picked from a list
      if (opt.input === 'number') {
        return '<div class="field">' +
          '<label for="host-opt-' + esc(opt.id) + '">' + esc(opt.label) + '</label>' +
          '<input class="input" type="number" id="host-opt-' + esc(opt.id) + '" ' +
            'value="' + esc(opt.def) + '" step="1" inputmode="numeric" spellcheck="false"' +
            (opt.min != null ? ' min="' + esc(opt.min) + '"' : '') +
            (opt.max != null ? ' max="' + esc(opt.max) + '"' : '') + '>' +
          (opt.hint ? '<span class="field-hint">' + esc(opt.hint) + '</span>' : '') +
        '</div>';
      }
      var choices = opt.choices.map(function (c) {
        return '<option value="' + esc(c.v) + '"' + (String(c.v) === String(opt.def) ? ' selected' : '') + '>' +
          esc(c.t) + '</option>';
      }).join('');
      return '<div class="field">' +
        '<label for="host-opt-' + esc(opt.id) + '">' + esc(opt.label) + '</label>' +
        '<select class="select" id="host-opt-' + esc(opt.id) + '">' + choices + '</select>' +
      '</div>';
    }).join('');
  }

  function readOptions(game) {
    var out = {};
    ((game && game.options) || []).forEach(function (opt) {
      var el = document.getElementById('host-opt-' + opt.id);
      var raw = el ? el.value : opt.def;
      if (!opt.numeric) { out[opt.id] = raw; return; }
      var value = parseInt(raw, 10);
      if (!isFinite(value)) value = parseInt(opt.def, 10) || 0;
      if (opt.min != null && value < opt.min) value = opt.min;
      if (opt.max != null && value > opt.max) value = opt.max;
      out[opt.id] = value;
    });
    return out;
  }

  function renderJoin() {
    S.view = 'join';
    var list = games();
    var options = list.map(function (game) {
      return '<option value="' + esc(game.id) + '"' + (game.id === S.gameId ? ' selected' : '') + '>' + esc(game.name) + '</option>';
    }).join('');
    var chosen = gameModule(S.gameId);
    var ready = Boolean(S.url);
    var params = new URLSearchParams(location.search);
    var prefill = (params.get('join') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

    appEl.innerHTML =
      '<div class="join">' +
        '<section class="join-side">' +
          '<form class="join-form" id="host-form" autocomplete="off">' +
            '<div class="eyebrow">Host</div>' +
            '<h1 class="join-title">Start a table</h1>' +
            '<p class="join-sub">' + esc(chosen.blurb || '') + '</p>' +
            '<div class="field">' +
              '<label for="host-name">Your name</label>' +
              '<input class="input" id="host-name" maxlength="16" placeholder="Your name" value="' + esc(S.name) + '">' +
            '</div>' +
            '<div class="field">' +
              '<label for="host-game">Game</label>' +
              '<select class="select" id="host-game">' + options + '</select>' +
            '</div>' +
            '<div id="host-options">' + optionsHtml(chosen) + '</div>' +
            '<button class="btn btn-primary" type="submit" id="host-btn"' + (ready ? '' : ' disabled') + '>Host a table</button>' +
            '<p class="hint" id="host-hint">' + (ready ? 'You get a four letter code to share.' : 'Add your server address in Settings to play.') + '</p>' +
          '</form>' +
        '</section>' +
        '<div class="join-rule"></div>' +
        '<section class="join-side">' +
          '<form class="join-form" id="join-form" autocomplete="off">' +
            '<div class="eyebrow">Join</div>' +
            '<h1 class="join-title">Join a table</h1>' +
            '<p class="join-sub">Four letters from whoever is hosting.</p>' +
            '<div class="field">' +
              '<label for="join-name">Your name</label>' +
              '<input class="input" id="join-name" maxlength="16" placeholder="Your name" value="' + esc(S.name) + '">' +
            '</div>' +
            '<div class="field">' +
              '<label for="join-code">Table code</label>' +
              '<input class="input code" id="join-code" maxlength="4" placeholder="----" spellcheck="false" value="' + esc(prefill) + '">' +
            '</div>' +
            '<button class="btn btn-ghost" type="submit" id="join-btn"' + (ready ? '' : ' disabled') + '>Join the table</button>' +
            '<p class="hint" id="join-hint">' + (ready ? 'Same server as the host.' : 'Add your server address in Settings to play.') + '</p>' +
          '</form>' +
        '</section>' +
        serverBarHtml() +
      '</div>';

    wireServerBar();

    var hostName = document.getElementById('host-name');
    var joinName = document.getElementById('join-name');
    var codeInput = document.getElementById('join-code');

    function syncName(from, to) {
      from.addEventListener('input', function () {
        to.value = from.value;
        S.name = cleanName(from.value);
      });
    }
    syncName(hostName, joinName);
    syncName(joinName, hostName);

    codeInput.addEventListener('input', function () {
      var clean = codeInput.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
      if (clean !== codeInput.value) codeInput.value = clean;
    });
    codeInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        document.getElementById('join-form').requestSubmit();
      }
    });

    document.getElementById('host-form').addEventListener('submit', function (event) {
      event.preventDefault();
      hostGame();
    });
    document.getElementById('join-form').addEventListener('submit', function (event) {
      event.preventDefault();
      joinGame(codeInput.value);
    });

    document.getElementById('host-game').addEventListener('change', function (event) {
      S.gameId = event.target.value;
      var game = gameModule(S.gameId);
      var box = document.getElementById('host-options');
      if (box) box.innerHTML = optionsHtml(game);
      var sub = document.querySelector('.join-side .join-sub');
      if (sub) sub.textContent = game.blurb || '';
    });

    if (prefill.length === 4) setTimeout(function () { codeInput.focus(); }, 60);
  }

  function hint(which, text) {
    var el = document.getElementById(which + '-hint');
    if (el) el.textContent = text;
  }

  function busy(which, on, label) {
    var btn = document.getElementById(which + '-btn');
    if (!btn) return;
    btn.disabled = on || !S.url;
    btn.textContent = on ? label : (which === 'host' ? 'Host a table' : 'Join the table');
  }

  /* ------------------------------------------------------------------ *
   * hosting
   * ------------------------------------------------------------------ */

  function randomCode() {
    // no I or O: they read as one and zero on a phone screen
    var letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    var out = '';
    for (var i = 0; i < 4; i += 1) out += letters[Math.floor(Math.random() * letters.length)];
    return out;
  }

  async function claimCode(base) {
    for (var attempt = 0; attempt < 10; attempt += 1) {
      var code = randomCode();
      var key = 'wp:' + code;
      if (wirestring.global.has(key, S.server)) continue;

      base.code = code;
      wirestring.global.newGlobal(key, base, S.server);
      await sleep(420);

      var stored = wirestring.global.getGlobal(key, S.server);
      if (stored && stored.host && stored.host.id === base.host.id) return code;
    }
    throw new Error('Could not find a free code, try again.');
  }

  async function hostGame() {
    var name = cleanName(document.getElementById('host-name').value);
    if (!name) { hint('host', 'Pick a name first.'); return; }
    S.name = name;
    try { localStorage.setItem(LS.name, name); } catch (err) { /* ignore */ }

    busy('host', true, 'Creating table…');
    hint('host', '');
    try {
      await ensureServer();
      var game = gameModule(S.gameId);
      var seat = { id: meId(), name: name };
      var base = {
        v: 2,
        game: S.gameId,
        phase: 'waiting',
        host: seat,
        guest: null,
        players: [seat],
        max: game.seats || 2,
        options: readOptions(game),
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      var code = await claimCode(base);
      S.code = code;
      S.key = 'wp:' + code;
      S.state = base;
      await enterRoom(code);
      renderLobby();
      updateBrand();
    } catch (err) {
      hint('host', err.message || 'Could not reach the server.');
      setConn('bad', 'Unreachable');
    } finally {
      busy('host', false);
    }
  }

  /* ------------------------------------------------------------------ *
   * joining
   * ------------------------------------------------------------------ */

  async function findTable(key) {
    var found = wirestring.global.getGlobal(key, S.server);
    if (found) return found;
    wirestring.global.refresh(S.server);
    for (var i = 0; i < 14; i += 1) {
      await sleep(130);
      found = wirestring.global.getGlobal(key, S.server);
      if (found) return found;
    }
    return null;
  }

  async function joinGame(raw) {
    var code = String(raw || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    var name = cleanName(document.getElementById('join-name').value);
    if (!name) { hint('join', 'Pick a name first.'); return; }
    if (code.length !== 4) { hint('join', 'Codes are four letters.'); return; }
    S.name = name;
    try { localStorage.setItem(LS.name, name); } catch (err) { /* ignore */ }

    busy('join', true, 'Looking…');
    hint('join', '');
    try {
      await ensureServer();
      var key = 'wp:' + code;
      var found = await findTable(key);
      if (!found) throw new Error('No table with that code on this server.');
      if (found.phase === 'closed') throw new Error('That table was closed.');
      var seats = found.players || [];
      var max = found.max || 2;
      var mine = seats.filter(function (p) { return p.id === meId(); })[0];
      if (!mine && seats.length >= max) throw new Error('That table is full.');
      if (found.phase === 'playing' && !mine) throw new Error('That table is mid game.');

      S.code = code;
      S.key = key;
      S.state = found;
      await enterRoom(code);

      var next = clone(found);
      next.players = seats.filter(function (p) { return p.id !== meId(); });
      next.players.push({ id: meId(), name: name });
      if (max <= 2) next.guest = { id: meId(), name: name };
      next.updatedAt = Date.now();
      writeState(next);
      renderLobby();
      updateBrand();
    } catch (err) {
      hint('join', err.message || 'Could not join.');
      setConn('bad', 'Unreachable');
    } finally {
      busy('join', false);
    }
  }

  /* ------------------------------------------------------------------ *
   * room + chat
   * ------------------------------------------------------------------ */

  async function enterRoom(code) {
    if (S.room) {
      try { S.room.leave(); } catch (err) { /* ignore */ }
      S.room = null;
    }
    S.messages = [];
    var room = await S.server.connectRoom('wp:' + code);
    S.room = room;
    room.on('message', function (message) {
      addMessage({
        name: message.name,
        text: message.text,
        mine: message.from && message.from === meId()
      });
    });
    room.on('system', function (event) {
      if (event && event.text) addMessage({ sys: true, text: event.text });
    });
  }

  function chatLogEl() {
    return document.getElementById('chat-log');
  }

  function messageHtml(message) {
    if (message.sys) return '<div class="chat-sys">' + esc(message.text) + '</div>';
    return '<div class="msg' + (message.mine ? ' mine' : '') + '">' +
      '<span class="msg-name">' + esc(message.name) + '</span>' +
      '<span class="msg-text">' + esc(message.text) + '</span>' +
      '</div>';
  }

  function renderMessages() {
    var log = chatLogEl();
    if (!log) return;
    if (!S.messages.length) {
      log.innerHTML = '<div class="chat-empty">Nothing said yet.<br>This is the table chat.</div>';
      return;
    }
    log.innerHTML = S.messages.map(messageHtml).join('');
    log.scrollTop = log.scrollHeight;
  }

  function addMessage(message) {
    S.messages.push(message);
    if (S.messages.length > 200) S.messages.shift();
    var log = chatLogEl();
    if (!log) return;
    var empty = log.querySelector('.chat-empty');
    if (empty) empty.remove();
    log.insertAdjacentHTML('beforeend', messageHtml(message));
    log.scrollTop = log.scrollHeight;
  }

  function wireChat() {
    var form = document.getElementById('chat-form');
    if (!form) return;
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var input = document.getElementById('chat-input');
      var text = input.value.trim().slice(0, 240);
      if (!text || !S.room) return;
      S.room.send(text);
      input.value = '';
    });
  }

  function renderShell(stageHtml) {
    appEl.innerHTML =
      '<div class="room">' +
        '<section class="stage">' + stageHtml + '</section>' +
        '<aside class="chat">' +
          '<div class="chat-head">' +
            '<span class="chat-title">Table chat</span>' +
            '<span class="chat-title" style="font-family:var(--mono);letter-spacing:.14em;color:var(--muted)">' + esc(S.code || '') + '</span>' +
          '</div>' +
          '<div class="chat-log" id="chat-log"></div>' +
          '<form class="chat-form" id="chat-form" autocomplete="off">' +
            '<input class="chat-input" id="chat-input" maxlength="240" placeholder="Say something">' +
            '<button class="chat-send" type="submit" aria-label="Send">' +
              '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12h14M13 6l6 6-6 6"/></svg>' +
            '</button>' +
          '</form>' +
        '</aside>' +
      '</div>';
    renderMessages();
    wireChat();
  }

  function updateBrand() {
    if (S.view === 'join' || !S.code) { brandSlot.innerHTML = ''; return; }
    var game = gameModule(S.gameId);
    brandSlot.innerHTML = '<span>' + esc(game.name) + '</span>' +
      '<span class="code-inline">' + esc(S.code) + '</span>';
  }

  /* ------------------------------------------------------------------ *
   * lobby
   * ------------------------------------------------------------------ */

  function seatHtml(name, tag, empty) {
    if (empty) {
      return '<div class="seat empty"><span class="seat-avatar">·</span><span>Waiting for a player</span><span class="seat-tag">' + tag + '</span></div>';
    }
    return '<div class="seat"><span class="seat-avatar">' + esc(initials(name)) + '</span>' +
      '<span>' + esc(name) + '</span><span class="seat-tag">' + tag + '</span></div>';
  }

  /**
   * navigator.clipboard only exists on https, and a plain http deployment still
   * has to be able to hand someone an invite, so fall back to the old trick.
   */
  function copyText(text) {
    function legacy() {
      try {
        var area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.top = '-1000px';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(area);
        return ok;
      } catch (err) {
        return false;
      }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, legacy);
    }
    return Promise.resolve(legacy());
  }

  function initials(name) {
    var parts = String(name || '?').trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  function renderLobby() {
    var state = S.state;
    if (!state) return;
    lobbySig = [state.phase, (state.players || []).map(function (p) { return p.id + ':' + p.name; }).join(','),
      state.guest && state.guest.id].join('|');
    var game = gameModule(state.game);
    var isHost = state.host.id === meId();
    var max = state.max || game.seats || 2;
    var seated = state.players || (state.guest ? [state.host, state.guest] : [state.host]);
    var big = max > 2;
    var full = seated.length >= max;
    var waitingLine = big
      ? (full ? 'Everyone is here.' : 'Waiting for players · ' + seated.length + ' of ' + max)
      : (state.guest ? 'Both seats filled. Starting the match…'
        : isHost ? 'Waiting for a second player' : 'Waiting for the host');

    S.view = 'lobby';
    renderShell(
      '<div class="lobby">' +
        '<div class="lobby-card">' +
          '<div class="eyebrow">' + esc(game.name) + '</div>' +
          '<h1 class="join-title">' + (isHost ? 'Your table is ready' : 'You are in') + '</h1>' +
          '<p class="join-sub">' + (isHost
            ? (big ? 'Send the code round. Start when enough people are in.'
              : 'Send the code to a friend. The match starts the moment they join.')
            : (big ? 'Sit tight. The host starts the game.' : 'Sit tight. The host breaks first.')) + '</p>' +
          '<div class="code-plate">' +
            '<div class="code-label">Table code</div>' +
            '<div class="code-value">' + esc(S.code) + '</div>' +
          '</div>' +
          '<div class="lobby-line"><span class="dots"><i></i><i></i><i></i></span>' + esc(waitingLine) + '</div>' +
          '<div class="seat-list">' + seatsHtml(seated, max, big) + '</div>' +
          '<div style="display:flex;gap:8px;width:100%">' +
            (isHost && big
              ? '<button class="btn btn-primary" type="button" id="start-btn"' +
                (seated.length >= 2 ? '' : ' disabled') + '>Start</button>'
              : '') +
            '<button class="btn btn-ghost" type="button" id="copy-btn" style="flex:1">Copy invite</button>' +
            '<button class="btn btn-quiet" type="button" id="leave-btn">Leave</button>' +
          '</div>' +
        '</div>' +
      '</div>'
    );
    updateBrand();

    var copy = document.getElementById('copy-btn');
    if (copy) {
      copy.addEventListener('click', function () {
        var link = location.origin + location.pathname + '?join=' + S.code;
        copyText(link).then(function (ok) {
          if (!ok) { toast(link, 8000); return; }
          copy.textContent = 'Copied';
          setTimeout(function () { copy.textContent = 'Copy invite'; }, 1400);
        });
      });
    }
    var leaveBtn = document.getElementById('leave-btn');
    if (leaveBtn) leaveBtn.addEventListener('click', function () { leave(); });
    var startBtn = document.getElementById('start-btn');
    if (startBtn) startBtn.addEventListener('click', function () { startMatch(); });
  }

  /** Seats filled in, then the empty ones. Two seat tables show one gap. */
  function seatsHtml(seated, max, big) {
    var html = seated.map(function (player, i) {
      var tag = i === 0 ? 'Host' : 'Player ' + (i + 1);
      return seatHtml(player.name, tag, false);
    }).join('');
    var gaps = big ? Math.min(max - seated.length, 6) : (seated.length < max ? 1 : 0);
    for (var g = 0; g < gaps; g += 1) html += seatHtml('', '', true);
    if (big && max - seated.length > 6) {
      html += '<div class="seat-more">+' + (max - seated.length - 6) + ' more</div>';
    }
    return html;
  }

  /* ------------------------------------------------------------------ *
   * game
   * ------------------------------------------------------------------ */

  function seatOf(id) {
    if (!S.state) return { id: id, name: 'Player' };
    var list = S.state.players || [];
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].id === id) return list[i];
    }
    if (S.state.host && S.state.host.id === id) return S.state.host;
    if (S.state.guest && S.state.guest.id === id) return S.state.guest;
    return { id: id, name: 'Player' };
  }

  function opponentSeat() {
    if (!S.state) return { id: null, name: 'Opponent' };
    var other = S.state.host.id === meId() ? S.state.guest : S.state.host;
    return other || { id: null, name: 'Opponent' };
  }

  function enterGame() {
    S.view = 'game';
    renderShell('<div class="stage-body" id="game-root" style="flex:1;min-height:0;display:flex"></div>');
    var game = gameModule(S.state.game);
    S.game = game.mount(document.getElementById('game-root'), {
      me: function () { return seatOf(meId()); },
      opponent: opponentSeat,
      seat: seatOf,
      getState: function () { return S.state; },
      setState: writeState,
      toast: toast,
      sound: function (name, arg) { Audio.play(name, arg); },
      code: function () { return S.code; },
      server: function () { return S.server; },
      onExit: function () { leave(); }
    });
    S.game.update(S.state);
    updateBrand();
  }

  /* ------------------------------------------------------------------ *
   * state
   * ------------------------------------------------------------------ */

  function writeState(next) {
    if (!S.server || !S.key) return;
    next.updatedAt = Date.now();
    S.state = next;
    wirestring.global.setGlobal(S.key, next, S.server);
  }

  function startMatch() {
    var state = S.state;
    if (!state || state.phase !== 'waiting' || state.host.id !== meId()) return;
    var game = gameModule(state.game);
    var max = state.max || game.seats || 2;
    var seated = state.players || [];
    if (max > 2 ? seated.length < 2 : !state.guest) return;
    if (S.starting) return;
    S.starting = true;
    var fresh = Object.assign({}, state, { phase: 'playing', startedAt: Date.now() },
      game.newGame(state.host, state.guest || seated[1], state));
    fresh.updatedAt = Date.now();
    writeState(fresh);
    S.starting = false;
  }

  function onState(next) {
    if (!next || typeof next !== 'object' || !next.phase) return;
    if (S.state && next.updatedAt && S.state.updatedAt && next.updatedAt < S.state.updatedAt) return;
    S.state = next;

    if (next.phase === 'closed') {
      toast('The host closed the table.');
      leave(true);
      return;
    }

    if (next.phase === 'waiting') {
      if (S.view !== 'lobby') renderLobby();
      else refreshLobbyBits();
      if ((next.max || 2) <= 2 && next.guest && next.host.id === meId()) startMatch();
      return;
    }

    if (next.phase === 'playing' || next.phase === 'over') {
      if (S.view !== 'game') enterGame();
      else if (S.game) S.game.update(next);
    }
  }

  var lobbySig = '';

  function refreshLobbyBits() {
    // a poll lands every few seconds; only redraw when something actually
    // changed, otherwise the buttons jump under the pointer
    var state = S.state || {};
    var sig = [state.phase, (state.players || []).map(function (p) { return p.id + ':' + p.name; }).join(','),
      state.guest && state.guest.id].join('|');
    if (sig === lobbySig) return;
    lobbySig = sig;
    renderLobby();
  }

  /* ------------------------------------------------------------------ *
   * leaving
   * ------------------------------------------------------------------ */

  function leave(silent) {
    var server = S.server;
    var key = S.key;
    var state = S.state;

    // forget the key first: writing the goodbye below comes straight back
    // through the change handler, and it must not start leaving again
    S.key = null;

    if (!silent && server && key && state) {
      try {
        if (state.host && state.host.id === meId()) {
          var closed = clone(state);
          closed.phase = 'closed';
          closed.updatedAt = Date.now();
          wirestring.global.setGlobal(key, closed, server);
        } else if ((state.players || []).some(function (p) { return p.id === meId(); })) {
          var open = clone(state);
          open.players = (open.players || []).filter(function (p) { return p.id !== meId(); });
          if (open.guest && open.guest.id === meId()) open.guest = null;
          if (open.phase !== 'playing') open.phase = 'waiting';
          open.updatedAt = Date.now();
          wirestring.global.setGlobal(key, open, server);
        }
      } catch (err) { /* the table is gone anyway */ }
    }

    if (S.room) { try { S.room.leave(); } catch (err) { /* ignore */ } }
    if (S.game) { try { S.game.destroy(); } catch (err) { /* ignore */ } }

    S.room = null;
    S.game = null;
    S.server = null;
    S.code = null;
    S.state = null;
    S.messages = [];
    S.view = 'join';

    renderJoin();
    updateBrand();

    if (server) setTimeout(function () { try { server.close(); } catch (err) { /* ignore */ } }, 400);
    if (!silent) probe();
  }

  /* ------------------------------------------------------------------ *
   * boot
   * ------------------------------------------------------------------ */

  // a small read-only window into the shell, handy when wiring a new game
  window.WireParty = {
    state: function () { return S.state; },
    code: function () { return S.code; },
    server: function () { return S.server; },
    version: function () { return VERSION; },
    servers: function () { return S.servers.map(function (e) { return e.url; }); },
    active: function () { return S.active; }
  };

  /* ------------------------------------------------------------------ *
   * sound
   *
   * Everything is made with an oscillator and a noise buffer, so there are no
   * files to download and nothing to fail at load time. One context, created
   * on the first gesture the browser will allow.
   * ------------------------------------------------------------------ */

  var Audio = (function () {
    var ctx = null;
    var noise = null;

    function ready() {
      if (window.WIREPARTY_MUTED) return null;
      if (!ctx) {
        var Ctor = window.AudioContext || window.webkitAudioContext;
        if (!Ctor) return null;
        try { ctx = new Ctor(); } catch (err) { return null; }
      }
      if (ctx.state === 'suspended') { try { ctx.resume(); } catch (err) { /* ignore */ } }
      return ctx;
    }

    function noiseBuffer(c) {
      if (noise) return noise;
      var length = Math.floor(c.sampleRate * 0.5);
      noise = c.createBuffer(1, length, c.sampleRate);
      var data = noise.getChannelData(0);
      for (var i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
      return noise;
    }

    function blip(freq, when, length, gain, type) {
      var c = ready();
      if (!c) return;
      var osc = c.createOscillator();
      var amp = c.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, c.currentTime + when);
      amp.gain.setValueAtTime(0, c.currentTime + when);
      amp.gain.linearRampToValueAtTime(gain, c.currentTime + when + 0.006);
      amp.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + when + length);
      osc.connect(amp);
      amp.connect(c.destination);
      osc.start(c.currentTime + when);
      osc.stop(c.currentTime + when + length + 0.02);
    }

    function hit(when, length, gain, lowpass) {
      var c = ready();
      if (!c) return;
      var src = c.createBufferSource();
      src.buffer = noiseBuffer(c);
      var filter = c.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(lowpass || 2200, c.currentTime + when);
      var amp = c.createGain();
      amp.gain.setValueAtTime(gain, c.currentTime + when);
      amp.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + when + length);
      src.connect(filter);
      filter.connect(amp);
      amp.connect(c.destination);
      src.start(c.currentTime + when);
      src.stop(c.currentTime + when + length + 0.02);
    }

    var kit = {
      click: function () { blip(520, 0, 0.05, 0.06, 'triangle'); },
      tick: function () { blip(760, 0, 0.035, 0.05, 'square'); },
      move: function () { hit(0, 0.06, 0.16, 1400); blip(320, 0, 0.05, 0.05, 'sine'); },
      capture: function () { hit(0, 0.12, 0.26, 2600); blip(180, 0.01, 0.12, 0.09, 'sawtooth'); },
      check: function () { blip(880, 0, 0.1, 0.08, 'triangle'); blip(1180, 0.09, 0.12, 0.07, 'triangle'); },
      break: function () {
        hit(0, 0.34, 0.34, 5200);
        hit(0.04, 0.2, 0.2, 3000);
        blip(90, 0, 0.22, 0.1, 'sine');
      },
      ball: function (speed) {
        var level = Math.min(0.22, 0.05 + Math.abs(speed || 0) * 0.02);
        hit(0, 0.05, level, 3200);
      },
      pocket: function () {
        hit(0, 0.14, 0.2, 900);
        blip(220, 0.02, 0.16, 0.08, 'sine');
      },
      win: function () {
        [523, 659, 784, 1046].forEach(function (f, i) { blip(f, i * 0.09, 0.28, 0.09, 'triangle'); });
      },
      lose: function () {
        [392, 330, 262].forEach(function (f, i) { blip(f, i * 0.12, 0.3, 0.08, 'sine'); });
      },
      draw: function () {
        [440, 440].forEach(function (f, i) { blip(f, i * 0.16, 0.26, 0.07, 'sine'); });
      },
      notify: function () { blip(660, 0, 0.08, 0.06, 'triangle'); blip(880, 0.07, 0.1, 0.05, 'triangle'); },
      send: function () { blip(700, 0, 0.05, 0.05, 'triangle'); }
    };

    kit.play = function (name, arg) {
      var fn = kit[name];
      if (typeof fn !== 'function') return;
      try { fn(arg); } catch (err) { /* a silent game is not a broken game */ }
    };

    return kit;
  })();

  /* ------------------------------------------------------------------ *
   * theme
   * ------------------------------------------------------------------ */

  function applyTheme() {
    var theme = S.theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? 'light' : 'dark');
    var btn = document.getElementById('theme-btn');
    if (btn) {
      btn.setAttribute('aria-label', theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode');
      btn.setAttribute('title', theme === 'light' ? 'Dark mode' : 'Light mode');
      btn.dataset.theme = theme;
    }
  }

  function toggleTheme() {
    S.theme = S.theme === 'light' ? 'dark' : 'light';
    try { localStorage.setItem(LS.theme, S.theme); } catch (err) { /* ignore */ }
    applyTheme();
    Audio.play('click');
  }

  var noticeEl = document.createElement('div');
  noticeEl.id = 'notice';
  noticeEl.className = 'notice';
  noticeEl.hidden = true;
  noticeEl.setAttribute('role', 'status');
  (function () {
    var topbar = document.querySelector('.topbar');
    if (topbar && topbar.parentNode) topbar.parentNode.insertBefore(noticeEl, topbar.nextSibling);
  })();

  watchServers();
  loadSettings();
  renderJoin();
  document.getElementById('settings-btn').addEventListener('click', function () {
    Audio.play('click');
    openSettings();
  });
  connEl.addEventListener('click', openSettings);
  var themeBtn = document.getElementById('theme-btn');
  if (themeBtn) themeBtn.addEventListener('click', toggleTheme);
  // browsers only let a page make noise after it has been touched
  document.addEventListener('pointerdown', function once() {
    document.removeEventListener('pointerdown', once);
    Audio.play('tick');
  });
  if (S.url) probe();
  else setConn('', 'Not set up');
})();
