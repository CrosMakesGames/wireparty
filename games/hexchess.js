/**
 * Hexagonal Chess, Gliński's variant.
 *
 * A 91 hex board, eleven files of six to eleven cells, three colours so that no
 * two touching cells share one. Every piece is the orthodox one with the
 * movement the extra neighbours imply: rooks run along the six edges, bishops
 * along the six corners, and the knights jump two along one edge and one along
 * the next. Each side has nine pawns and three bishops, and there is no
 * castling.
 *
 * The board travels as a 91 character string, one letter per cell in a fixed
 * order, so a whole position costs about ninety bytes.
 */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * geometry
   * ------------------------------------------------------------------ */

  // the six directions along cell edges: what a rook travels
  var EDGE = [
    [0, -1, 1], [1, -1, 0], [1, 0, -1],
    [0, 1, -1], [-1, 1, 0], [-1, 0, 1]
  ];

  // the six directions through cell corners: what a bishop travels. each one is
  // two steps around the edge ring, which is why bishops never change colour
  var CORNER = [
    [1, -2, 1], [2, -1, -1], [1, 1, -2],
    [-1, 2, -1], [-2, 1, 1], [-1, -1, 2]
  ];

  // a knight is two steps along one edge and one along the next
  var JUMP = (function () {
    var out = [];
    for (var i = 0; i < 6; i += 1) {
      for (var side = -1; side <= 1; side += 2) {
        var a = EDGE[i];
        var b = EDGE[(i + side + 6) % 6];
        var v = [a[0] * 2 + b[0], a[1] * 2 + b[1], a[2] * 2 + b[2]];
        var seen = out.some(function (o) { return o[0] === v[0] && o[1] === v[1]; });
        if (!seen) out.push(v);
      }
    }
    return out;
  })();

  var FILES = 'abcdefghikl'; // no j, eleven files
  var CELLS = [];
  var INDEX = {};

  (function buildCells() {
    for (var x = -5; x <= 5; x += 1) {
      var height = 11 - Math.abs(x);
      for (var rank = 1; rank <= height; rank += 1) {
        // files to the right of the middle sit half a cell higher, which is
        // what keeps the columns touching
        var y = 6 - rank - Math.max(0, x);
        var z = -x - y;
        INDEX[x + ',' + y] = CELLS.length;
        CELLS.push({
          i: CELLS.length,
          x: x,
          y: y,
          z: z,
          file: FILES.charAt(x + 5),
          rank: rank,
          height: height,
          color: ((x - y) % 3 + 3) % 3,
          name: FILES.charAt(x + 5) + rank
        });
      }
    }
  })();

  function at(x, y) {
    var i = INDEX[x + ',' + y];
    return i === undefined ? -1 : i;
  }

  function byName(name) {
    var x = FILES.indexOf(name.charAt(0)) - 5;
    if (x < -5 || x > 5) return -1;
    return at(x, 6 - parseInt(name.slice(1), 10) - Math.max(0, x));
  }

  /* ------------------------------------------------------------------ *
   * the start
   * ------------------------------------------------------------------ */

  var SETUP = {
    b1: 'P', c1: 'R', d1: 'N', e1: 'Q', f1: 'B', g1: 'K', h1: 'N', i1: 'R', k1: 'P',
    c2: 'P', d3: 'P', e4: 'P', f5: 'P', g4: 'P', h3: 'P', i2: 'P', f2: 'B', f3: 'B',
    b7: 'p', c7: 'p', d7: 'p', e7: 'p', f7: 'p', g7: 'p', h7: 'p', i7: 'p', k7: 'p',
    c8: 'r', i8: 'r', d9: 'n', f9: 'b', h9: 'n',
    e10: 'q', f10: 'b', g10: 'k', f11: 'b'
  };

  var START = (function () {
    var cells = [];
    for (var i = 0; i < CELLS.length; i += 1) cells.push('.');
    for (var name in SETUP) {
      if (Object.prototype.hasOwnProperty.call(SETUP, name)) cells[byName(name)] = SETUP[name];
    }
    return cells.join('');
  })();

  // every pawn may take two steps from the cell it started on
  var HOME = (function () {
    var map = {};
    for (var name in SETUP) {
      if (!Object.prototype.hasOwnProperty.call(SETUP, name)) continue;
      if (SETUP[name] !== 'P' && SETUP[name] !== 'p') continue;
      // remember whose pawn started there: a white pawn that has walked onto
      // a black pawn's home cell does not get a double step
      map[byName(name)] = SETUP[name];
    }
    return map;
  })();

  function isWhite(piece) { return piece !== '.' && piece === piece.toUpperCase(); }
  function sameSide(a, b) { return isWhite(a) === isWhite(b); }
  function typeOf(piece) { return piece === '.' ? '' : piece.toLowerCase(); }

  /* ------------------------------------------------------------------ *
   * moves
   * ------------------------------------------------------------------ */

  /** Cells a piece attacks. Pawns attack only their two capture cells. */
  function attacks(board, from) {
    var piece = board.charAt(from);
    var out = [];
    if (piece === '.') return out;
    var white = isWhite(piece);
    var type = typeOf(piece);
    var c = CELLS[from];
    var i;
    var d;

    function ray(dirs) {
      for (var k = 0; k < dirs.length; k += 1) {
        var dx = dirs[k][0];
        var dy = dirs[k][1];
        var x = c.x + dx;
        var y = c.y + dy;
        for (;;) {
          var j = at(x, y);
          if (j < 0) break;
          out.push(j);
          if (board.charAt(j) !== '.') break;
          x += dx;
          y += dy;
        }
      }
    }

    function steps(dirs) {
      for (var k = 0; k < dirs.length; k += 1) {
        var j = at(c.x + dirs[k][0], c.y + dirs[k][1]);
        if (j >= 0) out.push(j);
      }
    }

    if (type === 'r') ray(EDGE);
    else if (type === 'b') ray(CORNER);
    else if (type === 'q') { ray(EDGE); ray(CORNER); }
    // the king steps along edges and through corners, so it reaches all twelve
    else if (type === 'k') { steps(EDGE); steps(CORNER); }
    else if (type === 'n') steps(JUMP);
    else if (type === 'p') {
      var ring = white ? 0 : 3;
      d = EDGE[(ring + 5) % 6];
      var a = at(c.x + d[0], c.y + d[1]);
      if (a >= 0) out.push(a);
      d = EDGE[(ring + 1) % 6];
      var b = at(c.x + d[0], c.y + d[1]);
      if (b >= 0) out.push(b);
    }
    return out;
  }

  /** Is `cell` attacked by the given side? */
  function attacked(board, cell, byWhite) {
    for (var i = 0; i < board.length; i += 1) {
      var piece = board.charAt(i);
      if (piece === '.' || isWhite(piece) !== byWhite) continue;
      if (attacks(board, i).indexOf(cell) !== -1) return true;
    }
    return false;
  }

  function kingOf(board, white) {
    var want = white ? 'K' : 'k';
    for (var i = 0; i < board.length; i += 1) if (board.charAt(i) === want) return i;
    return -1;
  }

  function inCheck(board, white) {
    var king = kingOf(board, white);
    if (king < 0) return false;
    return attacked(board, king, !white);
  }

  function promotes(cell, white) {
    var c = CELLS[cell];
    return white ? c.rank === c.height : c.rank === 1;
  }

  /**
   * Every move the piece on `from` could make, before king safety. `ep` is the
   * cell a pawn may capture into, or -1.
   */
  function pseudo(board, from, ep) {
    var piece = board.charAt(from);
    var out = [];
    if (piece === '.') return out;
    var white = isWhite(piece);
    var type = typeOf(piece);
    var c = CELLS[from];

    function add(to, extra) {
      var target = board.charAt(to);
      if (target !== '.' && sameSide(target, piece)) return;
      if (type === 'p' && promotes(to, white)) {
        out.push({ from: from, to: to, promo: 'q' });
        out.push({ from: from, to: to, promo: 'r' });
        out.push({ from: from, to: to, promo: 'b' });
        out.push({ from: from, to: to, promo: 'n' });
        return;
      }
      var move = { from: from, to: to, promo: null };
      if (extra) move.ep = true;
      out.push(move);
    }

    function ray(dirs) {
      for (var k = 0; k < dirs.length; k += 1) {
        var x = c.x + dirs[k][0];
        var y = c.y + dirs[k][1];
        for (;;) {
          var j = at(x, y);
          if (j < 0) break;
          var target = board.charAt(j);
          if (target === '.') out.push({ from: from, to: j, promo: null });
          else {
            if (!sameSide(target, piece)) out.push({ from: from, to: j, promo: null });
            break;
          }
          x += dirs[k][0];
          y += dirs[k][1];
        }
      }
    }

    function steps(dirs) {
      for (var k = 0; k < dirs.length; k += 1) {
        var j = at(c.x + dirs[k][0], c.y + dirs[k][1]);
        if (j >= 0) add(j);
      }
    }

    if (type === 'r') ray(EDGE);
    else if (type === 'b') ray(CORNER);
    else if (type === 'q') { ray(EDGE); ray(CORNER); }
    // the king steps along edges and through corners, so it reaches all twelve
    else if (type === 'k') { steps(EDGE); steps(CORNER); }
    else if (type === 'n') steps(JUMP);
    else if (type === 'p') {
      var ring = white ? 0 : 3;
      var forward = EDGE[ring];
      var one = at(c.x + forward[0], c.y + forward[1]);
      if (one >= 0 && board.charAt(one) === '.') {
        add(one);
        // two steps, from home only, and never the middle pawns
        if (HOME[from] === piece) {
          var two = at(c.x + forward[0] * 2, c.y + forward[1] * 2);
          if (two >= 0 && board.charAt(two) === '.') add(two);
        }
      }
      for (var s = -1; s <= 1; s += 2) {
        var d = EDGE[(ring + s + 6) % 6];
        var j = at(c.x + d[0], c.y + d[1]);
        if (j < 0) continue;
        var target = board.charAt(j);
        if (target !== '.' && !sameSide(target, piece)) {
          add(j);
        } else if (target === '.' && j === ep) {
          add(j, true);
        }
      }
    }
    return out;
  }

  /** Play a move and return the new board string. */
  function play(board, move, ep) {
    var cells = board.split('');
    var piece = cells[move.from];
    var white = isWhite(piece);
    cells[move.from] = '.';

    // en passant takes a pawn that is not standing on the target cell
    if (typeOf(piece) === 'p' && cells[move.to] === '.' && move.to === ep) {
      var back = white ? EDGE[3] : EDGE[0];
      var victim = at(CELLS[move.to].x + back[0], CELLS[move.to].y + back[1]);
      if (victim >= 0) cells[victim] = '.';
    }

    cells[move.to] = move.promo
      ? (white ? move.promo.toUpperCase() : move.promo)
      : piece;
    return cells.join('');
  }

  /** The cell a pawn skipped over, for en passant, or -1. */
  function passedCell(board, move) {
    var piece = board.charAt(move.from);
    if (typeOf(piece) !== 'p') return -1;
    var from = CELLS[move.from];
    var to = CELLS[move.to];
    if (Math.abs(from.rank - to.rank) !== 2) return -1;
    var forward = isWhite(piece) ? EDGE[0] : EDGE[3];
    return at(from.x + forward[0], from.y + forward[1]);
  }

  /** All legal moves for a side. */
  function legalMoves(board, white, ep) {
    var out = [];
    for (var i = 0; i < board.length; i += 1) {
      var piece = board.charAt(i);
      if (piece === '.' || isWhite(piece) !== white) continue;
      var moves = pseudo(board, i, ep);
      for (var k = 0; k < moves.length; k += 1) {
        var move = moves[k];
        var next = play(board, move, ep);
        if (!inCheck(next, white)) out.push(move);
      }
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   * drawing
   * ------------------------------------------------------------------ */

  var SQ3 = Math.sqrt(3);
  // one hex radius in board units. big enough that glyphs are drawn at a sane
  // size instead of being scaled up from a pixel and a half
  var U = 100;
  var PIECE_FONT = 126;
  var wrap = null;
  var fitter = null;
  var ticker = null;
  var GLYPH = {
    k: '\u265A', q: '\u265B', r: '\u265C', b: '\u265D', n: '\u265E', p: '\u265F'
  };

  /** True when the board is turned so the local player sits at the bottom. */
  function flipped() {
    return Boolean(state) && mySide() === 'b';
  }

  /** Board position in view units, before the board is turned. */
  function rawCentre(cell) {
    return { x: U * 1.5 * cell.x, y: U * SQ3 * (cell.z + cell.x / 2) };
  }

  /**
   * Board position as drawn. The setup puts white at the top of the raw
   * coordinates, so it gets one half turn to sit at the bottom, and the black
   * player's view gets a second one. A hexagon board is unchanged by a half
   * turn, so every cell lands on another cell and the glyphs stay upright.
   */
  function centre(cell) {
    var p = rawCentre(cell);
    var turn = flipped() ? 1 : -1;
    return { x: turn * p.x, y: turn * p.y };
  }

  var BOUNDS = (function () {
    var minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
    for (var i = 0; i < CELLS.length; i += 1) {
      var c = rawCentre(CELLS[i]);
      minX = Math.min(minX, c.x - U);
      maxX = Math.max(maxX, c.x + U);
      minY = Math.min(minY, c.y - U * SQ3 / 2);
      maxY = Math.max(maxY, c.y + U * SQ3 / 2);
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  })();

  function hexPoints(cx, cy, r) {
    var pts = [];
    for (var i = 0; i < 6; i += 1) {
      var angle = (Math.PI / 3) * i;
      pts.push((cx + r * Math.cos(angle)).toFixed(2) + ',' + (cy + r * Math.sin(angle)).toFixed(2));
    }
    return pts.join(' ');
  }

  /* ------------------------------------------------------------------ *
   * module state
   * ------------------------------------------------------------------ */

  var api = null;
  var root = null;
  var state = null;
  var board = '';
  var side = 'w';
  var ep = -1;
  var selected = -1;
  var targets = {};
  var pending = null; // a promotion waiting on a choice
  var svg = null;
  var overlay = null;

  function me() { return api.me(); }
  function opponent() { return api.opponent(); }
  function mySide() { return state && state.host && state.host.id === me().id ? 'w' : 'b'; }
  function isMyTurn() {
    return Boolean(state) && state.phase === 'playing' && state.side === mySide();
  }

  function load(next) {
    state = next;
    board = String(next.board || START);
    side = next.side === 'b' ? 'b' : 'w';
    ep = typeof next.ep === 'number' ? next.ep : -1;
    selected = -1;
    targets = {};
  }

  /* ------------------------------------------------------------------ *
   * render
   * ------------------------------------------------------------------ */

  /** Size the board in pixels from the box it sits in. */
  function fit() {
    if (!svg || !wrap) return;
    var box = wrap.getBoundingClientRect();
    var vb = svg.viewBox && svg.viewBox.baseVal;
    if (!box.width || !box.height || !vb || !vb.width || !vb.height) return;
    var scale = Math.min(box.width / vb.width, box.height / vb.height);
    if (!isFinite(scale) || scale <= 0) return;
    svg.setAttribute('width', Math.round(vb.width * scale));
    svg.setAttribute('height', Math.round(vb.height * scale));
  }

  function render() {
    if (!svg || !state) return;
    try {
      draw();
    } catch (err) {
      // never leave a silent black stage behind
      console.error('hex board failed to draw', err);
      if (root) {
        root.innerHTML = '<div class="game"><div class="hud"></div>' +
          '<div class="hex-wrap"><div class="stage-error">The board could not be drawn on this browser.<br>' +
          '<span>' + esc(String(err && err.message || err)) + '</span></div></div></div>';
      }
    }
  }

  /* ------------------------------------------------------------------ *
   * clock
   * ------------------------------------------------------------------ */

  function clockOn() {
    return Boolean(state && state.clock && state.clock.w != null);
  }

  /** What each side has left right now, counting the running side down. */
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
    // a stopped clock has no "since", so fall back to the stored figures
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

  /** The running side loses when its clock reaches zero. */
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
    render();
    if (capture) api.sound('capture');
    else api.sound('move');
    if (next.phase === 'over') resultSound(next);
    else if (next.check) api.sound('check');
    api.setState(next);
  }

  /** Win, loss or draw, played once for each side. */
  function resultSound(next) {
    if (!next || next.phase !== 'over') return;
    if (next.winner && next.winner === me().id) api.sound('win');
    else if (next.winner) api.sound('lose');
    else api.sound('draw');
  }

  function draw() {
    var white = side === 'w';
    var checkCell = inCheck(board, white) ? kingOf(board, white) : -1;
    var last = state.last || null;
    var html = '';

    html += '<g class="hex-cells">';
    for (var i = 0; i < CELLS.length; i += 1) {
      var cell = CELLS[i];
      var p = centre(cell);
      var cls = 'hex c' + cell.color;
      if (selected === i) cls += ' sel';
      if (last && (last.from === i || last.to === i)) cls += ' last';
      if (checkCell === i) cls += ' check';
      html += '<polygon class="' + cls + '" points="' + hexPoints(p.x, p.y, U * 0.985) + '" data-i="' + i + '"></polygon>';
    }
    html += '</g>';

    html += '<g class="hex-marks">';
    for (var t in targets) {
      if (!Object.prototype.hasOwnProperty.call(targets, t)) continue;
      var tc = centre(CELLS[+t]);
      var occupied = board.charAt(+t) !== '.';
      html += occupied
        ? '<circle class="hex-ring" cx="' + tc.x.toFixed(2) + '" cy="' + tc.y.toFixed(2) + '" r="' + (U * 0.72) + '"></circle>'
        : '<circle class="hex-dot" cx="' + tc.x.toFixed(2) + '" cy="' + tc.y.toFixed(2) + '" r="' + (U * 0.19) + '"></circle>';
    }
    html += '</g>';

    // a disc under each glyph. it carries the contrast, so the glyph itself is
    // plain filled text: stroking text at this size is what made the board fail
    // to paint on some machines
    html += '<g class="hex-pieces">';
    for (var j = 0; j < CELLS.length; j += 1) {
      var piece = board.charAt(j);
      if (piece === '.') continue;
      var pc = centre(CELLS[j]);
      var tone = isWhite(piece) ? 'w' : 'b';
      // the piece set draws its own outline, so the disc is only a shadow now
      html += '<g class="piece ' + tone + '">' +
        '<ellipse class="piece-shadow" cx="' + pc.x.toFixed(2) + '" cy="' + (pc.y + U * 0.08).toFixed(2) +
        '" rx="' + (U * 0.44).toFixed(2) + '" ry="' + (U * 0.36).toFixed(2) + '"></ellipse>' +
        '<g data-i="' + j + '">' + art(piece, pc.x, pc.y, U * 1.32) + '</g>' +
        '</g>';
    }
    html += '</g>';

    svg.innerHTML = html;
    renderHud();
    if (state.phase === 'over') showResult();
  }

  var VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

  /** Material left for each side, the way a scoreboard shows it. */
  function material() {
    var out = { w: 0, b: 0 };
    for (var i = 0; i < board.length; i += 1) {
      var piece = board.charAt(i);
      if (piece === '.') continue;
      out[isWhite(piece) ? 'w' : 'b'] += VALUES[typeOf(piece)] || 0;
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

  /* ------------------------------------------------------------------ *
   * result card + confetti
   * ------------------------------------------------------------------ */

  function resultText() {
    var you = me();
    var them = opponent();
    if (state.phase !== 'over') return null;
    if (state.winner === null || state.winner === undefined) {
      return { title: 'Draw', sub: state.reason || 'Nobody could break through.', win: false };
    }
    if (state.winner === you.id) {
      return { title: 'You won', sub: state.reason || 'Well played.', win: true };
    }
    return {
      title: (them ? them.name : 'Your opponent') + ' won',
      sub: state.reason || 'Next one is yours.',
      win: false
    };
  }

  function showResult() {
    var info = resultText();
    if (!info || !wrap) return;
    if (document.getElementById('hex-result')) return;
    var m = material();
    var layer = document.createElement('div');
    layer.className = 'result-layer';
    layer.id = 'hex-result';
    layer.innerHTML =
      (info.win ? '<canvas id="confetti"></canvas>' : '') +
      '<div class="result-card">' +
        '<div class="result-eyebrow">Game over</div>' +
        '<h2 class="result-title">' + esc(info.title) + '</h2>' +
        '<p class="result-sub">' + esc(info.sub) + '</p>' +
        '<div class="result-score"><span>White ' + m.w + '</span><span>Black ' + m.b + '</span></div>' +
        '<div class="result-actions">' +
          '<button class="btn btn-ghost" type="button" id="result-close">Board</button>' +
          '<button class="btn btn-primary" type="button" id="result-leave">Leave</button>' +
        '</div>' +
      '</div>';
    wrap.appendChild(layer);
    var close = layer.querySelector('#result-close');
    if (close) close.addEventListener('click', function () { layer.remove(); });
    var leave = layer.querySelector('#result-leave');
    if (leave) leave.addEventListener('click', function () { api.onExit(); });
    if (info.win) confetti(layer.querySelector('#confetti'));
  }

  /** A short burst, drawn once and thrown away. Nothing runs after it ends. */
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

  /** The shared piece set, drawn into a hex. */
  function art(piece, cx, cy, size) {
    if (window.WirePartyPieces) return window.WirePartyPieces.draw(piece, cx, cy, size);
    return '';
  }

  function renderHud() {
    var hud = document.getElementById('hex-hud');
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
        '<span class="hud-meta"><span class="hud-name">' + esc(them ? them.name : 'Waiting') + pointsHtml(mySide() === 'w' ? 'b' : 'w') + '</span>' +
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
          : '<b>Your move.</b> Click a piece, then a marked cell.';
      } else {
        hint.innerHTML = 'Waiting for <b>' + esc(them ? them.name : 'your opponent') + '</b>';
      }
    }
    if (pill) {
      pill.className = 'turn-pill' + (yourTurn ? ' live' : '');
      pill.textContent = state.phase === 'over' ? 'Game over' : yourTurn ? 'Your move' : 'Their move';
    }
  }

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

  /* ------------------------------------------------------------------ *
   * playing
   * ------------------------------------------------------------------ */

  function movesFrom(cell) {
    var all = legalMoves(board, side === 'w', ep);
    return all.filter(function (m) { return m.from === cell; });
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
        // a promotion shows one target; the piece is chosen afterwards
        if (!targets[m.to] || m.promo === 'q') targets[m.to] = m;
      });
      render();
      return;
    }

    selected = -1;
    targets = {};
    render();
  }

  function commit(move) {
    pending = null;
    hidePromotion();
    var piece = board.charAt(move.from);
    var white = isWhite(piece);
    var them = state.host.id === me().id ? state.guest : state.host;
    var next = clone(state);

    next.board = play(board, move, ep);
    next.ep = passedCell(board, move);
    next.side = white ? 'b' : 'w';
    next.turn = them ? them.id : state.host.id;
    next.last = { from: move.from, to: move.to };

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
        render();
        api.setState(next);
        return;
      }
    }

    var capture = board.charAt(move.to) !== '.' || move.to === ep;
    next.halfmove = (typeOf(piece) === 'p' || capture) ? 0 : (state.halfmove || 0) + 1;
    next.check = false;

    var replies = legalMoves(next.board, !white, next.ep);
    if (!replies.length) {
      next.phase = 'over';
      if (inCheck(next.board, !white)) {
        next.winner = me().id;
        next.reason = 'Checkmate.';
      } else {
        next.winner = null;
        next.reason = 'Stalemate.';
      }
    } else if (next.halfmove >= 100) {
      next.phase = 'over';
      next.winner = null;
      next.reason = 'Fifty moves without a pawn move or a capture.';
    } else {
      next.check = inCheck(next.board, !white);
    }

    next.updatedAt = Date.now();
    load(next);
    render();
    api.setState(next);
  }

  function showPromotion(move) {
    if (!overlay) return;
    var white = isWhite(board.charAt(move.from));
    var options = ['q', 'r', 'b', 'n'].map(function (p) {
      return '<button class="promo-btn" data-p="' + p + '" type="button">' + GLYPH[p] + '</button>';
    }).join('');
    overlay.innerHTML =
      '<div class="overlay-card promo">' +
        '<div class="overlay-eyebrow">Promotion</div>' +
        '<p class="overlay-sub">Your pawn reached the far edge.</p>' +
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

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  /* ------------------------------------------------------------------ *
   * mount
   * ------------------------------------------------------------------ */

  /* ------------------------------------------------------------------ *
   * dragging
   *
   * The disc is picked up with the pointer and dropped on the hex it lands
   * on, so a move is one gesture. A tap still works the old way.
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

  function unitScale() {
    var box = svg && svg.getBoundingClientRect();
    var vb = svg && svg.viewBox && svg.viewBox.baseVal;
    if (!box || !box.width || !vb || !vb.width) return 1;
    return vb.width / box.width;
  }

  function markDrop(cell) {
    if (cell === dropCell || !svg) return;
    dropCell = cell;
    svg.querySelectorAll('.hex.drop').forEach(function (el) { el.classList.remove('drop'); });
    if (cell >= 0 && targets[cell]) {
      var hex = svg.querySelector('.hex[data-i="' + cell + '"]');
      if (hex) hex.classList.add('drop');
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
    var inner = svg.querySelector('.hex-piece-text[data-i="' + cell + '"], .piece [data-i="' + cell + '"]');
    drag = {
      from: cell,
      node: inner ? inner.closest('.piece') : null,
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
    if (!lifted.moved) return;

    justDragged = Date.now();
    var cell = cellUnder(event.clientX, event.clientY);
    var move = cell >= 0 && cell !== lifted.from ? targets[cell] : null;
    if (!move) { render(); return; }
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
    render();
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
        '<div class="hud" id="hex-hud"></div>' +
        '<div class="hex-wrap" id="hex-wrap">' +
          '<svg id="hex-board" viewBox="' +
            (BOUNDS.x - U * 0.2) + ' ' + (BOUNDS.y - U * 0.2) + ' ' + (BOUNDS.w + U * 0.4) + ' ' + (BOUNDS.h + U * 0.4) +
            '" role="img" aria-label="Hexagonal chess board"></svg>' +
          '<div class="overlay" id="hex-overlay" hidden></div>' +
        '</div>' +
        '<div class="foot">' +
          '<div class="foot-hint" id="foot-hint"></div>' +
          '<div class="foot-right">' +
            '<button class="btn btn-quiet" type="button" id="game-leave">Leave</button>' +
            '<span class="turn-pill" id="turn-pill">Your move</span>' +
          '</div>' +
        '</div>' +
      '</div>';

    svg = document.getElementById('hex-board');
    overlay = document.getElementById('hex-overlay');
    wrap = document.getElementById('hex-wrap');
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
    render();
    if (ticker) clearInterval(ticker);
    ticker = setInterval(tick, 250);

    return {
      update: function (next) {
        if (!next || !next.board) return;
        var before = state ? state.board : null;
        var wasOver = Boolean(state && state.phase === 'over');
        load(next);
        render();
        // a move from the other side arrives as a new board, not as a commit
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
   * registration
   * ------------------------------------------------------------------ */

  window.WirePartyGames = window.WirePartyGames || {};
  window.WirePartyGames.hex = {
    id: 'hex',
    name: 'Hexagonal Chess',
    blurb: "Gliński's 91 cell board. Three bishops, nine pawns, no castling.",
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
        ep: -1,
        halfmove: 0,
        last: null,
        check: false,
        turn: host.id,
        winner: null,
        reason: '',
        clock: ms > 0 ? { w: ms, b: ms, since: Date.now() } : null
      };
    },
    mount: mount,
    rules: {
      CELLS: CELLS,
      START: START,
      byName: byName,
      at: at,
      attacks: attacks,
      attacked: attacked,
      inCheck: inCheck,
      kingOf: kingOf,
      legalMoves: legalMoves,
      pseudo: pseudo,
      play: play,
      passedCell: passedCell,
      promotes: promotes,
      centre: centre,
      isWhite: isWhite
    }
  };
})();
