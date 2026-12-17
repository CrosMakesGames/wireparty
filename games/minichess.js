/**
 * Mini Chess: a five by five board, five pieces a side, one empty rank between
 * the armies. Same idea as the big board, minus the corners.
 *
 *   rank 5   r n b q k
 *   rank 4   p p p p p
 *   rank 3   . . . . .
 *   rank 2   P P P P P
 *   rank 1   R N B Q K
 *
 * No castling and no en passant: there is nowhere to castle to, and a pawn's
 * first step is one square because the fourth rank is already occupied.
 *
 * Board string is 25 characters, index = rank * 5 + file, so index 0 is a1 and
 * index 24 is e5. Upper case is white.
 */
(function () {
  'use strict';

  var SIZE = 5;
  var START = 'RNBQK' + 'PPPPP' + '.....' + 'ppppp' + 'rnbqk';
  var FILES = 'abcde';
  var GLYPH = { k: '\u265A', q: '\u265B', r: '\u265C', b: '\u265D', n: '\u265E', p: '\u265F' };
  var VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  var CELL = 100;
  var PAD = 10;

  /* ------------------------------------------------------------------ *
   * rules. plain functions on a board string, so they can be tested alone
   * ------------------------------------------------------------------ */

  function at(board, i) { return board.charAt(i); }

  function onBoard(x, y) { return x >= 0 && x < SIZE && y >= 0 && y < SIZE; }

  function indexOf(x, y) { return y * SIZE + x; }

  function fileOf(i) { return i % SIZE; }

  function rankOf(i) { return Math.floor(i / SIZE); }

  function nameOf(i) {
    if (i < 0 || i >= SIZE * SIZE) return '';
    return FILES.charAt(fileOf(i)) + (rankOf(i) + 1);
  }

  function byName(name) {
    var text = String(name || '').toLowerCase();
    var x = FILES.indexOf(text.charAt(0));
    var y = parseInt(text.charAt(1), 10) - 1;
    if (x < 0 || !onBoard(x, y)) return -1;
    return indexOf(x, y);
  }

  function isWhite(piece) { return piece !== '.' && piece === piece.toUpperCase(); }

  function typeOf(piece) { return piece.toLowerCase(); }

  var KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
  var ROOK = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  var BISHOP = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  var KING = ROOK.concat(BISHOP);

  /** Squares a piece hits, ignoring whose turn it is. Used for check too. */
  function attacksFrom(board, from) {
    var piece = at(board, from);
    if (piece === '.') return [];
    var type = typeOf(piece);
    var white = isWhite(piece);
    var x = fileOf(from);
    var y = rankOf(from);
    var out = [];
    var i;
    var dx;
    var dy;
    var step;

    if (type === 'p') {
      var forward = white ? 1 : -1;
      [[-1, forward], [1, forward]].forEach(function (d) {
        if (onBoard(x + d[0], y + d[1])) out.push(indexOf(x + d[0], y + d[1]));
      });
      return out;
    }

    if (type === 'n') {
      KNIGHT.forEach(function (d) {
        if (onBoard(x + d[0], y + d[1])) out.push(indexOf(x + d[0], y + d[1]));
      });
      return out;
    }

    if (type === 'k') {
      KING.forEach(function (d) {
        if (onBoard(x + d[0], y + d[1])) out.push(indexOf(x + d[0], y + d[1]));
      });
      return out;
    }

    var lines = type === 'r' ? ROOK : type === 'b' ? BISHOP : KING;
    for (i = 0; i < lines.length; i += 1) {
      dx = lines[i][0];
      dy = lines[i][1];
      for (step = 1; step < SIZE; step += 1) {
        var nx = x + dx * step;
        var ny = y + dy * step;
        if (!onBoard(nx, ny)) break;
        out.push(indexOf(nx, ny));
        if (at(board, indexOf(nx, ny)) !== '.') break;
      }
    }
    return out;
  }

  function kingOf(board, white) {
    var target = white ? 'K' : 'k';
    for (var i = 0; i < board.length; i += 1) if (board.charAt(i) === target) return i;
    return -1;
  }

  function attacked(board, square, byWhite) {
    for (var i = 0; i < board.length; i += 1) {
      var piece = board.charAt(i);
      if (piece === '.' || isWhite(piece) !== byWhite) continue;
      if (attacksFrom(board, i).indexOf(square) >= 0) return true;
    }
    return false;
  }

  function inCheck(board, white) {
    var king = kingOf(board, white);
    if (king < 0) return false;
    return attacked(board, king, !white);
  }

  /** Moves without asking whether they leave the king in check. */
  function pseudo(board, white) {
    var out = [];
    for (var i = 0; i < board.length; i += 1) {
      var piece = board.charAt(i);
      if (piece === '.' || isWhite(piece) !== white) continue;
      var type = typeOf(piece);
      var x = fileOf(i);
      var y = rankOf(i);

      if (type === 'p') {
        var forward = white ? 1 : -1;
        var one = y + forward;
        if (onBoard(x, one) && at(board, indexOf(x, one)) === '.') {
          out.push({ from: i, to: indexOf(x, one), promo: one === (white ? SIZE - 1 : 0) ? 'q' : '' });
        }
        [-1, 1].forEach(function (dx) {
          var tx = x + dx;
          if (!onBoard(tx, one)) return;
          var target = at(board, indexOf(tx, one));
          if (target === '.' || isWhite(target) === white) return;
          out.push({ from: i, to: indexOf(tx, one), promo: one === (white ? SIZE - 1 : 0) ? 'q' : '' });
        });
        continue;
      }

      attacksFrom(board, i).forEach(function (to) {
        var target = at(board, to);
        if (target !== '.' && isWhite(target) === white) return;
        if (type === 'p') return;
        out.push({ from: i, to: to });
      });
    }
    return out;
  }

  function apply(board, move) {
    var chars = board.split('');
    var piece = chars[move.from];
    chars[move.from] = '.';
    if (move.promo) {
      chars[move.to] = isWhite(piece) ? move.promo.toUpperCase() : move.promo;
    } else {
      chars[move.to] = piece;
    }
    return chars.join('');
  }

  function legalMoves(board, white) {
    return pseudo(board, white).filter(function (move) {
      var after = apply(board, move);
      return !inCheck(after, white);
    });
  }

  /* ------------------------------------------------------------------ *
   * module state
   * ------------------------------------------------------------------ */

  var api = null;
  var root = null;
  var state = null;
  var svg = null;
  var wrap = null;
  var fitter = null;
  var ticker = null;
  var overlay = null;

  var board = START;
  var side = 'w';
  var selected = -1;
  var targets = {};
  var pending = null;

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
  function opponent() { return api.opponent(); }

  function mySide() {
    return state && state.host && state.host.id === me().id ? 'w' : 'b';
  }

  function isMyTurn() {
    return Boolean(state) && state.phase === 'playing' && state.side === mySide();
  }

  function load(next) {
    state = next;
    board = String(next.board || START);
    side = next.side === 'b' ? 'b' : 'w';
    selected = -1;
    targets = {};
  }

  /* ------------------------------------------------------------------ *
   * the board
   * ------------------------------------------------------------------ */

  /** White sits at the bottom; the black player gets the same board turned. */
  function turned() {
    return Boolean(state) && mySide() === 'b';
  }

  function squareX(file) {
    var x = turned() ? SIZE - 1 - file : file;
    return PAD + x * CELL;
  }

  function squareY(rank) {
    // rank 1 is the bottom row on screen
    var y = turned() ? rank : SIZE - 1 - rank;
    return PAD + y * CELL;
  }

  function square(i) {
    return { x: squareX(fileOf(i)), y: squareY(rankOf(i)) };
  }

  function draw() {
    var white = side === 'w';
    var checkSquare = inCheck(board, white) ? kingOf(board, white) : -1;
    var last = state.last || null;
    var html = '';

    html += '<g class="mc-squares">';
    for (var i = 0; i < SIZE * SIZE; i += 1) {
      var p = square(i);
      var dark = (fileOf(i) + rankOf(i)) % 2 === 0;
      var cls = 'mc-sq ' + (dark ? 'dark' : 'light');
      if (selected === i) cls += ' sel';
      if (last && (last.from === i || last.to === i)) cls += ' last';
      if (checkSquare === i) cls += ' check';
      html += '<rect class="' + cls + '" x="' + p.x + '" y="' + p.y + '" width="' + CELL + '" height="' + CELL +
        '" data-i="' + i + '"></rect>';
    }
    html += '</g>';

    html += '<g class="mc-marks">';
    for (var t in targets) {
      if (!Object.prototype.hasOwnProperty.call(targets, t)) continue;
      var tc = square(parseInt(t, 10));
      var occupied = board.charAt(parseInt(t, 10)) !== '.';
      html += occupied
        ? '<circle class="mc-ring" cx="' + (tc.x + CELL / 2) + '" cy="' + (tc.y + CELL / 2) + '" r="' + CELL * 0.44 + '"></circle>'
        : '<circle class="mc-dot" cx="' + (tc.x + CELL / 2) + '" cy="' + (tc.y + CELL / 2) + '" r="' + CELL * 0.1 + '"></circle>';
    }
    html += '</g>';

    html += '<g class="mc-pieces">';
    for (var j = 0; j < board.length; j += 1) {
      var piece = board.charAt(j);
      if (piece === '.') continue;
      var pc = square(j);
      var tone = isWhite(piece) ? 'w' : 'b';
      html += '<g class="mc-piece ' + tone + '">' +
        '<g data-i="' + j + '">' + art(piece, pc.x + CELL / 2, pc.y + CELL / 2, CELL * 0.84) + '</g>' +
        '</g>';
    }
    html += '</g>';

    svg.innerHTML = html;
    renderHud();
    if (state.phase === 'over') showResult();
  }

  function fit() {
    if (!svg || !wrap) return;
    var box = wrap.getBoundingClientRect();
    var total = CELL * SIZE + PAD * 2;
    if (!box.width || !box.height) return;
    var scale = Math.min(box.width / total, box.height / total);
    if (!isFinite(scale) || scale <= 0) return;
    svg.setAttribute('width', Math.round(total * scale));
    svg.setAttribute('height', Math.round(total * scale));
  }

  /* ------------------------------------------------------------------ *
   * clock
   * ------------------------------------------------------------------ */

  function clockOn() {
    return Boolean(state && state.clock && state.clock.w != null);
  }

  function clockLeft(now) {
    var c = state && state.clock;
    if (!c || !c.since) return null;
    var left = { w: c.w, b: c.b };
    var turn = state.side === 'b' ? 'b' : 'w';
    left[turn] = Math.max(0, c[turn] - (now - c.since));
    return left;
  }

  function clockText(ms) {
    var total = Math.max(0, Math.ceil(ms / 1000));
    var mins = Math.floor(total / 60);
    var secs = total % 60;
    return mins + ':' + (secs < 10 ? '0' : '') + secs;
  }

  function renderClocks(left) {
    var youEl = document.getElementById('clock-you');
    var themEl = document.getElementById('clock-them');
    if (!youEl || !themEl) return;
    if (!clockOn()) {
      youEl.hidden = true;
      themEl.hidden = true;
      return;
    }
    var mine = mySide();
    var theirs = mine === 'w' ? 'b' : 'w';
    var l = left || clockLeft(Date.now()) || { w: state.clock.w, b: state.clock.b };
    youEl.hidden = false;
    themEl.hidden = false;
    youEl.textContent = clockText(l[mine]);
    themEl.textContent = clockText(l[theirs]);
    youEl.className = 'hud-clock' + (state.side === mine && state.phase === 'playing' ? ' running' : '') +
      (l[mine] <= 20000 ? ' low' : '');
    themEl.className = 'hud-clock' + (state.side === theirs && state.phase === 'playing' ? ' running' : '') +
      (l[theirs] <= 20000 ? ' low' : '');
  }

  function tick() {
    if (!state) return;
    if (!clockOn() || state.phase !== 'playing') { renderClocks(); return; }
    var left = clockLeft(Date.now());
    renderClocks(left);
    if (left[state.side] > 0) return;
    var loser = state.side;
    var winnerSeat = loser === 'w' ? state.guest : state.host;
    var next = clone(state);
    next.phase = 'over';
    next.winner = winnerSeat ? winnerSeat.id : null;
    next.reason = 'Time ran out.';
    next.clock = { w: left.w, b: left.b, since: null };
    next.updatedAt = Date.now();
    load(next);
    draw();
    api.setState(next);
  }

  /* ------------------------------------------------------------------ *
   * playing
   * ------------------------------------------------------------------ */

  function movesFrom(cell) {
    return legalMoves(board, side === 'w').filter(function (m) { return m.from === cell; });
  }

  function choose(cell) {
    if (!isMyTurn() || pending) return;
    var piece = board.charAt(cell);
    var move = targets[cell];

    if (move) {
      if (move.promo) {
        pending = move;
        showPromotion(move);
        return;
      }
      commit(move);
      return;
    }

    if (piece !== '.' && isWhite(piece) === (side === 'w')) {
      selected = cell;
      targets = {};
      movesFrom(cell).forEach(function (m) {
        if (!targets[m.to] || m.promo === 'q') targets[m.to] = m;
      });
      draw();
      return;
    }

    selected = -1;
    targets = {};
    draw();
  }

  function commit(move) {
    pending = null;
    hidePromotion();
    var piece = board.charAt(move.from);
    var white = isWhite(piece);
    var them = state.host.id === me().id ? state.guest : state.host;
    var next = clone(state);

    next.board = apply(board, move);
    next.side = white ? 'b' : 'w';
    next.turn = them ? them.id : state.host.id;
    next.last = { from: move.from, to: move.to };

    var capture = board.charAt(move.to) !== '.';
    next.halfmove = (typeOf(piece) === 'p' || capture) ? 0 : (state.halfmove || 0) + 1;

    if (next.clock && next.clock.since) {
      var stamp = Date.now();
      var spent = stamp - next.clock.since;
      var mover = white ? 'w' : 'b';
      next.clock = { w: next.clock.w, b: next.clock.b, since: stamp };
      next.clock[mover] = Math.max(0, next.clock[mover] - spent);
      if (next.clock[mover] <= 0) {
        next.phase = 'over';
        next.winner = them ? them.id : null;
        next.reason = 'Time ran out.';
        next.clock.since = null;
        next.updatedAt = Date.now();
        load(next);
        draw();
        resultSound(next);
        api.setState(next);
        return;
      }
    }

    var replies = legalMoves(next.board, !white);
    if (!replies.length) {
      next.phase = 'over';
      if (inCheck(next.board, !white)) {
        next.winner = me().id;
        next.reason = 'Checkmate.';
      } else {
        next.winner = null;
        next.reason = 'Stalemate.';
      }
    } else if (next.halfmove >= 60) {
      next.phase = 'over';
      next.winner = null;
      next.reason = 'Sixty moves without a pawn move or a capture.';
    } else {
      next.check = inCheck(next.board, !white);
    }

    next.updatedAt = Date.now();
    load(next);
    draw();
    api.sound(capture ? 'capture' : 'move');
    if (next.phase === 'over') resultSound(next);
    else if (next.check) api.sound('check');
    api.setState(next);
  }

  function showPromotion(move) {
    if (!overlay) return;
    var white = isWhite(board.charAt(move.from));
    var options = ['q', 'r', 'b', 'n'].map(function (p) {
      return '<button class="promo-btn" data-p="' + p + '" type="button">' +
        '<svg viewBox="0 0 45 45" width="30" height="30" aria-hidden="true">' +
        (window.WirePartyPieces ? window.WirePartyPieces.markup(p) : '') + '</svg></button>';
    }).join('');
    overlay.innerHTML =
      '<div class="overlay-card promo">' +
        '<div class="overlay-eyebrow">Promotion</div>' +
        '<p class="overlay-sub">Your pawn reached the far rank.</p>' +
        '<div class="promo-row ' + (white ? 'w' : 'b') + '">' + options + '</div>' +
      '</div>';
    overlay.hidden = false;
    overlay.querySelectorAll('.promo-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        commit({ from: move.from, to: move.to, promo: btn.dataset.p });
      });
    });
  }

  function hidePromotion() {
    if (overlay) overlay.hidden = true;
  }

  /* ------------------------------------------------------------------ *
   * hud, material, result
   * ------------------------------------------------------------------ */

  function material() {
    var out = { w: 0, b: 0 };
    for (var i = 0; i < board.length; i += 1) {
      var piece = board.charAt(i);
      if (piece === '.') continue;
      out[isWhite(piece) ? 'w' : 'b'] += VALUE[typeOf(piece)] || 0;
    }
    return out;
  }

  function pieceCount(text) {
    var n = 0;
    for (var i = 0; i < text.length; i += 1) if (text.charAt(i) !== '.') n += 1;
    return n;
  }

  function pointsHtml(forSide) {
    var m = material();
    var diff = forSide === 'w' ? m.w - m.b : m.b - m.w;
    if (diff <= 0) return '';
    return '<span class="hud-points">+' + diff + '</span>';
  }

  function resultText() {
    var you = me();
    var them = opponent();
    if (!state || state.phase !== 'over') return null;
    if (state.winner === null || state.winner === undefined) {
      return { title: 'Draw', sub: state.reason || 'Nobody could break through.', win: false };
    }
    if (state.winner === you.id) return { title: 'You won', sub: state.reason || 'Well played.', win: true };
    return { title: (them ? them.name : 'Your opponent') + ' won', sub: state.reason || 'Next one is yours.', win: false };
  }

  function showResult() {
    var info = resultText();
    if (!info || !wrap) return;
    if (document.getElementById('mc-result')) return;
    var m = material();
    var layer = document.createElement('div');
    layer.className = 'result-layer';
    layer.id = 'mc-result';
    layer.innerHTML =
      (info.win ? '<canvas id="confetti"></canvas>' : '') +
      '<div class="result-card">' +
        '<div class="result-eyebrow">Game over</div>' +
        '<h2 class="result-title">' + esc(info.title) + '</h2>' +
        '<p class="result-sub">' + esc(info.sub) + '</p>' +
        '<div class="result-score"><span>White ' + m.w + '</span><span>Black ' + m.b + '</span></div>' +
        '<div class="result-actions">' +
          '<button class="btn btn-ghost" type="button" id="mc-board-btn">Board</button>' +
          '<button class="btn btn-primary" type="button" id="mc-leave-btn">Leave</button>' +
        '</div>' +
      '</div>';
    wrap.appendChild(layer);
    var close = layer.querySelector('#mc-board-btn');
    if (close) close.addEventListener('click', function () { layer.remove(); });
    var leave = layer.querySelector('#mc-leave-btn');
    if (leave) leave.addEventListener('click', function () { api.onExit(); });
    if (info.win) confetti(layer.querySelector('#confetti'));
  }

  function confetti(canvas) {
    if (!canvas) return;
    var box = wrap.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(box.width));
    canvas.height = Math.max(1, Math.round(box.height));
    var ctx = canvas.getContext('2d');
    var colours = ['#cdf06a', '#e8ecf1', '#5be49b', '#f0b23f', '#8b95a1'];
    var bits = [];
    for (var i = 0; i < 90; i += 1) {
      bits.push({
        x: canvas.width / 2 + (Math.random() - 0.5) * 90,
        y: canvas.height * 0.42,
        vx: (Math.random() - 0.5) * 7,
        vy: -Math.random() * 9 - 2,
        w: 4 + Math.random() * 5,
        h: 6 + Math.random() * 7,
        rot: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 0.3,
        colour: colours[Math.floor(Math.random() * colours.length)]
      });
    }
    var start = 0;
    function frame(stamp) {
      if (!start) start = stamp;
      var age = stamp - start;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      bits.forEach(function (bit) {
        bit.vy += 0.34;
        bit.vx *= 0.995;
        bit.x += bit.vx;
        bit.y += bit.vy;
        bit.rot += bit.spin;
        ctx.save();
        ctx.translate(bit.x, bit.y);
        ctx.rotate(bit.rot);
        ctx.fillStyle = bit.colour;
        ctx.globalAlpha = Math.max(0, 1 - age / 2600);
        ctx.fillRect(-bit.w / 2, -bit.h / 2, bit.w, bit.h);
        ctx.restore();
      });
      if (age < 2600) requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    requestAnimationFrame(frame);
  }

  function resultSound(next) {
    if (!next || next.phase !== 'over') return;
    if (next.winner && next.winner === me().id) api.sound('win');
    else if (next.winner) api.sound('lose');
    else api.sound('draw');
  }

  /** The shared piece set, drawn to fill a square. */
  function art(piece, cx, cy, size) {
    if (window.WirePartyPieces) return window.WirePartyPieces.draw(piece, cx, cy, size);
    return '';
  }

  function renderHud() {
    var hud = document.getElementById('mc-hud');
    if (!hud || !state) return;
    var you = me();
    var them = opponent();
    var yourTurn = isMyTurn();
    function sideName(s) { return s === 'w' ? 'white' : 'black'; }

    hud.innerHTML =
      '<div class="hud-side ' + (yourTurn ? 'active' : '') + '">' +
        '<span class="hud-avatar">' + esc(initials(you.name)) + '</span>' +
        '<span class="hud-meta"><span class="hud-name">' + esc(you.name) + pointsHtml(mySide()) +
          ' <span style="color:var(--faint);font-weight:400">(you)</span></span>' +
        '<span class="hud-group">' + sideName(mySide()) + '</span></span>' +
        '<span class="hud-clock" id="clock-you" hidden>0:00</span>' +
      '</div>' +
      '<span class="hud-vs">vs</span>' +
      '<div class="hud-side right ' + (!yourTurn ? 'active' : '') + '">' +
        '<span class="hud-clock" id="clock-them" hidden>0:00</span>' +
        '<span class="hud-avatar">' + esc(initials(them ? them.name : '?')) + '</span>' +
        '<span class="hud-meta"><span class="hud-name">' + esc(them ? them.name : 'Waiting') +
          pointsHtml(mySide() === 'w' ? 'b' : 'w') + '</span>' +
        '<span class="hud-group">' + (them ? sideName(mySide() === 'w' ? 'b' : 'w') : '') + '</span></span>' +
      '</div>';
    renderClocks();

    var hint = document.getElementById('foot-hint');
    var pill = document.getElementById('turn-pill');
    if (hint) {
      if (state.phase === 'over') {
        hint.innerHTML = state.winner === you.id
          ? '<b>You won.</b> ' + esc(state.reason || '')
          : state.winner
            ? '<b>' + esc(them ? them.name : 'They') + ' won.</b> ' + esc(state.reason || '')
            : '<b>Draw.</b> ' + esc(state.reason || '');
      } else if (pending) {
        hint.innerHTML = '<b>Promote.</b> Choose a piece.';
      } else if (isMyTurn()) {
        hint.innerHTML = inCheck(board, mySide() === 'w')
          ? '<b>You are in check.</b> Pick a piece that gets you out.'
          : '<b>Your move.</b> Click a piece, then a marked square.';
      } else {
        hint.innerHTML = 'Waiting for <b>' + esc(them ? them.name : 'your opponent') + '</b>';
      }
    }
    if (pill) {
      pill.className = 'turn-pill' + (yourTurn ? ' live' : '');
      pill.textContent = state.phase === 'over' ? 'Game over' : yourTurn ? 'Your move' : 'Their move';
    }
  }

  /* ------------------------------------------------------------------ *
   * mount
   * ------------------------------------------------------------------ */

  /* ------------------------------------------------------------------ *
   * dragging
   *
   * A piece is picked up with the pointer and put down on the square it is
   * dropped on, so a move is one gesture. A plain tap still works the old way:
   * pointerdown selects, the click on the target square moves.
   * ------------------------------------------------------------------ */

  var drag = null;
  var dropCell = -1;
  var justDragged = 0;

  function nodeCell(node) {
    if (!node || !node.closest) return -1;
    var el = node.closest('[data-i]');
    return el ? parseInt(el.getAttribute('data-i'), 10) : -1;
  }

  function cellUnder(x, y) {
    return nodeCell(document.elementFromPoint(x, y));
  }

  /** view units per screen pixel, so the piece keeps up with the pointer */
  function unitScale() {
    var box = svg && svg.getBoundingClientRect();
    var vb = svg && svg.viewBox && svg.viewBox.baseVal;
    if (!box || !box.width || !vb || !vb.width) return 1;
    return vb.width / box.width;
  }

  function markDrop(cell) {
    if (cell === dropCell || !svg) return;
    dropCell = cell;
    svg.querySelectorAll('.mc-sq.drop').forEach(function (el) { el.classList.remove('drop'); });
    if (cell >= 0 && targets[cell]) {
      var sq = svg.querySelector('.mc-sq[data-i="' + cell + '"]');
      if (sq) sq.classList.add('drop');
    }
  }

  function onPointerDown(event) {
    if (event.button) return;
    if (!isMyTurn() || pending) return;
    var cell = nodeCell(event.target);
    if (cell < 0) return;
    var piece = board.charAt(cell);
    if (piece === '.' || isWhite(piece) !== (side === 'w')) return;

    choose(cell);
    var inner = svg.querySelector('.mc-piece [data-i="' + cell + '"]');
    drag = {
      from: cell,
      node: inner ? inner.closest('.mc-piece') : null,
      x: event.clientX,
      y: event.clientY,
      k: unitScale(),
      moved: false
    };
    if (svg.setPointerCapture) svg.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function onPointerMove(event) {
    if (!drag) return;
    var dx = event.clientX - drag.x;
    var dy = event.clientY - drag.y;
    if (!drag.moved) {
      if (Math.abs(dx) + Math.abs(dy) < 5) return;
      drag.moved = true;
      if (drag.node) drag.node.style.pointerEvents = 'none';
      document.body.classList.add('lifted');
    }
    if (drag.node) {
      drag.node.setAttribute('transform',
        'translate(' + (dx * drag.k).toFixed(1) + ' ' + (dy * drag.k).toFixed(1) + ')');
    }
    markDrop(cellUnder(event.clientX, event.clientY));
  }

  function onPointerUp(event) {
    if (!drag) return;
    var lifted = drag;
    drag = null;
    if (lifted.node) {
      lifted.node.removeAttribute('transform');
      lifted.node.style.pointerEvents = '';
    }
    document.body.classList.remove('lifted');
    markDrop(-1);
    if (!lifted.moved) return;      // a tap: the click handler finishes it

    justDragged = Date.now();
    var cell = cellUnder(event.clientX, event.clientY);
    var move = cell >= 0 && cell !== lifted.from ? targets[cell] : null;
    if (!move) { draw(); return; }
    if (move.promo) { pending = move; showPromotion(move); return; }
    commit(move);
  }

  function onPointerCancel() {
    if (!drag) return;
    if (drag.node) {
      drag.node.removeAttribute('transform');
      drag.node.style.pointerEvents = '';
    }
    drag = null;
    document.body.classList.remove('lifted');
    markDrop(-1);
    draw();
  }

  function onBoardClick(event) {
    if (Date.now() - justDragged < 400) return;
    var node = event.target.closest('[data-i]');
    if (!node) return;
    choose(parseInt(node.getAttribute('data-i'), 10));
  }

  function mount(el, context) {
    api = context;
    root = el;
    root.innerHTML =
      '<div class="game">' +
        '<div class="hud" id="mc-hud"></div>' +
        '<div class="mc-wrap" id="mc-wrap">' +
          '<svg id="mc-board" viewBox="0 0 ' + (CELL * SIZE + PAD * 2) + ' ' + (CELL * SIZE + PAD * 2) +
            '" role="img" aria-label="Mini chess board"></svg>' +
          '<div class="overlay" id="mc-overlay" hidden></div>' +
        '</div>' +
        '<div class="foot">' +
          '<div class="foot-hint" id="foot-hint"></div>' +
          '<div class="foot-right">' +
            '<button class="btn btn-quiet" type="button" id="game-leave">Leave</button>' +
            '<span class="turn-pill" id="turn-pill">Your move</span>' +
          '</div>' +
        '</div>' +
      '</div>';

    svg = document.getElementById('mc-board');
    overlay = document.getElementById('mc-overlay');
    wrap = document.getElementById('mc-wrap');
    svg.addEventListener('click', onBoardClick);
    svg.addEventListener('pointerdown', onPointerDown);
    svg.addEventListener('pointermove', onPointerMove);
    svg.addEventListener('pointerup', onPointerUp);
    svg.addEventListener('pointercancel', onPointerCancel);
    fit();
    if (window.ResizeObserver && wrap) {
      fitter = new ResizeObserver(function () { fit(); });
      fitter.observe(wrap);
    }
    window.addEventListener('resize', fit);
    document.getElementById('game-leave').addEventListener('click', function () { api.onExit(); });

    load(api.getState());
    draw();
    if (ticker) clearInterval(ticker);
    ticker = setInterval(tick, 250);

    return {
      update: function (next) {
        if (!next || !next.board) return;
        var before = state ? state.board : null;
        var wasOver = Boolean(state && state.phase === 'over');
        load(next);
        draw();
        if (before && next.board !== before) {
          api.sound(pieceCount(next.board) < pieceCount(before) ? 'capture' : 'move');
          if (next.phase === 'over') resultSound(next);
          else if (next.check) api.sound('check');
        } else if (!wasOver && next.phase === 'over') {
          resultSound(next);
        }
      },
      destroy: function () {
        if (ticker) { clearInterval(ticker); ticker = null; }
        if (fitter) { fitter.disconnect(); fitter = null; }
        window.removeEventListener('resize', fit);
        if (svg) {
          svg.removeEventListener('click', onBoardClick);
          svg.removeEventListener('pointerdown', onPointerDown);
          svg.removeEventListener('pointermove', onPointerMove);
          svg.removeEventListener('pointerup', onPointerUp);
          svg.removeEventListener('pointercancel', onPointerCancel);
        }
        api = null;
        state = null;
      }
    };
  }

  /* ------------------------------------------------------------------ *
   * registry
   * ------------------------------------------------------------------ */

  window.WirePartyGames = window.WirePartyGames || {};
  window.WirePartyGames.minichess = {
    id: 'minichess',
    name: 'Mini Chess',
    blurb: 'Five squares a side, one empty rank between. No castling, no en passant.',
    seats: 2,
    options: [
      {
        id: 'clock',
        label: 'Time control',
        numeric: true,
        def: '0',
        choices: [
          { v: '0', t: 'No Time' },
          { v: '600000', t: '10 min' },
          { v: '300000', t: '5 min' },
          { v: '180000', t: '3 min' },
          { v: '60000', t: '1 min' }
        ]
      }
    ],
    newGame: function (host, guest, table) {
      var ms = table && table.options ? parseInt(table.options.clock, 10) || 0 : 0;
      return {
        board: START,
        side: 'w',
        last: null,
        check: false,
        halfmove: 0,
        turn: host.id,
        winner: null,
        reason: '',
        clock: ms > 0 ? { w: ms, b: ms, since: Date.now() } : null
      };
    },
    mount: mount,
    rules: {
      START: START,
      at: at,
      byName: byName,
      nameOf: nameOf,
      isWhite: isWhite,
      typeOf: typeOf,
      attacksFrom: attacksFrom,
      attacked: attacked,
      inCheck: inCheck,
      kingOf: kingOf,
      legalMoves: legalMoves,
      pseudo: pseudo,
      apply: apply
    }
  };
})();
