/**
 * 8-Ball Pool for WireParty.
 *
 * The shooter runs the physics locally, then writes the finished table to the
 * shared state. The other player replays the same shot for the animation and
 * snaps to the written result, so the two never argue about where a ball
 * stopped.
 */
(function () {
  'use strict';

  var TAU = Math.PI * 2;

  /* the playing surface, in inches: a nine foot table */
  var W = 100;
  var H = 50;
  var R = 1.125;          // ball radius
  var PAD = 7;            // rail width
  var POCKET_R = 2.5;     // how close a ball centre has to get to drop
  var MOUTH = 4.1;        // a ball this near a pocket ignores the cushion
  var FRICTION = 38;      // inches per second, per second, once a ball rolls
  var SLIDE_DRAG = 2.1;   // extra deceleration while a struck ball is sliding
  var BALL_E = 0.95;
  var CUSHION_E = 0.84;   // speed kept off a cushion
  var CUSHION_SCRUB = 0.96; // the rail drags a little along its length
  var CUSHION_SPIN = 0.3; // how much side spin throws off a rail
  var SPIN_CURVE = 0.05;  // how much side spin bends a sliding cue ball
  var FOLLOW = 0.5;       // how strongly top or bottom spin acts on contact
  var MIN_SHOT = 34;
  var MAX_SHOT = 205;
  var STOP_V = 1.4;

  var POCKETS = [
    { x: 0.6, y: 0.6 }, { x: W / 2, y: 0.35 }, { x: W - 0.6, y: 0.6 },
    { x: 0.6, y: H - 0.6 }, { x: W / 2, y: H - 0.35 }, { x: W - 0.6, y: H - 0.6 }
  ];

  var COLORS = {
    1: '#f0c23f', 2: '#2f6fd0', 3: '#d4443c', 4: '#7a4bc4', 5: '#e4813a',
    6: '#2c9b57', 7: '#8f2f3d', 8: '#15181c',
    9: '#f0c23f', 10: '#2f6fd0', 11: '#d4443c', 12: '#7a4bc4', 13: '#e4813a',
    14: '#2c9b57', 15: '#8f2f3d'
  };

  /* ------------------------------------------------------------------ *
   * rules helpers
   * ------------------------------------------------------------------ */

  function isSolid(n) { return n >= 1 && n <= 7; }
  function isStripe(n) { return n >= 9 && n <= 15; }
  function inGroup(n, group) { return group === 'solids' ? isSolid(n) : isStripe(n); }
  function otherId(state, id) {
    if (!state.guest) return state.host.id;
    return state.host.id === id ? state.guest.id : state.host.id;
  }
  function lowestBall(balls) {
    var low = null;
    for (var i = 1; i < balls.length; i += 1) {
      if (balls[i].in || balls[i].n === 0) continue;
      if (low === null || balls[i].n < low) low = balls[i].n;
    }
    return low;
  }

  function countPotted(balls) {
    var n = 0;
    for (var i = 1; i < balls.length; i += 1) if (balls[i].in) n += 1;
    return n;
  }

  function countGroup(balls, group) {
    var n = 0;
    for (var i = 1; i < balls.length; i += 1) {
      if (!balls[i].in && inGroup(balls[i].n, group)) n += 1;
    }
    return n;
  }

  /* ------------------------------------------------------------------ *
   * the two games
   * ------------------------------------------------------------------ */

  var VARIANTS = {
    eight: {
      id: 'pool',
      title: '8-Ball Pool',
      blurb: 'Break, clear your group, sink the eight.',
      open: true,
      rack: rackEight,
      settle: settleEight
    },
    nine: {
      id: 'nine',
      title: '9-Ball',
      blurb: 'Always the lowest ball first. Sink the nine to win.',
      open: false,
      rack: rackNine,
      settle: settleNine
    }
  };

  // set on mount: one table is on screen at a time
  var V = VARIANTS.eight;

  /* ------------------------------------------------------------------ *
   * the rack
   * ------------------------------------------------------------------ */

  function shuffled(list) {
    var out = list.slice();
    for (var i = out.length - 1; i > 0; i -= 1) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = out[i]; out[i] = out[j]; out[j] = t;
    }
    return out;
  }

  function rackEight() {
    var balls = [{ n: 0, x: W * 0.25, y: H / 2, in: false }];
    var apexX = W * 0.72;
    var gap = 2 * R + 0.05;
    var spread = gap * 0.868;

    // 1..15 minus the eight, shuffled, with the back corners forced to differ
    var pool = shuffled([1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15]);
    var backLeft = pool.pop();
    var backRight = pool.pop();
    if (isSolid(backLeft) === isSolid(backRight)) {
      // find a ball of the other group and swap it in
      for (var i = 0; i < pool.length; i += 1) {
        if (isSolid(pool[i]) !== isSolid(backLeft)) {
          var swap = pool[i];
          pool[i] = backRight;
          backRight = swap;
          break;
        }
      }
    }
    var order = [];
    var row = 0;
    for (; row < 5; row += 1) {
      for (var c = 0; c <= row; c += 1) {
        if (row === 2 && c === 1) order.push(8);
        else if (row === 4 && c === 0) order.push(backLeft);
        else if (row === 4 && c === 4) order.push(backRight);
        else order.push(pool.pop());
      }
    }

    var k = 0;
    for (row = 0; row < 5; row += 1) {
      for (var col = 0; col <= row; col += 1) {
        balls.push({
          n: order[k],
          x: apexX + row * spread,
          y: H / 2 + (col - row / 2) * gap,
          in: false
        });
        k += 1;
      }
    }
    return balls;
  }

  function rackNine() {
    var balls = [{ n: 0, x: W * 0.25, y: H / 2, in: false }];
    var apexX = W * 0.72;
    var gap = 2 * R + 0.05;
    var spread = gap * 0.868;
    var rest = shuffled([2, 3, 4, 5, 6, 7, 8]);
    // a diamond: one, two, three, two, one, with the nine in the middle
    var rows = [
      [1],
      [rest.pop(), rest.pop()],
      [rest.pop(), 9, rest.pop()],
      [rest.pop(), rest.pop()],
      [rest.pop()]
    ];
    for (var r = 0; r < rows.length; r += 1) {
      var row = rows[r];
      for (var c = 0; c < row.length; c += 1) {
        balls.push({
          n: row[c],
          x: apexX + r * spread,
          y: H / 2 + (c - (row.length - 1) / 2) * gap,
          in: false
        });
      }
    }
    return balls;
  }

  /* ------------------------------------------------------------------ *
   * physics
   * ------------------------------------------------------------------ */

  /**
   * Build the simulation for one shot. `shot` is { angle, power, spin }, and
   * spin is the cue ball's english: top follows through, negative draws back,
   * side bends it off the cushions.
   */
  function makeSim(balls, shot, isBreak) {
    var copy = balls.map(function (b) {
      return {
        n: b.n, x: b.x, y: b.y, in: Boolean(b.in),
        vx: 0, vy: 0, slide: 0, spin: 0
      };
    });
    var cue = copy[0];
    var speed = MIN_SHOT + shot.power * (MAX_SHOT - MIN_SHOT);
    cue.vx = Math.cos(shot.angle) * speed;
    cue.vy = Math.sin(shot.angle) * speed;
    cue.slide = 0.16;
    var spin = shot.spin || null;
    return {
      balls: copy,
      potted: [],
      cuePotted: false,
      firstContact: null,
      railAfterContact: false,
      isBreak: Boolean(isBreak),
      settled: false,
      quiet: 0,
      elapsed: 0,
      shot: shot,
      // english only lives until the cue ball touches something
      spinTop: spin ? Math.max(-1, Math.min(1, spin.top || 0)) : 0,
      spinSide: spin ? Math.max(-1, Math.min(1, spin.side || 0)) : 0
    };
  }

  function nearPocket(x, y) {
    for (var i = 0; i < POCKETS.length; i += 1) {
      var p = POCKETS[i];
      if (Math.hypot(x - p.x, y - p.y) < MOUTH) return true;
    }
    return false;
  }

  function sink(sim, ball) {
    ball.in = true;
    ball.vx = 0;
    ball.vy = 0;
    sim.potted.push(ball.n);
    if (ball.n === 0) sim.cuePotted = true;
  }

  function rail(sim, ball) {
    // a rail only counts once the cue ball has actually reached something:
    // before that, the cue hitting a cushion proves nothing
    if (sim.firstContact != null) sim.railAfterContact = true;
    if (ball._cushion) ball._cushion(Math.hypot(ball.vx, ball.vy));
  }

  function substep(sim, h) {
    var balls = sim.balls;
    var i;
    var j;
    var b;

    for (i = 0; i < balls.length; i += 1) {
      b = balls[i];
      if (b.in) continue;

      var sp = Math.hypot(b.vx, b.vy);
      if (sp > 0) {
        // a ball that has just been struck is sliding, not rolling, and
        // sliding loses speed faster than rolling does
        var drag = FRICTION * (b.slide > 0 ? SLIDE_DRAG : 1);
        var next = Math.max(0, sp - drag * h);
        if (next < STOP_V * 0.5) { b.vx = 0; b.vy = 0; }
        else { b.vx = (b.vx / sp) * next; b.vy = (b.vy / sp) * next; }
        if (b.slide > 0) b.slide -= h;
      }

      // side spin bends the cue ball while it is still sliding, and stops
      // mattering the moment it rolls true
      if (b.n === 0 && b.spin && b.slide > 0 && sp > 16) {
        var curve = b.spin * SPIN_CURVE * h * sp;
        var ux = b.vx / sp;
        var uy = b.vy / sp;
        b.vx += -uy * curve;
        b.vy += ux * curve;
      }

      b.x += b.vx * h;
      b.y += b.vy * h;
    }

    for (i = 0; i < balls.length; i += 1) {
      b = balls[i];
      if (b.in) continue;
      for (j = 0; j < POCKETS.length; j += 1) {
        var p = POCKETS[j];
        if (Math.hypot(b.x - p.x, b.y - p.y) < POCKET_R) { sink(sim, b); break; }
      }
    }

    for (i = 0; i < balls.length; i += 1) {
      b = balls[i];
      if (b.in) continue;

      if (b.x - R < 0 && !nearPocket(0, b.y)) {
        b.x = R;
        b.vx = -b.vx * CUSHION_E;
        b.vy *= CUSHION_SCRUB;
        // english throws the ball along the rail it just met
        if (b.n === 0 && b.spin) { b.vy -= b.spin * CUSHION_SPIN * Math.abs(b.vx); b.spin *= -0.45; }
        rail(sim, b);
      }
      if (b.x + R > W && !nearPocket(W, b.y)) {
        b.x = W - R;
        b.vx = -b.vx * CUSHION_E;
        b.vy *= CUSHION_SCRUB;
        if (b.n === 0 && b.spin) { b.vy += b.spin * CUSHION_SPIN * Math.abs(b.vx); b.spin *= -0.45; }
        rail(sim, b);
      }
      if (b.y - R < 0 && !nearPocket(b.x, 0)) {
        b.y = R;
        b.vy = -b.vy * CUSHION_E;
        b.vx *= CUSHION_SCRUB;
        if (b.n === 0 && b.spin) { b.vx += b.spin * CUSHION_SPIN * Math.abs(b.vy); b.spin *= -0.45; }
        rail(sim, b);
      }
      if (b.y + R > H && !nearPocket(b.x, H)) {
        b.y = H - R;
        b.vy = -b.vy * CUSHION_E;
        b.vx *= CUSHION_SCRUB;
        if (b.n === 0 && b.spin) { b.vx -= b.spin * CUSHION_SPIN * Math.abs(b.vy); b.spin *= -0.45; }
        rail(sim, b);
      }
    }

    for (i = 0; i < balls.length; i += 1) {
      var a = balls[i];
      if (a.in) continue;
      for (j = i + 1; j < balls.length; j += 1) {
        var c = balls[j];
        if (c.in) continue;
        var dx = c.x - a.x;
        var dy = c.y - a.y;
        var d2 = dx * dx + dy * dy;
        var reach = 2 * R;
        if (d2 >= reach * reach || d2 === 0) continue;

        var d = Math.sqrt(d2);
        var nx = dx / d;
        var ny = dy / d;

        // separate first, or two balls resting against each other jitter
        var push = (reach - d) / 2;
        a.x -= nx * push; a.y -= ny * push;
        c.x += nx * push; c.y += ny * push;

        var rvx = c.vx - a.vx;
        var rvy = c.vy - a.vy;
        var vn = rvx * nx + rvy * ny;
        if (vn > 0) continue;

        // the cue ball's direction and speed going in decide how its english
        // behaves coming out
        var cueBall = a.n === 0 ? a : (c.n === 0 ? c : null);
        var cueSpeed = cueBall ? Math.hypot(cueBall.vx, cueBall.vy) : 0;
        var cueUx = cueSpeed ? cueBall.vx / cueSpeed : 0;
        var cueUy = cueSpeed ? cueBall.vy / cueSpeed : 0;

        var imp = (-(1 + BALL_E) * vn) / 2;
        a.vx -= imp * nx; a.vy -= imp * ny;
        c.vx += imp * nx; c.vy += imp * ny;
        a.slide = 0.1;
        c.slide = 0.1;

        if (sim.firstContact == null && cueBall) {
          sim.firstContact = a.n === 0 ? c.n : a.n;
          // follow keeps the cue going, draw brings it back
          if (sim.spinTop) {
            cueBall.vx += cueUx * sim.spinTop * FOLLOW * cueSpeed;
            cueBall.vy += cueUy * sim.spinTop * FOLLOW * cueSpeed;
            sim.spinTop = 0;
          }
        }
        if (sim.onClack) sim.onClack(Math.abs(vn));
      }
    }
  }

  function stepSim(sim, dt) {
    var maxV = 0;
    for (var i = 0; i < sim.balls.length; i += 1) {
      var b = sim.balls[i];
      if (!b.in) maxV = Math.max(maxV, Math.hypot(b.vx, b.vy));
    }
    var sub = Math.max(1, Math.min(24, Math.ceil((maxV * dt) / (R * 0.3))));
    var h = dt / sub;
    for (var s = 0; s < sub; s += 1) substep(sim, h);

    sim.elapsed += dt;
    if (maxV < STOP_V) sim.quiet += dt; else sim.quiet = 0;
    if (sim.quiet > 0.18 || sim.elapsed > 16) sim.settled = true;
  }

  /* ------------------------------------------------------------------ *
   * what a finished shot means
   * ------------------------------------------------------------------ */

  function freshTable(host, variant) {
    return {
      balls: variant.rack(),
      turn: host.id,
      groups: {},
      open: variant.open,
      ballInHand: null,
      winner: null,
      reason: '',
      breakShot: true,
      rack: 1,
      shot: null
    };
  }

  function rackState(prev, breaker) {
    var next = clone(prev);
    next.balls = V.rack();
    next.turn = breaker;
    next.groups = {};
    next.open = true;
    next.ballInHand = null;
    next.winner = null;
    next.reason = '';
    next.phase = 'playing';
    next.breakShot = true;
    next.rack = (prev.rack || 1) + 1;
    next.updatedAt = Date.now();
    return next;
  }

  function settleEight(prev, sim, shooter, shot) {
    var next = clone(prev);
    next.balls = sim.balls.map(function (b) {
      return { n: b.n, x: Math.round(b.x * 100) / 100, y: Math.round(b.y * 100) / 100, in: Boolean(b.in) };
    });
    next.shot = shot;
    next.updatedAt = Date.now();

    var opp = otherId(prev, shooter);
    var group = next.groups[shooter] || null;
    var potted = sim.potted;
    var eight = potted.indexOf(8) !== -1;
    var foul = false;
    var why = '';

    if (sim.firstContact == null) {
      foul = true;
      why = 'No ball contacted';
    } else if (!group) {
      if (sim.firstContact === 8) { foul = true; why = 'Eight ball first'; }
    } else if (countGroup(prev.balls, group) === 0) {
      // what was on the table when the cue was struck, not after: potting your
      // last ball is legal, and only then is the eight the ball you must hit
      if (sim.firstContact !== 8) { foul = true; why = 'Wrong ball first'; }
    } else if (!inGroup(sim.firstContact, group)) {
      foul = true;
      why = 'Wrong ball first';
    }
    if (sim.cuePotted) { foul = true; why = 'Cue ball pocketed'; }
    // after a legal contact something has to happen: a ball drops or a ball
    // reaches a cushion. otherwise the shot was a soft nothing
    if (!foul && !potted.length && !sim.railAfterContact) {
      foul = true;
      why = 'No rail after contact';
    }

    if (prev.breakShot && eight) {
      next.balls = null;
      return rackState(prev, prev.turn);
    }

    if (eight) {
      var cleared = Boolean(group) && countGroup(next.balls, group) === 0;
      next.phase = 'over';
      next.turn = opp;
      if (cleared && !foul) {
        next.winner = shooter;
        next.reason = 'The eight, clean.';
      } else {
        next.winner = opp;
        next.reason = foul ? why + ', and the eight went down.' : 'The eight went down early.';
      }
      next.lastFoul = foul ? why : '';
      return next;
    }

    var legalPots = potted.filter(function (n) { return n !== 0 && n !== 8; });
    // the table stays open through the break, even when a ball drops on it
    if (next.open && !foul && legalPots.length && !prev.breakShot) {
      var first = legalPots[0];
      next.groups[shooter] = isSolid(first) ? 'solids' : 'stripes';
      next.groups[opp] = isSolid(first) ? 'stripes' : 'solids';
      next.open = false;
    }

    if (sim.cuePotted) {
      var cue = next.balls[0];
      cue.in = false;
      cue.x = W * 0.25;
      cue.y = H / 2;
    }

    var mine = next.groups[shooter];
    var pottedMine = mine
      ? potted.some(function (n) { return inGroup(n, mine); })
      : legalPots.length > 0;

    next.breakShot = false;
    next.lastFoul = foul ? why : '';
    if (foul) {
      next.turn = opp;
      next.ballInHand = opp;
    } else if (!pottedMine) {
      next.turn = opp;
      next.ballInHand = null;
    } else {
      next.ballInHand = null;
    }
    return next;
  }

  function settleNine(prev, sim, shooter, shot) {
    var next = clone(prev);
    next.balls = sim.balls.map(function (b) {
      return { n: b.n, x: Math.round(b.x * 100) / 100, y: Math.round(b.y * 100) / 100, in: Boolean(b.in) };
    });
    next.shot = shot;
    next.updatedAt = Date.now();
    next.breakShot = false;

    var opp = otherId(prev, shooter);
    var potted = sim.potted;
    var target = lowestBall(prev.balls);
    var foul = false;
    var why = '';

    if (sim.firstContact == null) {
      foul = true;
      why = 'No ball contacted';
    } else if (target !== null && sim.firstContact !== target) {
      foul = true;
      why = 'Ball ' + target + ' was the one to hit';
    }
    if (sim.cuePotted) { foul = true; why = 'Cue ball pocketed'; }
    if (!foul && !potted.length && !sim.railAfterContact) {
      foul = true;
      why = 'No rail after contact';
    }

    if (potted.indexOf(9) !== -1) {
      next.phase = 'over';
      if (!foul) {
        next.winner = shooter;
        next.reason = 'The nine, clean.';
      } else {
        next.winner = opp;
        next.reason = why + ', and the nine went down.';
      }
      next.lastFoul = foul ? why : '';
      return next;
    }

    if (sim.cuePotted) {
      var cue = next.balls[0];
      cue.in = false;
      cue.x = W * 0.25;
      cue.y = H / 2;
    }

    next.lastFoul = foul ? why : '';
    if (foul) {
      next.turn = opp;
      next.ballInHand = opp;
    } else if (!potted.length) {
      next.turn = opp;
      next.ballInHand = null;
    } else {
      next.ballInHand = null;
    }
    return next;
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  /* ------------------------------------------------------------------ *
   * colour helpers
   * ------------------------------------------------------------------ */

  function rgb(hex) {
    var n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function mix(hex, toward, amount) {
    var a = rgb(hex);
    var b = rgb(toward);
    return 'rgb(' + Math.round(a[0] + (b[0] - a[0]) * amount) + ',' +
      Math.round(a[1] + (b[1] - a[1]) * amount) + ',' +
      Math.round(a[2] + (b[2] - a[2]) * amount) + ')';
  }

  /* ------------------------------------------------------------------ *
   * sound
   *
   * The shell owns the audio context and the mute switch; these are just the
   * names the table uses.
   * ------------------------------------------------------------------ */

  /** A collision. Speed decides how hard it sounds. */
  function clack(speed) {
    if (speed < 6) return;
    api.sound('ball', speed / 40);
  }

  function cushion(speed) {
    if (speed < 14) return;
    api.sound('ball', 0.15);
  }

  function drop() {
    api.sound('pocket');
  }

  /* ------------------------------------------------------------------ *
   * the module
   * ------------------------------------------------------------------ */

  var state = null;
  var api = null;
  var root = null;
  var canvas = null;
  var ctx = null;
  var wrap = null;

  var balls = [];
  var aim = 0;
  var charging = false;
  var power = 0;
  var sim = null;
  var pending = null;
  var lastShotN = 0;
  // a short glide that hides any gap between what is on screen and what the
  // table state says, used only when the local simulation could not run
  var tween = null;
  // the cue ball's english, set on the little pad next to the power bar
  var spin = { top: 0, side: 0 };
  var placing = false;
  var hover = null;
  var pointer = { x: 0, y: 0, inside: false };
  var raf = null;
  var lastFrame = 0;
  var dpr = 1;
  var cw = 0;
  var ch = 0;
  var scale = 1;
  var ox = 0;
  var oy = 0;
  var hud = null;
  var overlay = null;

  function me() { return api.me(); }
  function opponent() { return api.opponent(); }
  function isMyTurn() { return state && state.turn === me().id && state.phase === 'playing'; }
  function canShoot() {
    return isMyTurn() && !sim && !placing && !state.ballInHand && !state.winner;
  }

  /* ---------- geometry ---------- */

  function toScreen(x, y) {
    return { x: ox + x * scale, y: oy + y * scale };
  }

  function toTable(sx, sy) {
    return { x: (sx - ox) / scale, y: (sy - oy) / scale };
  }

  function resize() {
    if (!wrap || !canvas) return;
    var rect = wrap.getBoundingClientRect();
    cw = Math.max(1, rect.width);
    ch = Math.max(1, rect.height);
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    canvas.style.width = cw + 'px';
    canvas.style.height = ch + 'px';
    var tw = W + PAD * 2;
    var th = H + PAD * 2;
    scale = Math.min(cw / tw, ch / th) * 0.985;
    ox = (cw - tw * scale) / 2 + PAD * scale;
    oy = (ch - th * scale) / 2 + PAD * scale;
  }

  /* ---------- drawing ---------- */

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawTable() {
    var rail = PAD * scale;
    var x0 = ox - rail;
    var y0 = oy - rail;
    var w = W * scale + rail * 2;
    var h = H * scale + rail * 2;

    // rail body
    var wood = ctx.createLinearGradient(x0, y0, x0, y0 + h);
    wood.addColorStop(0, '#2b3037');
    wood.addColorStop(0.5, '#20242a');
    wood.addColorStop(1, '#171a1f');
    roundRect(x0, y0, w, h, Math.min(14, rail * 0.9));
    ctx.fillStyle = wood;
    ctx.fill();

    // inner bevel
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 1;
    roundRect(x0 + 0.5, y0 + 0.5, w - 1, h - 1, Math.min(14, rail * 0.9));
    ctx.stroke();

    // felt
    var fx = ox;
    var fy = oy;
    var fw = W * scale;
    var fh = H * scale;
    var felt = ctx.createRadialGradient(fx + fw / 2, fy + fh / 2, Math.min(fw, fh) * 0.1,
      fx + fw / 2, fy + fh / 2, Math.max(fw, fh) * 0.72);
    felt.addColorStop(0, '#17644b');
    felt.addColorStop(0.65, '#125540');
    felt.addColorStop(1, '#0c3f30');
    ctx.fillStyle = felt;
    ctx.fillRect(fx, fy, fw, fh);

    // cushion shadow
    ctx.save();
    ctx.beginPath();
    ctx.rect(fx, fy, fw, fh);
    ctx.clip();
    ctx.strokeStyle = 'rgba(0,0,0,0.32)';
    ctx.lineWidth = Math.max(4, 2.2 * scale);
    ctx.strokeRect(fx, fy, fw, fh);
    ctx.restore();

    // head string, very quiet
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(ox + W * 0.25 * scale, oy);
    ctx.lineTo(ox + W * 0.25 * scale, oy + fh);
    ctx.stroke();
  }

  function drawPockets() {
    for (var i = 0; i < POCKETS.length; i += 1) {
      var p = toScreen(POCKETS[i].x, POCKETS[i].y);
      var r = POCKET_R * 1.12 * scale;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, TAU);
      ctx.fillStyle = '#05070a';
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.lineWidth = Math.max(2, r * 0.16);
      ctx.stroke();
    }
  }

  function drawDiamonds() {
    var size = Math.max(2, scale * 0.5);
    var spots = [];
    var i;
    for (i = 1; i < 8; i += 1) {
      if (i === 4) continue;
      spots.push({ x: (W * i) / 8, y: -PAD / 2 });
      spots.push({ x: (W * i) / 8, y: H + PAD / 2 });
    }
    for (i = 1; i < 4; i += 1) {
      spots.push({ x: -PAD / 2, y: (H * i) / 4 });
      spots.push({ x: W + PAD / 2, y: (H * i) / 4 });
    }
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    for (i = 0; i < spots.length; i += 1) {
      var p = toScreen(spots[i].x, spots[i].y);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(Math.PI / 4);
      ctx.fillRect(-size / 2, -size / 2, size, size);
      ctx.restore();
    }
  }

  function drawBall(ball, ghostAt) {
    if (ball.in && !ghostAt) return;
    var p = ghostAt || toScreen(ball.x, ball.y);
    var r = R * scale;
    var n = ball.n;
    var color = COLORS[n] || '#f4f6f8';
    var stripe = n >= 9;

    // shadow
    ctx.beginPath();
    ctx.ellipse(p.x + r * 0.1, p.y + r * 0.2, r * 0.98, r * 0.9, 0, 0, TAU);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.fill();

    // body
    var g = ctx.createRadialGradient(p.x - r * 0.38, p.y - r * 0.44, r * 0.06, p.x, p.y, r * 1.1);
    g.addColorStop(0, mix(color, '#ffffff', 0.62));
    g.addColorStop(0.42, color);
    g.addColorStop(1, mix(color, '#000000', 0.45));
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, TAU);
    ctx.fillStyle = g;
    ctx.fill();

    if (stripe) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, TAU);
      ctx.clip();
      var white = ctx.createRadialGradient(p.x - r * 0.38, p.y - r * 0.44, r * 0.06, p.x, p.y, r * 1.1);
      white.addColorStop(0, '#ffffff');
      white.addColorStop(1, '#c3c8cd');
      ctx.fillStyle = white;
      ctx.fillRect(p.x - r, p.y - r, r * 2, r * 2);
      var band = ctx.createLinearGradient(0, p.y - r * 0.62, 0, p.y + r * 0.62);
      band.addColorStop(0, mix(color, '#ffffff', 0.25));
      band.addColorStop(0.45, color);
      band.addColorStop(1, mix(color, '#000000', 0.28));
      ctx.fillStyle = band;
      ctx.fillRect(p.x - r, p.y - r * 0.6, r * 2, r * 1.2);
      ctx.restore();
    }

    // number
    if (n > 0) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 0.52, 0, TAU);
      ctx.fillStyle = 'rgba(255,255,255,0.94)';
      ctx.fill();
      ctx.fillStyle = '#15181c';
      ctx.font = '600 ' + (r * 0.78).toFixed(1) + 'px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(n), p.x, p.y + r * 0.02);
    }

    // specular
    ctx.beginPath();
    ctx.arc(p.x - r * 0.36, p.y - r * 0.4, r * 0.19, 0, TAU);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.fill();
  }

  function raycast(px, py, dx, dy) {
    var best = { t: Infinity, ball: null };
    for (var i = 1; i < balls.length; i += 1) {
      var b = balls[i];
      if (b.in) continue;
      var ex = b.x - px;
      var ey = b.y - py;
      var proj = ex * dx + ey * dy;
      if (proj <= 0) continue;
      var reach = 2 * R;
      var perp2 = ex * ex + ey * ey - proj * proj;
      if (perp2 > reach * reach) continue;
      var t = proj - Math.sqrt(reach * reach - perp2);
      if (t < 0) continue;
      if (t < best.t) best = { t: t, ball: b };
    }
    var tx = dx > 0 ? (W - R - px) / dx : dx < 0 ? (R - px) / dx : Infinity;
    var ty = dy > 0 ? (H - R - py) / dy : dy < 0 ? (R - py) / dy : Infinity;
    var rail = Math.min(tx, ty);
    if (rail < best.t) best = { t: rail, ball: null };
    return {
      x: px + dx * best.t,
      y: py + dy * best.t,
      ball: best.ball
    };
  }

  function drawAim() {
    var cue = balls[0];
    if (!cue || cue.in) return;
    var dx = Math.cos(aim);
    var dy = Math.sin(aim);
    var hit = raycast(cue.x, cue.y, dx, dy);
    var from = toScreen(cue.x + dx * R, cue.y + dy * R);
    var to = toScreen(hit.x, hit.y);

    ctx.save();
    ctx.setLineDash([6, 6]);
    ctx.lineDashOffset = -(performance.now() / 90) % 12;
    ctx.strokeStyle = 'rgba(255,255,255,0.4)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.setLineDash([]);

    var ghost = toScreen(hit.x, hit.y);
    ctx.beginPath();
    ctx.arc(ghost.x, ghost.y, R * scale, 0, TAU);
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.stroke();

    if (hit.ball) {
      var nx = hit.ball.x - hit.x;
      var ny = hit.ball.y - hit.y;
      var len = Math.hypot(nx, ny) || 1;
      var a = toScreen(hit.ball.x, hit.ball.y);
      var b = toScreen(hit.ball.x + (nx / len) * 15, hit.ball.y + (ny / len) * 15);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = 'rgba(205,240,106,0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawCue() {
    var cue = balls[0];
    if (!cue || cue.in) return;
    var back = R + 2.2 + power * 12;
    var dx = Math.cos(aim);
    var dy = Math.sin(aim);
    var tip = toScreen(cue.x - dx * back, cue.y - dy * back);
    var butt = toScreen(cue.x - dx * (back + 62), cue.y - dy * (back + 62));

    var grad = ctx.createLinearGradient(tip.x, tip.y, butt.x, butt.y);
    grad.addColorStop(0, '#e8d9c2');
    grad.addColorStop(0.08, '#c9a97f');
    grad.addColorStop(0.6, '#8a6a45');
    grad.addColorStop(1, '#2b2118');

    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, W * scale, H * scale);
    ctx.clip();
    ctx.lineCap = 'round';
    ctx.strokeStyle = grad;
    ctx.lineWidth = Math.max(2.2, scale * 1.35);
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(butt.x, butt.y);
    ctx.stroke();

    // ferrule and tip
    var ferrule = toScreen(cue.x - dx * (back - 1.4), cue.y - dy * (back - 1.4));
    ctx.strokeStyle = '#f2f5f8';
    ctx.lineWidth = Math.max(2, scale * 1.2);
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(ferrule.x, ferrule.y);
    ctx.stroke();
    ctx.restore();
  }

  function drawGhostCue() {
    var r = R * scale;
    var p = pointer.inside ? toScreen(pointer.x, pointer.y) : null;
    if (!p) return;
    var ok = placementOk(pointer.x, pointer.y);
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, TAU);
    ctx.fillStyle = ok ? 'rgba(240,246,250,0.55)' : 'rgba(242,112,95,0.5)';
    ctx.fill();
    ctx.strokeStyle = ok ? 'rgba(255,255,255,0.8)' : 'rgba(242,112,95,0.9)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  function draw() {
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    drawTable();
    drawPockets();
    drawDiamonds();
    if (canShoot()) {
      drawAim();
      drawCue();
    }
    for (var i = 0; i < balls.length; i += 1) drawBall(balls[i]);
    if (placing) drawGhostCue();
  }

  /* ---------- loop ---------- */

  function finishNow() {
    if (!sim) return;
    var finished = sim;
    var guard = 0;
    // 0.05s a step, so a long roll cannot spin here forever
    while (!finished.settled && guard < 4000) {
      stepSim(finished, 0.05);
      guard += 1;
    }
    finished.settled = true;
    sim = null;
    if (finished.onDone) finished.onDone(finished);
  }

  function frame(now) {
    var dt = Math.min(0.05, (now - lastFrame) / 1000 || 0.016);
    lastFrame = now;

    if (sim) {
      stepSim(sim, dt);
      // the simulation owns its own copies, so the drawn balls have to be told
      // where they are or the whole shot happens off screen
      syncFromSim(sim);
      if (sim.settled) {
        // hand the finished simulation to its callback: it still needs the
        // balls, and the module slot is about to be cleared
        var finished = sim;
        sim = null;
        if (finished.onDone) finished.onDone(finished);
      }
    }
    if (tween && !sim) stepTween(now);
    draw();
    raf = requestAnimationFrame(frame);
  }

  /* ---------- input ---------- */

  function placementOk(x, y) {
    if (x < R || x > W - R || y < R || y > H - R) return false;
    for (var i = 1; i < balls.length; i += 1) {
      if (balls[i].in) continue;
      if (Math.hypot(balls[i].x - x, balls[i].y - y) < 2 * R + 0.2) return false;
    }
    return true;
  }

  function onPointerMove(event) {
    var rect = canvas.getBoundingClientRect();
    var sx = event.clientX - rect.left;
    var sy = event.clientY - rect.top;
    var t = toTable(sx, sy);
    pointer = { x: t.x, y: t.y, inside: true };

    if (placing) return;

    if (charging) {
      var cue = balls[0];
      var dist = Math.hypot(t.x - cue.x, t.y - cue.y);
      var reach = W * 0.42;
      power = Math.max(0, Math.min(1, (dist - R * 1.6) / reach));
      setPowerBar(power);
      return;
    }

    if (canShoot()) {
      var cueBall = balls[0];
      aim = Math.atan2(t.y - cueBall.y, t.x - cueBall.x);
    }
  }

  function onPointerDown(event) {
    if (event.button != null && event.button !== 0) return;
    var rect = canvas.getBoundingClientRect();
    var t = toTable(event.clientX - rect.left, event.clientY - rect.top);

    if (placing) {
      if (!placementOk(t.x, t.y)) {
        api.toast('That spot is taken');
        return;
      }
      var next = clone(state);
      next.balls[0].x = Math.round(t.x * 100) / 100;
      next.balls[0].y = Math.round(t.y * 100) / 100;
      next.balls[0].in = false;
      next.ballInHand = null;
      next.updatedAt = Date.now();
      placing = false;
      balls = clone(next.balls);
      state = next;
      api.setState(next);
      renderHud();
      return;
    }

    if (!canShoot()) return;
    charging = true;
    power = 0;
    setPowerBar(0);
    canvas.setPointerCapture && canvas.setPointerCapture(event.pointerId);
  }

  function onPointerUp() {
    if (!charging) return;
    charging = false;
    var shotPower = power;
    power = 0;
    setPowerBar(0);
    if (shotPower < 0.06) return;
    takeShot(shotPower);
  }

  function takeShot(shotPower) {
    // a shot always starts from rest: drop any glide still finishing
    tween = null;
    var cue = balls[0];
    var shot = {
      by: me().id,
      n: (state.shot && state.shot.n ? state.shot.n : 0) + 1,
      angle: Math.round(aim * 1000) / 1000,
      power: Math.round(shotPower * 100) / 100,
      cue: { x: Math.round(cue.x * 100) / 100, y: Math.round(cue.y * 100) / 100 },
      spin: spin.top || spin.side
        ? { top: Math.round(spin.top * 100) / 100, side: Math.round(spin.side * 100) / 100 }
        : null,
      at: Date.now()
    };
    lastShotN = shot.n;
    if (state.breakShot) api.sound('break');
    else api.sound('move');
    resetSpin();

    sim = makeSim(balls, shot, Boolean(state.breakShot));
    sim.onClack = clack;
    sim.onCushion = cushion;
    balls.forEach(function (b) { b._cushion = cushion; });
    sim.balls.forEach(function (b) { b._cushion = cushion; });

    sim.onDone = function (finished) {
      var next = V.settle(state, finished, me().id, shot);
      api.setState(next);
      apply(next);
    };
  }

  /** Copy the live simulation onto the drawn balls. */
  function syncFromSim(s) {
    var count = Math.min(balls.length, s.balls.length);
    for (var i = 0; i < count; i += 1) {
      balls[i].x = s.balls[i].x;
      balls[i].y = s.balls[i].y;
      balls[i].in = s.balls[i].in;
    }
  }

  /**
   * The table state is the truth, but it arrives as a still picture. When the
   * local simulation could not produce the movement (a hidden tab, a missed
   * state, a fresh join), glide the balls from where they are drawn to where
   * the state says they belong, so nothing ever teleports.
   */
  function reconcile(before, target) {
    if (!before || !target) return;
    var moves = [];
    var furthest = 0;
    for (var i = 0; i < target.length && i < before.length; i += 1) {
      var was = before[i];
      var now = target[i];
      if (!was || !now || was.n !== now.n) continue;
      // a potted ball is gone, and a ball that is already in is not drawn
      if (now.in || was.in) continue;
      var d = Math.hypot(now.x - was.x, now.y - was.y);
      if (d <= 0.5) continue;
      moves.push({ i: i, fx: was.x, fy: was.y, tx: now.x, ty: now.y });
      if (d > furthest) furthest = d;
    }
    if (!moves.length) return;
    tween = {
      moves: moves,
      t0: performance.now(),
      dur: furthest > 8 ? 340 : 200
    };
  }

  function stepTween(now) {
    var p = Math.min(1, (now - tween.t0) / tween.dur);
    var e = 1 - Math.pow(1 - p, 3);
    for (var m = 0; m < tween.moves.length; m += 1) {
      var move = tween.moves[m];
      var ball = balls[move.i];
      if (!ball) continue;
      // from and to are plain numbers, never the ball being written: reading
      // the target off the ball would make every frame chase the last one
      ball.x = move.fx + (move.tx - move.fx) * e;
      ball.y = move.fy + (move.ty - move.fy) * e;
    }
    if (p < 1) return;
    for (var k = 0; k < tween.moves.length; k += 1) {
      var end = tween.moves[k];
      var drawn = balls[end.i];
      if (drawn) { drawn.x = end.tx; drawn.y = end.ty; }
    }
    tween = null;
    checkPositions();
  }

  /**
   * After any movement, confirm the balls are where the state says. If they are
   * not, the state wins and the difference is reported, because a table that
   * quietly disagrees with the rules is worse than a small snap.
   */
  function checkPositions() {
    if (!state || !state.balls) return;
    for (var i = 0; i < state.balls.length && i < balls.length; i += 1) {
      var truth = state.balls[i];
      var drawn = balls[i];
      if (!truth || !drawn || truth.n !== drawn.n) continue;
      if (Math.abs(drawn.x - truth.x) > 0.01 || Math.abs(drawn.y - truth.y) > 0.01) {
        console.warn('[pool] ball ' + truth.n + ' settled off by ' +
          Math.abs(drawn.x - truth.x).toFixed(2) + ',' + Math.abs(drawn.y - truth.y).toFixed(2));
        drawn.x = truth.x;
        drawn.y = truth.y;
        drawn.in = truth.in;
      }
    }
  }

  function startReplay(next) {
    // the replay has to begin exactly where the table was when the cue was
    // struck, so finish any glide and trust the last state we applied
    tween = null;
    if (state && state.balls) balls = clone(state.balls);
    var cue = next.shot.cue;
    balls[0].x = cue.x;
    balls[0].y = cue.y;
    balls[0].in = false;
    aim = next.shot.angle;

    sim = makeSim(balls, next.shot, false);
    sim.onClack = clack;
    sim.onCushion = cushion;
    sim.balls.forEach(function (b) { b._cushion = cushion; });

    pending = next;
    sim.onDone = function () {
      var done = pending;
      pending = null;
      if (done) apply(done);
    };
  }

  /* ---------- state ---------- */

  function apply(next) {
    var prevShot = state && state.shot ? state.shot.n : 0;
    var freshRack = next.breakShot && (!state || state.rack !== next.rack || state.phase !== 'playing');
    // what the eye is looking at right now, before the new truth replaces it
    var onScreen = balls.map(function (b) { return { n: b.n, x: b.x, y: b.y, in: b.in }; });
    state = next;
    if (freshRack) aim = 0;
    balls = clone(next.balls);
    tween = null;
    reconcile(onScreen, balls);
    if (!tween) checkPositions();
    placing = Boolean(next.ballInHand === me().id && next.phase === 'playing');
    if (next.shot && next.shot.n) lastShotN = Math.max(lastShotN, next.shot.n);
    if (prevShot !== (next.shot && next.shot.n)) power = 0;
    renderHud();
    if (next.phase === 'over') showOverlay();
  }

  function update(next) {
    if (!next || typeof next !== 'object') return;
    if (sim) { pending = next; return; }
    // nobody is watching a hidden tab, so skip the replay and keep the table
    // in sync instead of animating into a screen that is not being drawn
    if (document.hidden) { apply(next); return; }
    if (next.shot && next.shot.n > lastShotN && next.shot.by !== me().id) {
      lastShotN = next.shot.n;
      startReplay(next);
      return;
    }
    apply(next);
  }

  /* ---------- hud ---------- */

  function initials(name) {
    var parts = String(name || '?').trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  function tableLabel() {
    if (!state) return '';
    if (V.id === 'nine') {
      var low = lowestBall(state.balls);
      return low ? 'ball ' + low + ' to play' : 'table clear';
    }
    return '';
  }

  function groupLabel(playerId) {
    var group = state.groups && state.groups[playerId];
    if (!group) return 'open table';
    var left = countGroup(balls, group);
    if (left === 0) return 'on the eight';
    return (group === 'solids' ? 'solids' : 'stripes') + ' · ' + left + ' left';
  }

  function renderHud() {
    if (!hud || !state) return;
    var you = me();
    var them = opponent();
    var yourTurn = state.turn === you.id && state.phase === 'playing';

    hud.innerHTML =
      '<div class="hud-side ' + (yourTurn ? 'active' : '') + '">' +
        '<span class="hud-avatar">' + esc(initials(you.name)) + '</span>' +
        '<span class="hud-meta"><span class="hud-name">' + esc(you.name) + ' <span style="color:var(--faint);font-weight:400">(you)</span></span>' +
        '<span class="hud-group">' + esc(V.id === 'nine' ? tableLabel() : groupLabel(you.id)) + '</span></span>' +
      '</div>' +
      '<span class="hud-vs">vs</span>' +
      '<div class="hud-side right ' + (!yourTurn ? 'active' : '') + '">' +
        '<span class="hud-avatar">' + esc(initials(them ? them.name : '?')) + '</span>' +
        '<span class="hud-meta"><span class="hud-name">' + esc(them ? them.name : 'Waiting') + '</span>' +
        '<span class="hud-group">' + esc(them ? (V.id === 'nine' ? tableLabel() : groupLabel(them.id)) : '') + '</span></span>' +
      '</div>';

    var hint = document.getElementById('foot-hint');
    var pill = document.getElementById('turn-pill');
    if (hint) {
      if (state.phase === 'over') {
        hint.innerHTML = state.winner === you.id ? '<b>You won.</b>' : '<b>' + esc(them ? them.name : 'They') + ' won.</b>';
      } else if (placing) {
        hint.innerHTML = '<b>Ball in hand.</b> Click a free spot to place the cue ball.';
      } else if (yourTurn) {
        hint.innerHTML = '<b>Your shot.</b> Move to aim, drag back, release.';
      } else {
        hint.innerHTML = 'Waiting for <b>' + esc(them ? them.name : 'your opponent') + '</b>';
      }
    }
    if (pill) {
      pill.className = 'turn-pill' + (yourTurn ? ' live' : '');
      pill.textContent = state.phase === 'over' ? 'Match over' : yourTurn ? 'Your turn' : 'Their turn';
    }
  }

  function paintSpin() {
    var dot = document.getElementById('spin-dot');
    var pad = document.getElementById('spin-pad');
    if (dot) {
      dot.style.left = (50 + spin.side * 38) + '%';
      dot.style.top = (50 - spin.top * 38) + '%';
    }
    if (pad) pad.dataset.on = (spin.top || spin.side) ? '1' : '';
  }

  function resetSpin() {
    spin.top = 0;
    spin.side = 0;
    paintSpin();
  }

  function setPowerBar(value) {
    var bar = document.getElementById('power-fill');
    if (bar) bar.style.width = Math.round(value * 100) + '%';
  }

  function showOverlay() {
    if (!overlay) return;
    var you = me();
    var them = opponent();
    var won = state.winner === you.id;
    overlay.innerHTML =
      '<div class="overlay-card">' +
        '<div class="overlay-eyebrow">' + esc(V.title) + '</div>' +
        '<h2 class="overlay-title">' + (won ? 'You win' : esc(them ? them.name : 'Opponent') + ' wins') + '</h2>' +
        '<p class="overlay-sub">' + esc(state.reason || '') + '</p>' +
        '<div class="overlay-actions">' +
          '<button class="btn btn-primary" id="again-btn" type="button">Play again</button>' +
          '<button class="btn btn-ghost" id="exit-btn" type="button">Leave table</button>' +
        '</div>' +
      '</div>';
    overlay.hidden = false;

    var again = document.getElementById('again-btn');
    if (again) {
      again.addEventListener('click', function () {
        var next = rackState(state, state.winner === state.host.id ? state.guest.id : state.host.id);
        overlay.hidden = true;
        state = next;
        balls = clone(next.balls);
        placing = false;
        renderHud();
        api.setState(next);
      });
    }
    var exit = document.getElementById('exit-btn');
    if (exit) exit.addEventListener('click', function () { api.onExit(); });
  }

  function esc(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* ---------- mount ---------- */

  function onVisibility() {
    // a hidden tab stops drawing, so settle whatever is in flight right away
    if (document.hidden) finishNow();
  }

  function mountShared(el, context) {
    api = context;
    root = el;
    root.innerHTML =
      '<div class="game">' +
        '<div class="hud" id="hud"></div>' +
        '<div class="table-wrap" id="table-wrap">' +
          '<canvas id="table"></canvas>' +
          '<div class="overlay" id="pool-overlay" hidden></div>' +
        '</div>' +
        '<div class="foot">' +
          '<div class="spin" id="spin-pad" role="slider" tabindex="0" aria-label="Cue ball spin" title="Cue ball spin. Drag off centre, double click to reset.">' +
            '<span class="spin-ring"></span>' +
            '<span class="spin-dot" id="spin-dot"></span>' +
          '</div>' +
          '<div class="power"><i id="power-fill"></i></div>' +
          '<div class="foot-hint" id="foot-hint"></div>' +
          '<div class="foot-right">' +
            '<button class="btn btn-quiet" type="button" id="game-leave">Leave</button>' +
            '<span class="turn-pill" id="turn-pill">Your turn</span>' +
          '</div>' +
        '</div>' +
      '</div>';

    hud = document.getElementById('hud');
    overlay = document.getElementById('pool-overlay');
    wrap = document.getElementById('table-wrap');
    canvas = document.getElementById('table');
    ctx = canvas.getContext('2d');

    apply(api.getState());

    var pad = document.getElementById('spin-pad');
    var draggingSpin = false;
    function spinFromEvent(event) {
      var r = pad.getBoundingClientRect();
      var radius = r.width / 2;
      if (!radius) return;
      var dx = (event.clientX - (r.x + radius)) / radius;
      var dy = (event.clientY - (r.y + radius)) / radius;
      var len = Math.hypot(dx, dy);
      if (len > 0.92) { dx = (dx / len) * 0.92; dy = (dy / len) * 0.92; }
      // the middle of the ball is no english at all
      if (len < 0.1) { dx = 0; dy = 0; }
      spin.side = Math.round(dx * 100) / 100;
      spin.top = Math.round(-dy * 100) / 100;
      paintSpin();
    }
    pad.addEventListener('pointerdown', function (event) {
      draggingSpin = true;
      pad.setPointerCapture && pad.setPointerCapture(event.pointerId);
      spinFromEvent(event);
    });
    pad.addEventListener('pointermove', function (event) { if (draggingSpin) spinFromEvent(event); });
    pad.addEventListener('pointerup', function () { draggingSpin = false; });
    pad.addEventListener('pointercancel', function () { draggingSpin = false; });
    pad.addEventListener('dblclick', function () { resetSpin(); });
    paintSpin();

    document.getElementById('game-leave').addEventListener('click', function () { api.onExit(); });
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('pointerleave', function () { pointer.inside = false; });

    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibility);
    resize();
    draw();

    lastFrame = performance.now();
    raf = requestAnimationFrame(frame);

    // read-only view of what is drawn, used by the test harness to prove the
    // balls actually move and end up on the state
    window.__poolBalls = function () {
      return balls.map(function (b) { return { n: b.n, x: b.x, y: b.y, in: b.in }; });
    };
    return {
      update: update,
      destroy: function () {
        if (raf) cancelAnimationFrame(raf);
        raf = null;
        tween = null;
        window.removeEventListener('resize', resize);
        document.removeEventListener('visibilitychange', onVisibility);
        if (audio) { audio.close(); audio = null; }
      }
    };
  }

  function register(variant) {
    return {
      id: variant.id,
      name: variant.title,
      blurb: variant.blurb,
      seats: 2,
      newGame: function (host) { return freshTable(host, variant); },
      mount: function (el, context) {
        V = variant;
        return mountShared(el, context);
      },
      rules: {
        settle: variant.settle,
        settleEight: settleEight,
        settleNine: settleNine,
        rackState: rackState,
        rackBalls: rackEight,
        rackNine: rackNine,
        freshTable: freshTable,
        countGroup: countGroup,
        countPotted: countPotted,
        lowestBall: lowestBall,
        makeSim: makeSim,
        stepSim: stepSim,
        isSolid: isSolid,
        isStripe: isStripe
      }
    };
  }

  window.WirePartyGames = window.WirePartyGames || {};
  window.WirePartyGames.pool = register(VARIANTS.eight);
  window.WirePartyGames.nine = register(VARIANTS.nine);
})();
