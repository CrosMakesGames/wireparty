/**
 * Telephone: everyone starts a line, then it goes round the room. Text becomes
 * a drawing, the drawing becomes a description, and so on. Two modes: default
 * (start from a prompt) and story (start from the first line of a story).
 *
 * Storage, which is the whole cost question:
 *   one global for the table state   wp:CODE          (small, changes per round)
 *   one global per player per round  wp:CODE-s{r}-{i} (written once, never again)
 * A step is only ever written by the one player whose turn it is, so nothing
 * races, and the worker broadcasts each write, which means every player already
 * has the data locally by the time they need it. Drawings go over the wire as
 * base64 deltas: about a kilobyte, once, instead of a live canvas.
 */
(function () {
  'use strict';

  var api = null;
  var root = null;
  var state = null;
  var ticker = null;

  var COLORS = ['#101418', '#e5484d', '#f5a524', '#3fb950', '#3b82f6', '#a855f7'];
  var WIDTHS = [3, 6, 12];
  var MAX_ROUNDS = 8;
  var MAX_TEXT = 140;
  var MAX_POINTS = 900;

  var local = {
    round: 0,
    chain: -1,
    submitted: false,
    strokes: [],
    current: null,
    color: 0,
    width: 1,
    canvas: null,
    ctx: null,
    revealing: null,
    key: null
  };

  function clone(value) { return JSON.parse(JSON.stringify(value)); }

  function esc(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function initials(name) {
    var parts = String(name || '?').trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  function me() { return api.me(); }

  function order() { return (state && state.order) || []; }

  function playerAt(i) {
    var id = order()[i];
    return api.seat ? api.seat(id) : { id: id, name: 'Player' };
  }

  function myIndex() { return order().indexOf(me().id); }

  /** Which chain a player holds this round. Chain c starts with player c. */
  function chainFor(index, round) {
    var n = order().length || 1;
    return ((index - (round - 1)) % n + n) % n;
  }

  function stepKey(round, index) {
    return 'wp:' + api.code() + '-s' + round + '-' + index;
  }

  function readStep(round, index) {
    try {
      return wirestring.global.getGlobal(stepKey(round, index), api.server()) || null;
    } catch (err) {
      return null;
    }
  }

  /* ------------------------------------------------------------------ *
   * drawing codec
   * ------------------------------------------------------------------ */

  function toByte(n) { return ((Math.round(n) % 256) + 256) % 256; }

  function encodeStroke(points) {
    var bytes = [];
    var px = 0;
    var py = 0;
    for (var i = 0; i < points.length; i += 1) {
      var x = Math.round(points[i].x);
      var y = Math.round(points[i].y);
      if (i === 0) { bytes.push(toByte(x), toByte(y)); }
      else { bytes.push(toByte(x - px), toByte(y - py)); }
      px = x;
      py = y;
    }
    var raw = '';
    for (var b = 0; b < bytes.length; b += 1) raw += String.fromCharCode(bytes[b]);
    return btoa(raw);
  }

  function decodeStroke(text) {
    var out = [];
    try {
      var raw = atob(text || '');
      var px = 0;
      var py = 0;
      for (var i = 0; i < raw.length; i += 2) {
        var x = raw.charCodeAt(i);
        var y = raw.charCodeAt(i + 1);
        if (i > 0) {
          x = (x > 127 ? x - 256 : x) + px;
          y = (y > 127 ? y - 256 : y) + py;
        }
        px = x;
        py = y;
        out.push({ x: x, y: y });
      }
    } catch (err) { return []; }
    return out;
  }

  function paintDrawing(canvas, strokes) {
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    var w = canvas.width;
    var h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#f7f9fc';
    ctx.fillRect(0, 0, w, h);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    (strokes || []).forEach(function (stroke) {
      var points = stroke.d ? decodeStroke(stroke.d) : (stroke.p || []);
      if (!points.length) return;
      ctx.strokeStyle = COLORS[stroke.c] || COLORS[0];
      ctx.lineWidth = Math.max(1, (WIDTHS[stroke.w] || 3) * (w / 320));
      ctx.beginPath();
      ctx.moveTo(points[0].x * (w / 320), points[0].y * (h / 240));
      for (var i = 1; i < points.length; i += 1) {
        ctx.lineTo(points[i].x * (w / 320), points[i].y * (h / 240));
      }
      ctx.stroke();
    });
  }

  /* ------------------------------------------------------------------ *
   * state
   * ------------------------------------------------------------------ */

  function load(next) {
    state = next;
    if (!local.key) local.key = 'wp:' + api.code();
  }

  function roundCount() {
    return (state && state.rounds) || 1;
  }

  function kindFor(round) {
    return round % 2 === 1 ? 'text' : 'draw';
  }

  function myChain() {
    return chainFor(myIndex(), state.round);
  }

  function previous() {
    if (!state || state.round <= 1) return null;
    var c = myChain();
    // the chain's last step was written by whoever held it last round
    var n = order().length || 1;
    var index = ((c + state.round - 2) % n + n) % n;
    return readStep(state.round - 1, index);
  }

  function everyoneIn() {
    if (!state) return false;
    var n = order().length;
    for (var i = 0; i < n; i += 1) {
      if (!readStep(state.round, i)) return false;
    }
    return true;
  }

  function submittedByMe() {
    return Boolean(readStep(state.round, myIndex()));
  }

  function countIn() {
    var n = order().length;
    var got = 0;
    for (var i = 0; i < n; i += 1) if (readStep(state.round, i)) got += 1;
    return got;
  }

  /* ------------------------------------------------------------------ *
   * submitting
   * ------------------------------------------------------------------ */

  function submit(step) {
    if (!state || submittedByMe()) return;
    var index = myIndex();
    if (index < 0) return;
    var value = Object.assign({
      round: state.round,
      chain: myChain(),
      by: me().id,
      name: me().name
    }, step);
    try {
      wirestring.global.newGlobal(stepKey(state.round, index), value, api.server());
    } catch (err) {
      api.toast('That did not reach the server. Try again.');
      return;
    }
    local.submitted = true;
    api.sound('send');
    render();
  }

  function submitText(text) {
    var clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
    if (!clean) { api.toast('Write something first.'); return; }
    submit({ kind: 'text', text: clean });
  }

  function submitDrawing() {
    if (!local.strokes.length) { api.toast('Draw something first.'); return; }
    submit({ kind: 'draw', strokes: local.strokes });
  }

  /** Only the host advances, so the round number never gets written twice. */
  function hostAdvance() {
    if (!state || state.host.id !== me().id) return;
    if (state.phase !== 'playing' || !everyoneIn()) return;
    if (local.advancing === state.round) return;
    local.advancing = state.round;
    var next = clone(state);
    next.round = state.round + 1;
    if (next.round > roundCount()) {
      next.phase = 'over';
      next.finishedAt = Date.now();
    }
    next.updatedAt = Date.now();
    api.setState(next);
  }

  /* ------------------------------------------------------------------ *
   * drawing surface
   * ------------------------------------------------------------------ */

  function bindCanvas() {
    var canvas = document.getElementById('tel-canvas');
    if (!canvas) return;
    local.canvas = canvas;
    local.ctx = canvas.getContext('2d');
    paintDrawing(canvas, local.strokes);
    var drawing = false;

    function point(event) {
      var box = canvas.getBoundingClientRect();
      return {
        x: Math.round((event.clientX - box.left) * (320 / box.width)),
        y: Math.round((event.clientY - box.top) * (240 / box.height))
      };
    }

    function start(event) {
      if (submittedByMe()) return;
      canvas.setPointerCapture(event.pointerId);
      drawing = true;
      var p = point(event);
      local.current = { c: local.color, w: local.width, p: [p] };
      local.strokes.push(local.current);
      drawLive();
    }

    function move(event) {
      if (!drawing || !local.current) return;
      var total = local.strokes.reduce(function (sum, s) { return sum + s.p.length; }, 0);
      if (total > MAX_POINTS) return;
      local.current.p.push(point(event));
      drawLive();
    }

    function end() {
      drawing = false;
      local.current = null;
    }

    canvas.addEventListener('pointerdown', start);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', end);
  }

  function drawLive() {
    var canvas = local.canvas;
    if (!canvas) return;
    var ctx = local.ctx;
    var w = canvas.width;
    var h = canvas.height;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    local.strokes.forEach(function (stroke) {
      if (!stroke.p.length) return;
      ctx.strokeStyle = COLORS[stroke.c] || COLORS[0];
      ctx.lineWidth = Math.max(1, (WIDTHS[stroke.w] || 3) * (w / 320));
      ctx.beginPath();
      ctx.moveTo(stroke.p[0].x * (w / 320), stroke.p[0].y * (h / 240));
      for (var i = 1; i < stroke.p.length; i += 1) {
        ctx.lineTo(stroke.p[i].x * (w / 320), stroke.p[i].y * (h / 240));
      }
      ctx.stroke();
    });
  }

  /* ------------------------------------------------------------------ *
   * render
   * ------------------------------------------------------------------ */

  function hudHtml() {
    var n = order().length;
    var round = Math.min(state.round, roundCount());
    return '<div class="hud">' +
      '<div class="hud-side">' +
        '<span class="hud-avatar">' + esc(initials(me().name)) + '</span>' +
        '<span class="hud-meta"><span class="hud-name">' + esc(me().name) +
          ' <span style="color:var(--faint);font-weight:400">(you)</span></span>' +
          '<span class="hud-group">' + esc(state.mode === 'story' ? 'Story' : 'Default') + '</span></span>' +
      '</div>' +
      '<span class="hud-vs">' + (state.phase === 'over' ? 'done' : 'round ' + round + '/' + roundCount()) + '</span>' +
      '<div class="hud-side right">' +
        '<span class="hud-meta" style="text-align:right"><span class="hud-name">' + n + ' players</span>' +
        '<span class="hud-group">' + countIn() + ' in this round</span></span>' +
      '</div>' +
    '</div>';
  }

  function promptHtml() {
    var round = state.round;
    var prev = previous();
    if (round === 1) {
      return '<div class="tel-prompt"><b>' +
        (state.mode === 'story' ? 'Write the first line of a story.' : 'Write something for someone to draw.') +
        '</b></div>';
    }
    if (!prev) return '<div class="tel-prompt"><b>Waiting for the last step…</b></div>';
    if (prev.kind === 'text') {
      return '<div class="tel-prompt"><span>Draw this</span><b>' + esc(prev.text) + '</b></div>';
    }
    return '<div class="tel-prompt"><span>Describe this drawing</span>' +
      '<canvas class="tel-thumb" id="tel-prev" width="320" height="240"></canvas></div>';
  }

  function waitingHtml() {
    var n = order().length;
    var got = countIn();
    return '<div class="tel-wait">' +
      '<div class="dots"><i></i><i></i><i></i></div>' +
      '<p>Sent. Waiting for the others — ' + got + ' of ' + n + '.</p>' +
      (state.host.id === me().id && got < n
        ? '<button class="btn btn-quiet" type="button" id="tel-skip">Skip the rest</button>'
        : '') +
    '</div>';
  }

  function textStageHtml() {
    var prev = previous();
    var value = '';
    return '<div class="tel-stage">' +
      promptHtml() +
      '<div class="tel-input-wrap">' +
        '<textarea class="input tel-text" id="tel-text" maxlength="' + MAX_TEXT + '" ' +
          'placeholder="' + (state.round === 1 ? 'A few words' : 'What is happening in the drawing?') + '">' + value + '</textarea>' +
        '<div class="tel-count"><span id="tel-left">' + MAX_TEXT + '</span> left</div>' +
      '</div>' +
      '<button class="btn btn-primary" type="button" id="tel-send">Send</button>' +
      (prev && prev.kind === 'draw' ? '' : '') +
    '</div>';
  }

  function drawStageHtml() {
    var swatches = COLORS.map(function (c, i) {
      return '<button class="tel-swatch' + (i === local.color ? ' on' : '') + '" type="button" data-c="' + i +
        '" style="background:' + c + '" aria-label="colour ' + (i + 1) + '"></button>';
    }).join('');
    var sizes = WIDTHS.map(function (w, i) {
      return '<button class="tel-size' + (i === local.width ? ' on' : '') + '" type="button" data-w="' + i + '">' +
        '<i style="width:' + (w + 2) + 'px;height:' + (w + 2) + 'px"></i></button>';
    }).join('');
    return '<div class="tel-stage">' +
      promptHtml() +
      '<div class="tel-canvas-wrap">' +
        '<canvas id="tel-canvas" width="320" height="240"></canvas>' +
      '</div>' +
      '<div class="tel-tools">' +
        '<div class="tel-group">' + swatches + '</div>' +
        '<div class="tel-group">' + sizes + '</div>' +
        '<button class="btn btn-quiet tel-tool" type="button" id="tel-undo">Undo</button>' +
        '<button class="btn btn-quiet tel-tool" type="button" id="tel-clear">Clear</button>' +
      '</div>' +
      '<button class="btn btn-primary" type="button" id="tel-send">Send drawing</button>' +
    '</div>';
  }

  function revealHtml() {
    var n = order().length;
    var rounds = roundCount();
    var chains = [];
    for (var c = 0; c < n; c += 1) {
      var steps = [];
      for (var r = 1; r <= rounds; r += 1) {
        var index = ((c + r - 1) % n + n) % n;
        var step = readStep(r, index);
        if (step) steps.push(step);
      }
      if (steps.length) chains.push({ c: c, steps: steps });
    }
    var html = '<div class="tel-reveal">' +
      '<h2 class="tel-reveal-title">' + (state.mode === 'story' ? 'The stories' : 'How it went') + '</h2>' +
      '<div class="tel-chains">';
    chains.forEach(function (chain, ci) {
      html += '<article class="tel-chain">' +
        '<div class="tel-chain-head">' + esc(playerAt(chain.c).name) + ' started</div>';
      chain.steps.forEach(function (step, si) {
        html += '<div class="tel-step">' +
          '<span class="tel-step-by">' + esc(step.name || '') + '</span>' +
          (step.kind === 'text'
            ? '<p class="tel-step-text">' + esc(step.text) + '</p>'
            : '<canvas class="tel-step-draw" data-chain="' + ci + '" data-step="' + si + '" width="320" height="240"></canvas>') +
        '</div>';
      });
      html += '</article>';
    });
    html += '</div></div>';
    return html;
  }

  function render() {
    if (!root || !state) return;
    if (state.phase === 'over') {
      if (!local.revealed) { local.revealed = true; api.sound('win'); }
      root.innerHTML = '<div class="game">' + hudHtml() + revealHtml() +
        '<div class="foot"><div class="foot-hint">That is the whole telephone game. Leave when you are done.</div>' +
        '<div class="foot-right"><button class="btn btn-quiet" type="button" id="tel-leave">Leave</button></div></div></div>';
      paintReveal();
      bindLeave();
      return;
    }

    var mine = submittedByMe();
    var kind = kindFor(state.round);
    var body = mine ? waitingHtml() : (kind === 'text' ? textStageHtml() : drawStageHtml());

    root.innerHTML = '<div class="game">' + hudHtml() + '<div class="tel-body">' + body + '</div>' +
      '<div class="foot"><div class="foot-hint" id="tel-hint">' +
        (mine ? 'Sit tight.' : kind === 'text' ? 'Write it in one line.' : 'Keep it simple, someone has to describe it.') +
      '</div><div class="foot-right"><button class="btn btn-quiet" type="button" id="tel-leave">Leave</button></div></div></div>';

    bindLeave();
    if (!mine) {
      if (kind === 'text') bindText();
      else bindDraw();
    }
    var skip = document.getElementById('tel-skip');
    if (skip) skip.addEventListener('click', forceAdvance);
    var prev = document.getElementById('tel-prev');
    if (prev && previous() && previous().kind === 'draw') paintDrawing(prev, previous().strokes);
  }

  function paintReveal() {
    root.querySelectorAll('.tel-step-draw').forEach(function (canvas) {
      var chain = parseInt(canvas.getAttribute('data-chain'), 10);
      var step = parseInt(canvas.getAttribute('data-step'), 10);
      var n = order().length;
      var chains = [];
      for (var c = 0; c < n; c += 1) {
        var steps = [];
        for (var r = 1; r <= roundCount(); r += 1) {
          var index = ((c + r - 1) % n + n) % n;
          var s = readStep(r, index);
          if (s) steps.push(s);
        }
        if (steps.length) chains.push(steps);
      }
      if (chains[chain] && chains[chain][step]) paintDrawing(canvas, chains[chain][step].strokes);
    });
  }

  function bindLeave() {
    var btn = document.getElementById('tel-leave');
    if (btn) btn.addEventListener('click', function () { api.onExit(); });
  }

  function bindText() {
    var box = document.getElementById('tel-text');
    var left = document.getElementById('tel-left');
    var send = document.getElementById('tel-send');
    if (!box || !send) return;
    box.focus();
    box.addEventListener('input', function () {
      if (left) left.textContent = String(MAX_TEXT - box.value.length);
    });
    box.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        submitText(box.value);
      }
    });
    send.addEventListener('click', function () { submitText(box.value); });
  }

  function bindDraw() {
    bindCanvas();
    var send = document.getElementById('tel-send');
    if (send) send.addEventListener('click', submitDrawing);
    var undo = document.getElementById('tel-undo');
    if (undo) {
      undo.addEventListener('click', function () {
        local.strokes.pop();
        redrawBlank();
      });
    }
    var clear = document.getElementById('tel-clear');
    if (clear) {
      clear.addEventListener('click', function () {
        local.strokes = [];
        redrawBlank();
      });
    }
    root.querySelectorAll('.tel-swatch').forEach(function (btn) {
      btn.addEventListener('click', function () {
        local.color = parseInt(btn.getAttribute('data-c'), 10);
        root.querySelectorAll('.tel-swatch').forEach(function (b) { b.classList.toggle('on', b === btn); });
      });
    });
    root.querySelectorAll('.tel-size').forEach(function (btn) {
      btn.addEventListener('click', function () {
        local.width = parseInt(btn.getAttribute('data-w'), 10);
        root.querySelectorAll('.tel-size').forEach(function (b) { b.classList.toggle('on', b === btn); });
      });
    });
  }

  function redrawBlank() {
    var canvas = local.canvas;
    if (!canvas) return;
    var ctx = local.ctx;
    ctx.fillStyle = '#f7f9fc';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    drawLive();
  }

  /** Host only: move on without waiting for the stragglers. */
  function forceAdvance() {
    if (!state || state.host.id !== me().id) return;
    var next = clone(state);
    next.round = state.round + 1;
    if (next.round > roundCount()) { next.phase = 'over'; next.finishedAt = Date.now(); }
    next.updatedAt = Date.now();
    api.setState(next);
  }

  /* ------------------------------------------------------------------ *
   * mount
   * ------------------------------------------------------------------ */

  function mount(el, context) {
    api = context;
    root = el;
    local = {
      round: 0, chain: -1, submitted: false, strokes: [], current: null,
      color: 0, width: 1, canvas: null, ctx: null, revealing: null, advancing: 0,
      key: 'wp:' + context.code()
    };
    load(context.getState());
    local.round = state.round;
    render();
    if (ticker) clearInterval(ticker);
    ticker = setInterval(function () {
      if (!state || state.phase !== 'playing') return;
      // only the host writes, but everyone notices when the round moves on
      if (state.host.id === me().id) hostAdvance();
      var roundNow = state.round;
      if (roundNow !== local.round) {
        api.sound('notify');
        local.round = roundNow;
        local.strokes = [];
        local.submitted = false;
        render();
        return;
      }
      if (!submittedByMe() && document.querySelector('.tel-wait')) render();
      if (submittedByMe() && document.querySelector('.tel-stage')) render();
      if (document.querySelector('.tel-wait')) {
        var hint = document.querySelector('.tel-wait p');
        if (hint) hint.textContent = 'Sent. Waiting for the others — ' + countIn() + ' of ' + order().length + '.';
      }
    }, 1200);
    return {
      update: function (next) {
        if (!next || !next.round) return;
        var changed = !state || next.round !== state.round || next.phase !== state.phase;
        load(next);
        if (changed) {
          local.round = state.round;
          local.strokes = [];
          local.submitted = false;
          local.advancing = 0;
          render();
        } else {
          render();
        }
      },
      destroy: function () {
        if (ticker) { clearInterval(ticker); ticker = null; }
        api = null;
        state = null;
      }
    };
  }

  /* ------------------------------------------------------------------ *
   * registry
   * ------------------------------------------------------------------ */

  window.WirePartyGames = window.WirePartyGames || {};
  window.WirePartyGames.telephone = {
    id: 'telephone',
    name: 'Telephone',
    blurb: 'A line goes round the room. Text becomes a drawing, the drawing becomes a line.',
    seats: 16,
    options: [
      {
        id: 'mode',
        label: 'Mode',
        def: 'default',
        choices: [
          { v: 'default', t: 'Default' },
          { v: 'story', t: 'Story' }
        ]
      }
    ],
    newGame: function (host, guest, table) {
      var players = (table && table.players) || [host, guest];
      var order = players.filter(Boolean).map(function (p) { return p.id; });
      return {
        round: 1,
        rounds: Math.min(order.length, MAX_ROUNDS),
        order: order,
        mode: (table && table.options && table.options.mode) || 'default',
        startedAt: Date.now()
      };
    },
    mount: mount
  };
})();
