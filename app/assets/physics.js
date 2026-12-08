'use strict';

(() => {
  const STEP = 1 / 300;
  const MAX_SPIN = .78;
  const COLORS = {
    0: '#f4f1da', 1: '#e6ba37', 2: '#2859be', 3: '#c33a37', 4: '#7743a3',
    5: '#e78236', 6: '#27844f', 7: '#873b38', 8: '#1d2020',
    red: '#c52e38', yellow: '#e6c242', green: '#238754', brown: '#97603d',
    blue: '#3766cf', pink: '#e899a9', black: '#25282a'
  };

  function tableGeometry(mode) {
    const pool = mode === 'pool';
    const w = pool ? 2540 : 3569;
    const h = pool ? 1270 : 1778;
    const r = pool ? 57.15 / 2 : 52.5 / 2;
    const cornerWidth = pool ? 108 : 98;
    const sideWidth = pool ? 111 : 104;
    const baulk = pool ? w * .75 : w - 737;
    const cornerRadius = pool ? 62 : 73;
    const sideRadius = pool ? 45 : 52;
    const cornerStart = cornerWidth / Math.SQRT2 + cornerRadius * (Math.sqrt(3) / 2 - .5);
    const sideStart = w / 2 - sideWidth / 2 - sideRadius * Math.sqrt(3) / 2;

    function arc(x, radius, from, to) {
      return Array.from({length: 13}, (_, i) => {
        const angle = from + (to - from) * i / 12;
        return [x + radius * Math.cos(angle), radius * (Math.sin(angle) - 1)];
      });
    }

    const cornerJaw = arc(cornerStart, cornerRadius, Math.PI * 5 / 6, Math.PI / 2);
    const sideJaw = arc(sideStart, sideRadius, Math.PI / 2, Math.PI / 6);
    const upperLeft = cornerJaw.concat(sideJaw);
    const left = cornerJaw.map(([x, y]) => [y, x]).concat(
      cornerJaw.slice().reverse().map(([x, y]) => [y, h - x])
    );
    const top = [upperLeft, upperLeft.map(([x, y]) => [w - x, y])];
    const edges = [...top, ...top.map(path => path.map(([x, y]) => [x, h - y])),
      left, left.map(([x, y]) => [w - x, y])];
    const segments = edges.flatMap(path => path.slice(1).map(([x, y], i) => {
      const [ax, ay] = path[i];
      return {x: ax, y: ay, dx: x - ax, dy: y - ay, length2: (x - ax) ** 2 + (y - ay) ** 2};
    }));
    const pockets = [
      {x: -25, y: -25, side: false}, {x: w / 2, y: -42, side: true},
      {x: w + 25, y: -25, side: false}, {x: -25, y: h + 25, side: false},
      {x: w / 2, y: h + 42, side: true}, {x: w + 25, y: h + 25, side: false}
    ];
    return {mode, w, h, r, baulk, edges, segments, pockets, cornerWidth, sideWidth, rail: pool ? 110 : 120,
      sliding: pool ? .19 : .18, rolling: pool ? .018 : .014, cushion: pool ? .79 : .81};
  }

  function ball(id, x, y) {
    return {id, x, y, vx: 0, vy: 0, wx: 0, wy: 0, wz: 0, rotation: 0, sunk: false};
  }

  function spots(g) {
    const {baulk} = g;
    return {
      yellow: [baulk, g.h / 2 - 292], green: [baulk, g.h / 2 + 292], brown: [baulk, g.h / 2],
      blue: [g.w / 2, g.h / 2], pink: [g.w / 4, g.h / 2], black: [324, g.h / 2]
    };
  }

  function rack(g) {
    const pool = g.mode === 'pool';
    const balls = [startingCue(g)];
    const order = [1, 10, 5, 12, 8, 3, 14, 7, 9, 6, 4, 2, 11, 15, 13];
    const distance = 2 * g.r + .25;
    const head = pool ? g.w / 4 : g.w / 4 - distance - .5;
    let index = 0;
    for (let row = 0; row < 5; row++) {
      for (let column = 0; column <= row; column++) {
        balls.push(ball(pool ? order[index++] : `red-${index++}`, head - row * distance * Math.sqrt(3) / 2,
          g.h / 2 + (column - row / 2) * distance));
      }
    }
    if (!pool) {
      for (const [id, [x, y]] of Object.entries(spots(g))) balls.push(ball(id, x, y));
    }
    return balls;
  }

  function startingCue(g) {
    return ball(0, g.baulk + 100, g.h / 2 + (g.mode === 'pool' ? 0 : 215));
  }

  function canPlace(g, balls, x, y, ignored) {
    if (x < g.r || x > g.w - g.r || y < g.r || y > g.h - g.r) return false;
    return balls.every(other => other === ignored || other.sunk || Math.hypot(other.x - x, other.y - y) >= 2 * g.r + .1);
  }

  function canPlaceCue(g, balls, x, y, area) {
    if (area === 'break' && x < g.baulk) return false;
    if (area === 'd' && (x < g.baulk || Math.hypot(x - g.baulk, y - g.h / 2) > 292)) return false;
    if (g.pockets.some(p => Math.hypot(x - p.x, y - p.y) < (p.side ? g.sideWidth : g.cornerWidth) * .69)) return false;
    return canPlace(g, balls, x, y, balls[0]);
  }

  function restoreCue(g, balls, area) {
    const start = startingCue(g);
    if (canPlaceCue(g, balls, start.x, start.y, area)) {
      Object.assign(balls[0], start);
      return;
    }
    const left = area === 'table' ? g.r : g.baulk;
    const right = area === 'd' ? g.baulk + 292 : g.w - g.r;
    for (let x = left; x <= right; x += g.r) {
      for (let y = g.r; y <= g.h - g.r; y += g.r) {
        if (!canPlaceCue(g, balls, x, y, area)) continue;
        Object.assign(balls[0], ball(0, x, y));
        return;
      }
    }
  }

  function respot(g, balls, target, x, y) {
    target.sunk = true;
    if (!canPlace(g, balls, x, y)) {
      if (g.mode === 'snooker' && target.id !== 0) {
        const available = Object.values(spots(g)).reverse().find(([sx, sy]) => canPlace(g, balls, sx, sy));
        if (available) [x, y] = available;
      }
      if (!canPlace(g, balls, x, y)) {
        for (let offset = 1; offset < g.w; offset++) {
          if (canPlace(g, balls, x - offset, y)) { x -= offset; break; }
          if (canPlace(g, balls, x + offset, y)) { x += offset; break; }
        }
      }
    }
    Object.assign(target, ball(target.id, x, y));
  }

  function strike(g, cue, angle, power, side, top) {
    const scale = Math.max(1, Math.hypot(side, top) / MAX_SPIN);
    side /= scale;
    top /= scale;
    const speed = 100 + 5250 * Math.pow(power, 1.35);
    const adjustedAngle = angle - side * .025;
    cue.vx = Math.cos(adjustedAngle) * speed;
    cue.vy = Math.sin(adjustedAngle) * speed;
    cue.wx = -cue.vy * top * 2.5 / g.r;
    cue.wy = cue.vx * top * 2.5 / g.r;
    cue.wz = -speed * side * 2.5 / g.r;
  }

  function move(g, b) {
    const sx = b.vx - g.r * b.wy;
    const sy = b.vy + g.r * b.wx;
    const slip = Math.hypot(sx, sy);
    if (slip > .2) {
      const amount = Math.min(slip / 3.5, g.sliding * 9810 * STEP) / slip;
      const vx = -sx * amount;
      const vy = -sy * amount;
      b.vx += vx;
      b.vy += vy;
      b.wx += vy * 2.5 / g.r;
      b.wy -= vx * 2.5 / g.r;
    } else {
      const speed = Math.hypot(b.vx, b.vy);
      const remain = speed > 0 ? Math.max(0, 1 - g.rolling * 9810 * STEP / speed) : 0;
      b.vx *= remain;
      b.vy *= remain;
      b.wx = -b.vy / g.r;
      b.wy = b.vx / g.r;
    }
    b.wz *= 1 - 1.25 * STEP;
    b.rotation = (b.rotation + b.wz * STEP + Math.hypot(b.vx, b.vy) * STEP / g.r * .21) % (2 * Math.PI);
    b.x += b.vx * STEP;
    b.y += b.vy * STEP;
  }

  function collide(g, a, b, shot) {
    const x = b.x - a.x;
    const y = b.y - a.y;
    const diameter = 2 * g.r;
    if (Math.abs(x) >= diameter || Math.abs(y) >= diameter) return;
    const d = Math.hypot(x, y);
    if (d >= diameter) return;
    const nx = d > 0 ? x / d : 1;
    const ny = d > 0 ? y / d : 0;
    const overlap = (diameter - d + .01) / 2;
    a.x -= nx * overlap;
    a.y -= ny * overlap;
    b.x += nx * overlap;
    b.y += ny * overlap;
    const dx = b.vx - a.vx;
    const dy = b.vy - a.vy;
    const approach = dx * nx + dy * ny;
    if (approach >= 0) return;
    if (shot.first === null && (a.id === 0 || b.id === 0)) shot.first = a.id === 0 ? b.id : a.id;
    const normal = -.97 * approach;
    const slip = -dx * ny + dy * nx - g.r * (a.wz + b.wz);
    const tangent = clamp(-slip / 7, -.045 * normal, .045 * normal);
    a.vx -= nx * normal - ny * tangent;
    a.vy -= ny * normal + nx * tangent;
    b.vx += nx * normal - ny * tangent;
    b.vy += ny * normal + nx * tangent;
    a.wz -= tangent * 2.5 / g.r;
    b.wz -= tangent * 2.5 / g.r;
  }

  function clamp(value, low, high) { return Math.max(low, Math.min(value, high)); }

  function hitCushion(g, b, shot) {
    if (b.x >= g.r && b.x <= g.w - g.r && b.y >= g.r && b.y <= g.h - g.r) return;
    let distance = g.r;
    let nx = 0;
    let ny = 0;
    for (const segment of g.segments) {
      const x = b.x - segment.x;
      const y = b.y - segment.y;
      const part = clamp((x * segment.dx + y * segment.dy) / segment.length2, 0, 1);
      const offsetX = x - part * segment.dx;
      const offsetY = y - part * segment.dy;
      const d = Math.hypot(offsetX, offsetY);
      if (d > .0001 && d < distance) {
        distance = d;
        nx = offsetX / d;
        ny = offsetY / d;
      }
    }
    if (distance >= g.r) return;
    b.x += nx * (g.r - distance + .02);
    b.y += ny * (g.r - distance + .02);
    const approach = nx * b.vx + ny * b.vy;
    if (approach >= 0) return;
    const normal = -(1 + g.cushion) * approach;
    const tangent = clamp(-(-ny * b.vx + nx * b.vy - g.r * b.wz) / 3.5, -.19 * normal, .19 * normal);
    b.vx += nx * normal - ny * tangent;
    b.vy += ny * normal + nx * tangent;
    b.wz -= tangent * 2.5 / g.r;
    if (shot.first !== null) shot.railAfterContact = true;
  }

  function fallIntoPocket(g, b, shot) {
    if (b.x >= 0 && b.x <= g.w && b.y >= 0 && b.y <= g.h) return;
    const middle = Math.abs(b.x - g.w / 2) <= g.sideWidth / 2 && (b.y < -12 || b.y > g.h + 12);
    const cornerX = Math.min(b.x, g.w - b.x);
    const cornerY = Math.min(b.y, g.h - b.y);
    const corner = cornerX < g.cornerWidth * .65 && cornerY < g.cornerWidth * .65 && cornerX + cornerY < -10;
    if (middle || corner || b.x < -120 || b.x > g.w + 120 || b.y < -120 || b.y > g.h + 120) {
      b.sunk = true;
      b.vx = b.vy = b.wx = b.wy = b.wz = 0;
      shot.potted.push(b.id);
    }
  }

  function step(g, balls, shot) {
    for (const b of balls) if (!b.sunk) move(g, b);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < balls.length; i++) {
        const a = balls[i];
        if (a.sunk) continue;
        for (let j = i + 1; j < balls.length; j++) if (!balls[j].sunk) collide(g, a, balls[j], shot);
        hitCushion(g, a, shot);
      }
    }
    for (const b of balls) if (!b.sunk) fallIntoPocket(g, b, shot);
    return balls.some(b => !b.sunk && (Math.hypot(b.vx, b.vy) > 1 || Math.hypot(b.wx, b.wy) * g.r > 2));
  }

  function trace(g, balls, origin, dx, dy, limit = Infinity) {
    const railX = Math.abs(dx) < 1e-9 ? Infinity : ((dx > 0 ? g.w - g.r : g.r) - origin.x) / dx;
    const railY = Math.abs(dy) < 1e-9 ? Infinity : ((dy > 0 ? g.h - g.r : g.r) - origin.y) / dy;
    let distance = Math.max(0, Math.min(railX, railY, limit));
    let target;
    for (const b of balls) {
      if (b.id === 0 || b.id === origin.id || b.sunk) continue;
      const x = b.x - origin.x;
      const y = b.y - origin.y;
      const forward = x * dx + y * dy;
      const cross = x * dy - y * dx;
      const discriminant = (2 * g.r) ** 2 - cross ** 2;
      if (forward <= 0 || discriminant < 0) continue;
      const contact = Math.max(0, forward - Math.sqrt(discriminant));
      if (contact < distance) { distance = contact; target = b; }
    }
    return {x: origin.x + dx * distance, y: origin.y + dy * distance, distance, target};
  }

  function ray(g, balls, angle, side) {
    const direction = angle - side * .025;
    const dx = Math.cos(direction);
    const dy = Math.sin(direction);
    const hit = trace(g, balls, balls[0], dx, dy);
    if (!hit.target) return hit;
    const x = hit.target.x - hit.x;
    const y = hit.target.y - hit.y;
    const distance = Math.hypot(x, y);
    if (distance < 1e-6) return hit;
    const nx = x / distance;
    const ny = y / distance;
    const alignment = clamp(dx * nx + dy * ny, 0, 1);
    hit.objectPath = trace(g, balls, hit.target, nx, ny, g.w * .345 * alignment);
    hit.objectPath.startX = hit.target.x + nx * (g.r + 1);
    hit.objectPath.startY = hit.target.y + ny * (g.r + 1);
    return hit;
  }

  globalThis.CuePhysics = {STEP, MAX_SPIN, COLORS, ball, tableGeometry, rack, spots, canPlaceCue, restoreCue, respot, strike, step, ray, clamp};
})();
