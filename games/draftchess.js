/**
 * Draft Chess: an ordinary 8x8 board, but nobody starts with an army.
 *
 * Before the first move each player builds their own back rank from 40 points.
 * A king is free and required. Queens cost 8, rooks 5, bishops and knights 3,
 * pawns 1. Eight squares, so a rank can be four queens and a rook with points to
 * spare, or the ordinary army and change, or anything between. Points left over
 * are lost, and empty squares are allowed.
 *
 * The rank in front of the drafted line is eight free pawns, the same as an
 * ordinary game, so the draft is about the pieces behind the wall.
 *
 * Neither side sees the other's rank until both are in: each draft is written
 * to its own key, and the board is only built once both exist.
 *
 * Castling works the ordinary way, which means it only exists if the draft put
 * a king on e1 and a rook on a1 or h1. Pawns on the back rank may step two, and
 * en passant applies to that step.
 *
 * Board string is 64 characters, index = rank * 8 + file, so 0 is a1 and 63 is
 * h8. Upper case is white.
 */
(function () {
  'use strict';

  var SIZE = 8;
  var FILES = 'abcdefgh';
  var GLYPH = { k: '\u265A', q: '\u265B', r: '\u265C', b: '\u265D', n: '\u265E', p: '\u265F' };
  var COST = { k: 0, q: 8, r: 5, b: 3, n: 3, p: 1 };
  var VALUE = { k: 0, q: 8, r: 5, b: 3, n: 3, p: 1 };
  var BUDGET = 30;
  var POINTS_MIN = 10;
  var POINTS_MAX = 60;
  var CELL = 100;
  var PAD = 10;
  var EMPTY = '................................................................';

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
    for (var i = 0; i < lines.length; i += 1) {
      for (var step = 1; step < SIZE; step += 1) {
        var nx = x + lines[i][0] * step;
        var ny = y + lines[i][1] * step;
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

  function homeRank(white) { return white ? 0 : SIZE - 1; }

  /** The free pawn wall sits one rank in front of the drafted line. */
  function pawnHome(white) { return white ? 1 : SIZE - 2; }

  /** Rights as they exist on a fresh board built from these ranks. */
  function rightsFrom(board) {
    var rights = { wK: false, wQ: false, bK: false, bQ: false };
    var sets = [
      { white: true, king: indexOf(4, 0), kSide: indexOf(7, 0), qSide: indexOf(0, 0), K: 'K', R: 'R' },
      { white: false, king: indexOf(4, 7), kSide: indexOf(7, 7), qSide: indexOf(0, 7), K: 'k', R: 'r' }
    ];
    sets.forEach(function (s) {
      if (board.charAt(s.king) !== s.K) return;
      var prefix = s.white ? 'w' : 'b';
      if (board.charAt(s.kSide) === s.R) rights[prefix + 'K'] = true;
      if (board.charAt(s.qSide) === s.R) rights[prefix + 'Q'] = true;
    });
    return rights;
  }

  /** Moves without asking whether they leave the king in check. */
  function pseudo(board, white, ep) {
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
        var last = white ? SIZE - 1 : 0;
        if (onBoard(x, one) && at(board, indexOf(x, one)) === '.') {
          out.push({ from: i, to: indexOf(x, one), promo: one === last ? 'q' : '' });
          var two = y + forward * 2;
          // a pawn on the wall gets the usual first step of two
          // two square step from there
          if (y === pawnHome(white) && onBoard(x, two) && at(board, indexOf(x, two)) === '.') {
            out.push({ from: i, to: indexOf(x, two), promo: '', double: true });
          }
        }
        [-1, 1].forEach(function (dx) {
          var tx = x + dx;
          if (!onBoard(tx, one)) return;
          var to = indexOf(tx, one);
          var target = at(board, to);
          if (target !== '.' && isWhite(target) !== white) {
            out.push({ from: i, to: to, promo: one === last ? 'q' : '' });
          } else if (to === ep) {
            out.push({ from: i, to: to, promo: '', enPassant: true });
          }
        });
        continue;
      }

      attacksFrom(board, i).forEach(function (to) {
        var target = at(board, to);
        if (target !== '.' && isWhite(target) === white) return;
        out.push({ from: i, to: to });
      });
    }
    return out;
  }

  /** Castling, which only exists when the draft put the pieces in place. */
  function castles(board, white, rights) {
    var out = [];
    if (!rights) return out;
    var y = homeRank(white);
    var king = indexOf(4, y);
    var K = white ? 'K' : 'k';
    var R = white ? 'R' : 'r';
    if (board.charAt(king) !== K) return out;
    if (attacked(board, king, !white)) return out;

    if (rights[white ? 'wK' : 'bK'] &&
        board.charAt(indexOf(7, y)) === R &&
        board.charAt(indexOf(5, y)) === '.' &&
        board.charAt(indexOf(6, y)) === '.' &&
        !attacked(board, indexOf(5, y), !white) &&
        !attacked(board, indexOf(6, y), !white)) {
      out.push({ from: king, to: indexOf(6, y), castle: 'k' });
    }
    if (rights[white ? 'wQ' : 'bQ'] &&
        board.charAt(indexOf(0, y)) === R &&
        board.charAt(indexOf(1, y)) === '.' &&
        board.charAt(indexOf(2, y)) === '.' &&
        board.charAt(indexOf(3, y)) === '.' &&
        !attacked(board, indexOf(3, y), !white) &&
        !attacked(board, indexOf(2, y), !white)) {
      out.push({ from: king, to: indexOf(2, y), castle: 'q' });
    }
    return out;
  }

  function apply(board, move) {
    var chars = board.split('');
    var piece = chars[move.from];
    var white = isWhite(piece);
    var y = rankOf(move.from);

    chars[move.from] = '.';
    if (move.enPassant) {
      chars[indexOf(fileOf(move.to), rankOf(move.from))] = '.';
    }
    if (move.castle === 'k') chars[indexOf(5, y)] = white ? 'R' : 'r';
    if (move.castle === 'q') chars[indexOf(3, y)] = white ? 'R' : 'r';
    if (move.castle === 'k') chars[indexOf(7, y)] = '.';
    if (move.castle === 'q') chars[indexOf(0, y)] = '.';

    chars[move.to] = move.promo ? (white ? move.promo.toUpperCase() : move.promo) : piece;
    return chars.join('');
  }

  /** Rights after a move: a king or a rook leaving home, or a rook taken there. */
  function nextRights(rights, move, piece, board) {
    var next = { wK: rights.wK, wQ: rights.wQ, bK: rights.bK, bQ: rights.bQ };
    var white = isWhite(piece);
    if (typeOf(piece) === 'k') {
      if (white) { next.wK = false; next.wQ = false; }
      else { next.bK = false; next.bQ = false; }
    }
    var homes = {
      0: ['wQ'], 7: ['wK'], 56: ['bQ'], 63: ['bK']
    };
    if (homes[move.from]) homes[move.from].forEach(function (k) { next[k] = false; });
    if (homes[move.to]) homes[move.to].forEach(function (k) { next[k] = false; });
    return next;
  }

  function nextEp(move, piece) {
    if (typeOf(piece) !== 'p' || !move.double) return -1;
    return indexOf(fileOf(move.from), (rankOf(move.from) + rankOf(move.to)) / 2);
  }

  function legalMoves(board, white, rights, ep) {
    var all = pseudo(board, white, ep).concat(castles(board, white, rights));
    return all.filter(function (move) {
      var after = apply(board, move);
      return !inCheck(after, white);
    });
  }

  function hasLegal(board, white, rights, ep) {
    return legalMoves(board, white, rights, ep).length > 0;
  }

  function pieceCount(board) {
    var n = 0;
    for (var i = 0; i < board.length; i += 1) if (board.charAt(i) !== '.') n += 1;
    return n;
  }

  function material(board, white) {
    var total = 0;
    for (var i = 0; i < board.length; i += 1) {
      var piece = board.charAt(i);
      if (piece === '.' || isWhite(piece) !== white) continue;
      total += VALUE[typeOf(piece)] || 0;
    }
    return total;
  }

  /** Turn a pair of ranks into a board string. */
  function buildBoard(whiteRank, blackRank) {
    var chars = EMPTY.split('');
    for (var f = 0; f < SIZE; f += 1) {
      var w = String(whiteRank || '').charAt(f);
      var b = String(blackRank || '').charAt(f);
      if (w && w !== '.') chars[indexOf(f, 0)] = w.toUpperCase();
      if (b && b !== '.') chars[indexOf(f, 7)] = b.toLowerCase();
      // the pawn wall is not part of the draft: it is free and always there
      chars[indexOf(f, 1)] = 'P';
      chars[indexOf(f, 6)] = 'p';
    }
    return chars.join('');
  }

  /** What a rank costs, and whether it is legal to submit. */
  function draftCost(rank, budget) {
    var cap = typeof budget === 'number' && budget > 0 ? budget : BUDGET;
    var text = String(rank || '');
    var spent = 0;
    var kings = 0;
    for (var i = 0; i < text.length; i += 1) {
      var piece = text.charAt(i);
      if (piece === '.') continue;
      spent += COST[piece.toLowerCase()] || 0;
      if (piece.toLowerCase() === 'k') kings += 1;
    }
    return { spent: spent, kings: kings, left: cap - spent };
  }

  /* ------------------------------------------------------------------ *
   * module state
   * ------------------------------------------------------------------ */

  var api = null;
  var root = null;
  var state = null;
  var svg = null;
  var wrap = null;
  var stageEl = null;
  var fitter = null;
  var ticker = null;
  var overlay = null;

  var board = EMPTY;
  var side = 'w';
  var rights = { wK: false, wQ: false, bK: false, bQ: false };
  var ep = -1;
  var selected = -1;
  var targets = {};
  var pending = null;

  var myRank = '........';
  var held = '';
  var building = 0;
  var lastSounded = '';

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
    board = String(next.board || EMPTY);
    side = next.side === 'b' ? 'b' : 'w';
    rights = next.castling || rightsFrom(board);
    ep = typeof next.ep === 'number' ? next.ep : -1;
    selected = -1;
    targets = {};
  }

  /* ------------------------------------------------------------------ *
   * the board
   * ------------------------------------------------------------------ */

  function turned() { return Boolean(state) && mySide() === 'b'; }

  function squareX(file) { return PAD + (turned() ? SIZE - 1 - file : file) * CELL; }

  function squareY(rank) { return PAD + (turned() ? rank : SIZE - 1 - rank) * CELL; }

  function square(i) { return { x: squareX(fileOf(i)), y: squareY(rankOf(i)) }; }

  function draw() {
    if (!svg) return;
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
  }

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

  /* ------------------------------------------------------------------ *
   * the draft
   * ------------------------------------------------------------------ */

  /** What this table is playing for: the host picks it, 30 unless they said. */
  function budget() {
    var want = state && state.points ? parseInt(state.points, 10) : 0;
    if (!want || !isFinite(want)) return BUDGET;
    return Math.max(POINTS_MIN, Math.min(POINTS_MAX, want));
  }

  function draftLeft() {
    return budget() - draftCost(myRank, budget()).spent;
  }

  function slotFile(slot) { return turned() ? SIZE - 1 - slot : slot; }

  function rankAt(file) { return myRank.charAt(file); }

  function setRank(file, piece) {
    var chars = myRank.split('');
    while (chars.length < SIZE) chars.push('.');
    chars[file] = piece;
    myRank = chars.slice(0, SIZE).join('');
  }

  function placedKing() {
    return myRank.indexOf('K') >= 0;
  }

  function trayHtml() {
    var left = draftLeft();
    var order = ['K', 'Q', 'R', 'B', 'N', 'P'];
    var names = { K: 'King', Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight', P: 'Pawn' };
    return '<div class="dc-tray">' + order.map(function (type) {
      var cost = COST[type.toLowerCase()];
      var off = cost > left || (type === 'K' && placedKing());
      return '<button class="dc-piece' + (held === type ? ' held' : '') + (off ? ' off' : '') + '" type="button" ' +
        'data-piece="' + type + '"' + (off ? ' disabled' : '') + '>' +
        '<span class="dc-glyph">' + pieceIcon(type.toLowerCase(), 26) + '</span>' +
        '<span class="dc-cost">' + (type === 'K' ? 'free' : cost) + '</span>' +
        '<span class="dc-name">' + names[type] + '</span>' +
      '</button>';
    }).join('') + '</div>';
  }

  function rankHtml() {
    var html = '<div class="dc-rank">';
    for (var slot = 0; slot < SIZE; slot += 1) {
      var file = slotFile(slot);
      var piece = rankAt(file);
      var tone = piece === '.' ? '' : ' w';
      html += '<div class="dc-cell">' +
        '<button class="dc-slot' + (piece === '.' ? '' : tone) + '" type="button" data-file="' + file + '">' +
          (piece === '.' ? '' : '<span class="dc-glyph">' + pieceIcon(piece, 34) + '</span>') +
          '<span class="dc-file">' + FILES.charAt(file) + '</span>' +
        '</button>' +
        (piece === '.' ? '' :
          '<button class="dc-clear" type="button" data-clear="' + file + '" ' +
            'aria-label="Remove the piece on ' + FILES.charAt(file) + '1" title="Remove and get the points back">' +
            '<svg viewBox="0 0 12 12" width="9" height="9" aria-hidden="true">' +
              '<path d="M2 2 L10 10 M10 2 L2 10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
            '</svg>' +
          '</button>') +
      '</div>';
    }
    html += '</div>';
    return html;
  }

  function renderDraft() {
    if (!stageEl) return;
    var submitted = Boolean(state.draft && state.draft[mySide()]);
    var them = opponent();
    var theirReady = Boolean(state.draft && state.draft[mySide() === 'w' ? 'b' : 'w']);
    var left = draftLeft();

    stageEl.innerHTML =
      '<div class="dc-draft">' +
        '<div class="dc-head">' +
          '<div>' +
            '<div class="dc-title">Build your back rank</div>' +
            '<div class="dc-sub">' + (submitted
              ? 'Locked in. ' + (theirReady ? 'Both ranks are in.' : 'Waiting for ' + esc(them ? them.name : 'them') + '.')
              : 'Fill the rank behind your free pawns. One square must be your king. Left over points are lost.') + '</div>' +
          '</div>' +
          '<div class="dc-points' + (left === 0 ? ' spent' : '') + '"><b>' + left + '</b>' +
          '<span>of ' + budget() + ' left</span></div>' +
        '</div>' +
        (submitted ? '' : trayHtml()) +
        rankHtml() +
        '<div class="dc-foot">' +
          '<div class="dc-note">' + (submitted ? '' : (placedKing()
            ? 'Eight pawns are already on the rank in front. Move pieces around until you lock in.'
            : 'A king is required.')) + '</div>' +
          '<button class="btn btn-primary" type="button" id="dc-ready"' + (submitted || !placedKing() ? ' disabled' : '') + '>' +
            (submitted ? 'Waiting' : 'Lock in') +
          '</button>' +
        '</div>' +
      '</div>';

    if (submitted) return;

    stageEl.querySelectorAll('.dc-piece').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var type = btn.getAttribute('data-piece');
        held = held === type ? '' : type;
        renderDraft();
      });
    });

    // the little cross on a filled square: take it off and hand the points back
    stageEl.querySelectorAll('.dc-clear').forEach(function (btn) {
      btn.addEventListener('click', function (event) {
        event.stopPropagation();
        setRank(parseInt(btn.getAttribute('data-clear'), 10), '.');
        renderDraft();
      });
    });

    stageEl.querySelectorAll('.dc-slot').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var file = parseInt(btn.getAttribute('data-file'), 10);
        var there = rankAt(file);
        if (there !== '.') {
          setRank(file, '.');
          if (held === '') held = '';
          renderDraft();
          return;
        }
        if (!held) return;
        if (COST[held.toLowerCase()] > draftLeft()) return;
        if (held === 'K' && placedKing()) return;
        setRank(file, held);
        if (held === 'K' || COST[held.toLowerCase()] > draftLeft()) held = '';
        renderDraft();
      });
    });

    var ready = stageEl.querySelector('#dc-ready');
    if (ready) ready.addEventListener('click', submitDraft);
  }

  function submitDraft() {
    if (!state || !state.drafting) return;
    if (placedKing() === false) return;
    if (draftCost(myRank, budget()).spent > budget()) return;
    var key = 'wp:' + api.code() + (mySide() === 'w' ? '-dw' : '-db');
    var value = { rank: myRank, at: Date.now() };
    try {
      window.wirestring.global.newGlobal(key, value, api.server());
      window.wirestring.global.setGlobal(key, value, api.server());
    } catch (err) { /* the write retries with the state */ }

    var next = clone(state);
    next.draft = { w: Boolean(state.draft && state.draft.w), b: Boolean(state.draft && state.draft.b) };
    next.draft[mySide()] = true;
    next.updatedAt = Date.now();
    api.sound('send');
    api.setState(next);
    load(next);
    render();
  }

  function readDraft(which) {
    var key = 'wp:' + api.code() + (which === 'w' ? '-dw' : '-db');
    var value = window.wirestring.global.getGlobal(key, api.server());
    if (!value || typeof value.rank !== 'string') return '';
    return value.rank;
  }

  /** The host turns two ranks into a board, once both are in. */
  function build() {
    if (!state || !state.drafting || state.board) return;
    if (!state.draft || !state.draft.w || !state.draft.b) return;
    if (state.host.id !== me().id) return;
    var wRank = readDraft('w');
    var bRank = readDraft('b');
    if (!wRank || !bRank) return;
    if (building && Date.now() - building < 4000) return;
    building = Date.now();

    var start = buildBoard(wRank, bRank);
    var startRights = rightsFrom(start);
    var next = clone(state);
    next.board = start;
    // two open ranks can add up to a position with no move in it at all
    if (!hasLegal(start, true, startRights, -1)) {
      next.phase = 'over';
      next.winner = null;
      next.reason = 'Both ranks cancelled out: no legal first move.';
      next.updatedAt = Date.now();
      api.setState(next);
      load(next);
      render();
      return;
    }
    next.drafting = false;
    next.phase = 'playing';
    next.side = 'w';
    next.turn = state.host.id;
    next.castling = startRights;
    next.ep = -1;
    next.halfmove = 0;
    next.last = null;
    next.check = false;
    next.winner = null;
    next.reason = '';
    if (state.clock) next.clock = { w: state.clock.w, b: state.clock.b, since: Date.now() };
    next.updatedAt = Date.now();
    api.setState(next);
    load(next);
    render();
  }

  /* ------------------------------------------------------------------ *
   * playing
   * ------------------------------------------------------------------ */

  function movesFrom(cell) {
    return legalMoves(board, side === 'w', rights, ep).filter(function (m) { return m.from === cell; });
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
    var captured = board.charAt(move.to) !== '.' || Boolean(move.enPassant);

    next.board = apply(board, move);
    next.castling = nextRights(rights, move, piece);
    next.ep = nextEp(move, piece);
    next.side = white ? 'b' : 'w';
    next.turn = them ? them.id : state.host.id;
    next.last = { from: move.from, to: move.to };
    next.halfmove = (typeOf(piece) === 'p' || captured) ? 0 : (state.halfmove || 0) + 1;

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
        resultSound(next);
        api.setState(next);
        return;
      }
    }

    var replies = legalMoves(next.board, !white, next.castling, next.ep);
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
    api.sound(captured ? 'capture' : 'move');
    if (next.phase === 'over') resultSound(next);
    else if (next.check) api.sound('check');
    api.setState(next);
  }

  function showPromotion(move) {
    if (!overlay) return;
    var white = isWhite(board.charAt(move.from));
    var options = ['q', 'r', 'b', 'n'].map(function (p) {
      return '<button class="promo-btn" data-p="' + p + '" type="button">' + pieceIcon(p, 30) + '</button>';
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

  /* ------------------------------------------------------------------ *
   * clocks
   * ------------------------------------------------------------------ */

  function clockOn() { return Boolean(state && state.clock && state.clock.w != null); }

  function clockLeft(now) {
    var c = state && state.clock;
    if (!c || !c.since) return null;
    var left = { w: c.w, b: c.b };
    left[state.side] = Math.max(0, c[state.side] - (now - c.since));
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
    if (state.drafting) {
      build();
      return;
    }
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
    api.setState(next);
  }

  /* ------------------------------------------------------------------ *
   * scoreboard
   * ------------------------------------------------------------------ */

  function pointsHtml(which) {
    var mine = material(board, which);
    var theirs = material(board, which === 'w' ? 'b' : 'w');
    var edge = mine - theirs;
    if (!edge) return '';
    return '<span class="hud-points">+' + edge + '</span>';
  }

  /** A single piece as its own little svg, for the tray and the rank row. */
  function pieceIcon(code, size) {
    var inner = window.WirePartyPieces ? window.WirePartyPieces.markup(code) : '';
    return '<svg viewBox="0 0 45 45" width="' + size + '" height="' + size + '" aria-hidden="true">' +
      inner + '</svg>';
  }

  /** The shared piece set, drawn to fill a square. */
  function art(piece, cx, cy, size) {
    if (window.WirePartyPieces) return window.WirePartyPieces.draw(piece, cx, cy, size);
    return '';
  }

  function renderHud() {
    var hud = document.getElementById('dc-hud');
    if (!hud || !state) return;
    var you = me();
    var them = opponent();
    var yourTurn = isMyTurn();
    var drafting = Boolean(state.drafting);
    var youReady = Boolean(state.draft && state.draft[mySide()]);
    var themReady = Boolean(state.draft && state.draft[mySide() === 'w' ? 'b' : 'w']);

    function sideName(s) { return s === 'w' ? 'white' : 'black'; }

    hud.innerHTML =
      '<div class="hud-side ' + (yourTurn || (drafting && !youReady) ? 'active' : '') + '">' +
        '<span class="hud-avatar">' + esc(initials(you.name)) + '</span>' +
        '<span class="hud-meta"><span class="hud-name">' + esc(you.name) + (drafting ? '' : pointsHtml(mySide())) +
          ' <span style="color:var(--faint);font-weight:400">(you)</span></span>' +
        '<span class="hud-group">' + (drafting ? (youReady ? 'rank locked' : 'drafting') : sideName(mySide())) + '</span></span>' +
        '<span class="hud-clock" id="clock-you" hidden>0:00</span>' +
      '</div>' +
      '<span class="hud-vs">vs</span>' +
      '<div class="hud-side right ' + (!yourTurn || (drafting && youReady) ? 'active' : '') + '">' +
        '<span class="hud-clock" id="clock-them" hidden>0:00</span>' +
        '<span class="hud-avatar">' + esc(initials(them ? them.name : '?')) + '</span>' +
        '<span class="hud-meta"><span class="hud-name">' + esc(them ? them.name : 'Waiting') +
          (drafting ? '' : pointsHtml(mySide() === 'w' ? 'b' : 'w')) + '</span>' +
        '<span class="hud-group">' + (drafting
          ? (themReady ? 'rank locked' : 'drafting')
          : (them ? sideName(mySide() === 'w' ? 'b' : 'w') : '')) + '</span></span>' +
      '</div>';
    renderClocks();

    var hint = document.getElementById('foot-hint');
    var pill = document.getElementById('turn-pill');
    if (hint) {
      if (drafting) {
        hint.innerHTML = youReady
          ? 'Locked in. ' + (themReady ? 'Building the board…' : 'Waiting for <b>' + esc(them ? them.name : 'them') + '</b>.')
          : '<b>Draft your rank.</b> ' + draftLeft() + ' points to spend, a king is free.';
      } else if (state.phase === 'over') {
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
          : '<b>Your move.</b> Drag a piece, or click it and then a marked square.';
      } else {
        hint.innerHTML = 'Waiting for <b>' + esc(them ? them.name : 'your opponent') + '</b>';
      }
    }
    if (pill) {
      pill.className = 'turn-pill' + (yourTurn ? ' live' : '');
      pill.textContent = drafting ? 'Draft' : state.phase === 'over' ? 'Game over' : yourTurn ? 'Your move' : 'Their move';
    }
  }

  /* ------------------------------------------------------------------ *
   * dragging: pick a piece up and put it down, no second click
   * ------------------------------------------------------------------ */

  var drag = null;
  var justDragged = 0;
  var dropCell = -1;

  function nodeCell(node) {
    if (!node || !node.closest) return -1;
    var el = node.closest('[data-i]');
    return el ? parseInt(el.getAttribute('data-i'), 10) : -1;
  }

  function cellUnder(x, y) {
    return nodeCell(document.elementFromPoint(x, y));
  }

  function unitScale() {
    if (!svg) return 1;
    var box = svg.getBoundingClientRect();
    var vb = svg.viewBox && svg.viewBox.baseVal;
    if (!box.width || !vb || !vb.width) return 1;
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
    var node = svg.querySelector('.mc-piece [data-i="' + cell + '"]');
    node = node ? node.closest('.mc-piece') : null;
    drag = { from: cell, node: node, x: event.clientX, y: event.clientY, k: unitScale(), moved: false };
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
      drag.node.setAttribute('transform', 'translate(' + (dx * drag.k).toFixed(1) + ' ' + (dy * drag.k).toFixed(1) + ')');
    }
    markDrop(cellUnder(event.clientX, event.clientY));
  }

  function endDrag(event) {
    if (!drag) return;
    var d = drag;
    drag = null;
    if (d.node) {
      d.node.removeAttribute('transform');
      d.node.style.pointerEvents = '';
    }
    document.body.classList.remove('lifted');
    markDrop(-1);
    if (!d.moved) return;
    justDragged = Date.now();
    var cell = cellUnder(event.clientX, event.clientY);
    if (cell < 0 || cell === d.from) { draw(); return; }
    var move = targets[cell];
    if (!move) { draw(); return; }
    if (move.promo) { pending = move; showPromotion(move); return; }
    commit(move);
  }

  function onBoardClick(event) {
    if (Date.now() - justDragged < 400) return;
    var cell = nodeCell(event.target);
    if (cell < 0) return;
    choose(cell);
  }

  /* ------------------------------------------------------------------ *
   * the result
   * ------------------------------------------------------------------ */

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

  function resultSound(next) {
    if (!next || next.phase !== 'over') return;
    if (next.winner && next.winner === me().id) api.sound('win');
    else if (next.winner) api.sound('lose');
    else api.sound('draw');
  }

  function showResult() {
    var info = resultText();
    if (!info || !wrap) return;
    if (document.getElementById('dc-result')) return;
    var layer = document.createElement('div');
    layer.className = 'result-layer';
    layer.id = 'dc-result';
    layer.innerHTML =
      (info.win ? '<canvas id="confetti"></canvas>' : '') +
      '<div class="result-card">' +
        '<div class="result-eyebrow">Game over</div>' +
        '<h2 class="result-title">' + esc(info.title) + '</h2>' +
        '<p class="result-sub">' + esc(info.sub) + '</p>' +
        '<div class="result-score"><span>White ' + material(board, true) + '</span><span>Black ' + material(board, false) + '</span></div>' +
        '<div class="result-actions">' +
          '<button class="btn btn-ghost" type="button" id="dc-board-btn">Board</button>' +
          '<button class="btn btn-primary" type="button" id="dc-leave-btn">Leave</button>' +
        '</div>' +
      '</div>';
    wrap.appendChild(layer);
    var close = layer.querySelector('#dc-board-btn');
    if (close) close.addEventListener('click', function () { layer.remove(); });
    var leave = layer.querySelector('#dc-leave-btn');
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

  /* ------------------------------------------------------------------ *
   * render
   * ------------------------------------------------------------------ */

  function boardMarkup() {
    return '<div class="mc-wrap" id="dc-wrap">' +
        '<svg id="dc-board" viewBox="' + (-PAD) + ' ' + (-PAD) + ' ' + (SIZE * CELL + PAD * 2) + ' ' + (SIZE * CELL + PAD * 2) +
          '" role="img" aria-label="Draft chess board"></svg>' +
        '<div class="overlay" id="dc-overlay" hidden></div>' +
      '</div>';
  }

  function render() {
    if (!state || !stageEl) return;
    if (state.drafting) {
      svg = null;
      wrap = null;
      overlay = null;
      var oldLayer = document.getElementById('dc-result');
      if (oldLayer) oldLayer.remove();
      renderDraft();
      renderHud();
      return;
    }

    if (!document.getElementById('dc-board')) {
      stageEl.innerHTML = boardMarkup();
      svg = document.getElementById('dc-board');
      wrap = document.getElementById('dc-wrap');
      overlay = document.getElementById('dc-overlay');
      svg.addEventListener('click', onBoardClick);
      svg.addEventListener('pointerdown', onPointerDown);
      svg.addEventListener('pointermove', onPointerMove);
      svg.addEventListener('pointerup', endDrag);
      svg.addEventListener('pointercancel', endDrag);
      fit();
      if (window.ResizeObserver && wrap) {
        if (fitter) fitter.disconnect();
        fitter = new ResizeObserver(function () { fit(); });
        fitter.observe(wrap);
      }
    }
    draw();
    renderHud();
    if (state.phase === 'over') showResult();
    else {
      var old = document.getElementById('dc-result');
      if (old) old.remove();
    }
  }

  /* ------------------------------------------------------------------ *
   * mount
   * ------------------------------------------------------------------ */

  function mount(el, context) {
    api = context;
    root = el;
    root.innerHTML =
      '<div class="game">' +
        '<div class="hud" id="dc-hud"></div>' +
        '<div class="dc-stage" id="dc-stage"></div>' +
        '<div class="foot">' +
          '<div class="foot-hint" id="foot-hint"></div>' +
          '<div class="foot-right">' +
            '<button class="btn btn-quiet" type="button" id="game-leave">Leave</button>' +
            '<span class="turn-pill" id="turn-pill">Draft</span>' +
          '</div>' +
        '</div>' +
      '</div>';

    stageEl = document.getElementById('dc-stage');
    document.getElementById('game-leave').addEventListener('click', function () { api.onExit(); });
    window.addEventListener('resize', fit);

    load(api.getState());
    var saved = api.getState();
    if (saved && saved.drafting) {
      // an unfinished rank from this browser survives a reload
      try {
        var stored = localStorage.getItem('draftchess.rank.' + api.code());
        if (stored && /^[KQRBNP.]{8}$/.test(stored)) myRank = stored;
      } catch (err) { /* ignore */ }
    }
    render();

    if (ticker) clearInterval(ticker);
    ticker = setInterval(tick, 250);

    return {
      update: function (next) {
        if (!next) return;
        var wasOver = Boolean(state && state.phase === 'over');
        var before = state && !state.drafting ? board : null;
        var wasDraft = Boolean(state && state.drafting);
        load(next);
        render();
        if (before && next.board && next.board !== before) {
          api.sound(pieceCount(next.board) < pieceCount(before) ? 'capture' : 'move');
          if (next.phase === 'over') resultSound(next);
          else if (next.check) api.sound('check');
        } else if (wasDraft && next.drafting === false) {
          api.sound('notify');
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
          svg.removeEventListener('pointerup', endDrag);
          svg.removeEventListener('pointercancel', endDrag);
        }
        api = null;
      }
    };
  }

  window.WirePartyGames = window.WirePartyGames || {};
  window.WirePartyGames.draftchess = {
    id: 'draftchess',
    name: 'Draft Chess',
    blurb: 'Build your own back rank from 30 points, behind a free wall of pawns.',
    seats: 2,
    options: [
      {
        id: 'points',
        label: 'Points',
        input: 'number',
        numeric: true,
        def: '30',
        min: POINTS_MIN,
        max: POINTS_MAX,
        hint: 'King free, Q 8, R 5, B 3, N 3, P 1'
      },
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
      var clock = table && table.options && table.options.clock ? table.options.clock : 0;
      var points = table && table.options && table.options.points ? parseInt(table.options.points, 10) : BUDGET;
      if (!points || !isFinite(points)) points = BUDGET;
      points = Math.max(POINTS_MIN, Math.min(POINTS_MAX, points));
      return {
        phase: 'playing',
        drafting: true,
        points: points,
        draft: { w: false, b: false },
        board: null,
        side: 'w',
        turn: host.id,
        castling: { wK: false, wQ: false, bK: false, bQ: false },
        ep: -1,
        halfmove: 0,
        last: null,
        check: false,
        winner: null,
        reason: '',
        clock: clock > 0 ? { w: clock, b: clock, since: null } : null
      };
    },
    mount: mount,
    rules: {
      at: at,
      byName: byName,
      nameOf: nameOf,
      indexOf: indexOf,
      kingOf: kingOf,
      attacked: attacked,
      inCheck: inCheck,
      pseudo: pseudo,
      castles: castles,
      apply: apply,
      legalMoves: legalMoves,
      hasLegal: hasLegal,
      material: material,
      buildBoard: buildBoard,
      draftCost: draftCost,
      rightsFrom: rightsFrom,
      COST: COST,
      BUDGET: BUDGET,
      SIZE: SIZE
    }
  };
})();
