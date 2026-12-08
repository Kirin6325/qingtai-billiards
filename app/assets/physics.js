'use strict';

(() => {
  const STEP = 1 / 300;
  const MAX_SPIN = .78;
  const GRAVITY = 9810;
  const BALL_RESTITUTION = .94;
  const BALL_FRICTION = .045;
  const COLORS = {
    0: '#f4f1da', 1: '#e6ba37', 2: '#2859be', 3: '#c33a37', 4: '#7743a3',
    5: '#e78236', 6: '#27844f', 7: '#873b38', 8: '#1d2020',
    red: '#c52e38', yellow: '#e6c242', green: '#238754', brown: '#97603d',
    blue: '#3766cf', pink: '#e899a9', black: '#25282a'
  };

  function roundedJaw(tangentX, {radius, turn}, direction) {
    return Array.from({length: 25}, (_, i) => {
      const angle = turn * i / 24;
      return [tangentX + direction * radius * Math.sin(angle), -2 * radius * Math.sin(angle / 2) ** 2];
    });
  }

  function segmentsOf(path) {
    return path.slice(1).map(([x, y], i) => {
      const [ax, ay] = path[i];
      const dx = x - ax;
      const dy = y - ay;
      const length = Math.hypot(dx, dy);
      return {x: ax, y: ay, dx, dy, length, nx: -dy / length, ny: dx / length};
    });
  }

  function makePocket(index, mouthX, mouthY, inwardX, inwardY, spec) {
    const half = spec.width / 2;
    const lipHalf = half + spec.flare * .44;
    const rearHalf = half + spec.flare;
    const linerDepth = spec.shelf + spec.lipCurve + 16;
    const rearDepth = linerDepth + spec.depth;
    const at = (u, d) => [mouthX - u * inwardY - d * inwardX, mouthY + u * inwardX - d * inwardY];
    const tips = [at(-half, 0), at(half, 0)];
    const cheeks = [-1, 1].map(side => Array.from({length: 9}, (_, i) => {
      const t = i / 8;
      return at(side * (half + (lipHalf - half) * t * t), (spec.shelf + spec.lipCurve) * t);
    }));
    const slate = Array.from({length: 13}, (_, i) => {
      const u = (i - 6) / 6;
      return at(lipHalf * u, spec.shelf + spec.lipCurve * u * u);
    });
    const liner = Array.from({length: 25}, (_, i) => {
      const angle = Math.PI * i / 24;
      return at(rearHalf * Math.cos(angle), linerDepth + spec.depth * Math.sin(angle));
    });
    const rear = [slate.at(-1), ...liner, slate[0]];
    const opening = [...slate, ...liner];
    const drop = segmentsOf(slate);
    const walls = segmentsOf(rear);
    return {index, mouthX, mouthY, inwardX, inwardY, tips, cheeks, slate, rear, opening, drop, walls,
      width: spec.width, rearHalf, rearDepth, shelf: spec.shelf};
  }

  function cheekAt(pocket, [x, y]) {
    const [tx, ty] = pocket.tips[0];
    return pocket.cheeks[Math.hypot(x - tx, y - ty) < .01 ? 0 : 1];
  }

  function tableGeometry(mode) {
    const pool = mode === 'pool';
    const w = pool ? 2540 : 3569;
    const h = pool ? 1270 : 1778;
    const r = pool ? 57.15 / 2 : 52.5 / 2;
    const baulk = pool ? w * .75 : w - 737;
    // Mouth widths and cushion-top heights are nominal GB/T 22751–2008 values in mm.
    // The arcs, lip and liner approximate the separate corner and middle pocket profiles.
    const corner = pool
      ? {width: 84, radius: 53, turn: Math.PI / 4, shelf: 26, lipCurve: 5, flare: 9, depth: 48}
      : {width: 83, radius: 57, turn: Math.PI / 4, shelf: 21, lipCurve: 4, flare: 7, depth: 44};
    const middle = pool
      ? {width: 86, radius: 26, turn: Math.PI / 2, shelf: 13, lipCurve: 3, flare: 9, depth: 46}
      : {width: 87, radius: 30, turn: Math.PI / 2, shelf: 11, lipCurve: 3, flare: 7, depth: 44};
    const cushionTop = pool ? 42 : 39.5;
    const cornerTipY = -2 * corner.radius * Math.sin(corner.turn / 2) ** 2;
    const cornerTipX = cornerTipY + corner.width * Math.SQRT1_2;
    const cornerStart = cornerTipX + corner.radius * Math.sin(corner.turn);
    const middleStart = w / 2 - middle.width / 2 - middle.radius * Math.sin(middle.turn);
    const cornerJaw = roundedJaw(cornerStart, corner, -1).reverse();
    const middleJaw = roundedJaw(middleStart, middle, 1);
    const upperLeft = cornerJaw.concat(middleJaw);
    const left = cornerJaw.map(([x, y]) => [y, x]).concat(
      cornerJaw.slice().reverse().map(([x, y]) => [y, h - x])
    );
    const top = [upperLeft, upperLeft.map(([x, y]) => [w - x, y])];
    const cushions = [
      ...top.map(path => ({path, outwardX: 0, outwardY: -1})),
      ...top.map(path => ({path: path.map(([x, y]) => [x, h - y]), outwardX: 0, outwardY: 1})),
      {path: left, outwardX: -1, outwardY: 0},
      {path: left.map(([x, y]) => [w - x, y]), outwardX: 1, outwardY: 0}
    ];
    const diagonal = Math.SQRT1_2;
    const inset = (cornerTipX + cornerTipY) / 2;
    const middleTipY = middleJaw.at(-1)[1];
    const pockets = [
      [inset, inset, diagonal, diagonal], [w / 2, middleTipY, 0, 1], [w - inset, inset, -diagonal, diagonal],
      [inset, h - inset, diagonal, -diagonal], [w / 2, h - middleTipY, 0, -1], [w - inset, h - inset, -diagonal, -diagonal]
    ].map(([x, y, ix, iy], index) => makePocket(index, x, y, ix, iy, ix === 0 ? middle : corner));
    // Walk the perimeter clockwise. Each jaw runs through its narrowest point
    // and then flares to the slate edge, where it meets the pocket liner.
    const perimeter = [[0, false, 1], [1, true, 2], [5, false, 5],
      [3, false, 4], [2, true, 3], [4, true, 0]];
    const bed = perimeter.flatMap(([cushionIndex, reverse, pocketIndex], i) => {
      const cushion = cushions[cushionIndex];
      const {path} = cushion;
      const nose = reverse ? path.slice().reverse() : path;
      const previous = pockets[perimeter[(i + perimeter.length - 1) % perimeter.length][2]];
      const destination = pockets[pocketIndex];
      const start = cheekAt(previous, nose[0]);
      const end = cheekAt(destination, nose.at(-1));
      const extended = start.slice(1).reverse().concat(nose, end.slice(1));
      const edge = end === destination.cheeks[0] ? destination.slate : destination.slate.slice().reverse();
      cushion.path = reverse ? extended.slice().reverse() : extended;
      return extended.concat(edge.slice(1, -1));
    });
    const segments = cushions.flatMap(({path}) => segmentsOf(path));
    return {mode, w, h, r, baulk, cushions, segments, pockets, bed, rail: pool ? 110 : 120, cushionTop,
      cushionHeight: cushionTop - (pool ? 5.5 : 4),
      sliding: pool ? .19 : .18, rolling: pool ? .018 : .014, cushion: pool ? .79 : .81};
  }

  function ball(g, id, x, y) {
    return {id, x, y, z: g.r, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, orientation: [0, 0, 0, 1], pocket: -1, sunk: false};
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
        balls.push(ball(g, pool ? order[index++] : `red-${index++}`, head - row * distance * Math.sqrt(3) / 2,
          g.h / 2 + (column - row / 2) * distance));
      }
    }
    if (!pool) {
      for (const [id, [x, y]] of Object.entries(spots(g))) balls.push(ball(g, id, x, y));
    }
    return balls;
  }

  function startingCue(g) {
    return ball(g, 0, g.baulk + 100, g.h / 2 + (g.mode === 'pool' ? 0 : 215));
  }

  function contains(path, x, y) {
    let inside = false;
    for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
      const [ax, ay] = path[j];
      const [bx, by] = path[i];
      if ((ay > y) !== (by > y) && x < ax + (y - ay) * (bx - ax) / (by - ay)) inside = !inside;
    }
    return inside;
  }

  function isCloth(g, x, y) {
    if (x >= 0 && x <= g.w && y >= 0 && y <= g.h) return true;
    if (x < -g.rail || x > g.w + g.rail || y < -g.rail || y > g.h + g.rail) return false;
    return contains(g.bed, x, y);
  }

  function canPlace(g, balls, x, y, ignored) {
    if (x < g.r || x > g.w - g.r || y < g.r || y > g.h - g.r) return false;
    return balls.every(other => other === ignored || other.sunk || Math.hypot(other.x - x, other.y - y) >= 2 * g.r + .1);
  }

  function canPlaceCue(g, balls, x, y, area) {
    if (area === 'break' && x < g.baulk) return false;
    if (area === 'd' && (x < g.baulk || Math.hypot(x - g.baulk, y - g.h / 2) > 292)) return false;
    if (!isCloth(g, x, y)) return false;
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
        Object.assign(balls[0], ball(g, 0, x, y));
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
    Object.assign(target, ball(g, target.id, x, y));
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

  function rubCloth(g, b, duration = STEP) {
    const sx = b.vx - g.r * b.wy;
    const sy = b.vy + g.r * b.wx;
    const slip = Math.hypot(sx, sy);
    if (slip > .2) {
      const amount = Math.min(slip / 3.5, g.sliding * GRAVITY * duration) / slip;
      const vx = -sx * amount;
      const vy = -sy * amount;
      b.vx += vx;
      b.vy += vy;
      b.wx += vy * 2.5 / g.r;
      b.wy -= vx * 2.5 / g.r;
    } else {
      const speed = Math.hypot(b.vx, b.vy);
      const remain = speed > 0 ? Math.max(0, 1 - g.rolling * GRAVITY * duration / speed) : 0;
      b.vx *= remain;
      b.vy *= remain;
      b.wx = -b.vy / g.r;
      b.wy = b.vx / g.r;
    }
    b.wz *= (1 - 1.25 * STEP) ** (duration / STEP);
  }

  function move(g, b) {
    if (b.z === g.r && b.vz === 0 && isCloth(g, b.x, b.y)) rubCloth(g, b);
    else b.vz -= GRAVITY * STEP;
    b.x += b.vx * STEP;
    b.y += b.vy * STEP;
    b.z += b.vz * STEP;
    rotateBall(b);
  }

  function rotateBall(b) {
    const speed = Math.hypot(b.wx, b.wy, b.wz);
    if (speed === 0) return;
    const halfAngle = speed * STEP / 2;
    const factor = Math.sin(halfAngle) / speed;
    const ax = b.wx * factor;
    const ay = b.wy * factor;
    const az = b.wz * factor;
    const aw = Math.cos(halfAngle);
    const q = b.orientation;
    const [x, y, z, w] = q;
    // Angular velocity is measured in the table frame, so apply the step on the left.
    q[0] = aw * x + ax * w + ay * z - az * y;
    q[1] = aw * y - ax * z + ay * w + az * x;
    q[2] = aw * z + ax * y - ay * x + az * w;
    q[3] = aw * w - ax * x - ay * y - az * z;
    normalizeOrientation(q);
  }

  function normalizeOrientation(q) {
    const length = Math.hypot(...q);
    if (!length) return [0, 0, 0, 1];
    for (let i = 0; i < 4; i++) q[i] /= length;
    return q;
  }

  function blendOrientation(from, to, t) {
    const dot = from[0] * to[0] + from[1] * to[1] + from[2] * to[2] + from[3] * to[3];
    const weight = dot < 0 ? -t : t;
    return normalizeOrientation(from.map((value, i) => value * (1 - t) + to[i] * weight));
  }

  // The normal points from a towards b, or towards the static surface when b is null.
  // With unit ball mass, the inertia of a uniform sphere is 2r²/5.
  function impact(g, a, b, nx, ny, nz, restitution, friction) {
    const wx = (a.wx + (b?.wx ?? 0)) * g.r;
    const wy = (a.wy + (b?.wy ?? 0)) * g.r;
    const wz = (a.wz + (b?.wz ?? 0)) * g.r;
    const vx = (b?.vx ?? 0) - a.vx - (wy * nz - wz * ny);
    const vy = (b?.vy ?? 0) - a.vy - (wz * nx - wx * nz);
    const vz = (b?.vz ?? 0) - a.vz - (wx * ny - wy * nx);
    const approach = vx * nx + vy * ny + vz * nz;
    if (approach >= 0) return false;
    const inverseMass = b ? 2 : 1;
    const normal = -(1 + restitution) * approach / inverseMass;
    const tx = vx - approach * nx;
    const ty = vy - approach * ny;
    const tz = vz - approach * nz;
    const slip = Math.hypot(tx, ty, tz);
    const tangent = slip > 0 ? Math.min(1 / (3.5 * inverseMass), friction * normal / slip) : 0;
    const ix = nx * normal - tx * tangent;
    const iy = ny * normal - ty * tangent;
    const iz = nz * normal - tz * tangent;
    const dwx = (nz * iy - ny * iz) * 2.5 / g.r;
    const dwy = (nx * iz - nz * ix) * 2.5 / g.r;
    const dwz = (ny * ix - nx * iy) * 2.5 / g.r;
    a.vx -= ix; a.vy -= iy; a.vz -= iz;
    a.wx += dwx; a.wy += dwy; a.wz += dwz;
    if (b) {
      b.vx += ix; b.vy += iy; b.vz += iz;
      b.wx += dwx; b.wy += dwy; b.wz += dwz;
    }
    return true;
  }

  function collide(g, a, b, shot) {
    const x = b.x - a.x;
    const y = b.y - a.y;
    const z = b.z - a.z;
    const diameter = 2 * g.r;
    const distance2 = x * x + y * y + z * z;
    if (distance2 >= diameter * diameter) return;
    const d = Math.sqrt(distance2);
    const nx = d > 0 ? x / d : 1;
    const ny = d > 0 ? y / d : 0;
    const nz = d > 0 ? z / d : 0;
    const overlap = (diameter - d + .01) / 2;
    a.x -= nx * overlap;
    a.y -= ny * overlap;
    a.z -= nz * overlap;
    b.x += nx * overlap;
    b.y += ny * overlap;
    b.z += nz * overlap;
    if (impact(g, a, b, nx, ny, nz, BALL_RESTITUTION, BALL_FRICTION) && shot.first === null) {
      if (a.id === 0) shot.first = b.id;
      else if (b.id === 0) shot.first = a.id;
    }
  }

  function clamp(value, low, high) { return Math.max(low, Math.min(value, high)); }

  function hitCushion(g, b, shot) {
    if (b.pocket >= 0) return;
    const z = g.cushionHeight - b.z;
    if (Math.abs(z) >= g.r) return;
    if (b.x >= g.r && b.x <= g.w - g.r && b.y >= g.r && b.y <= g.h - g.r) return;
    let distance2 = g.r * g.r;
    let dx = 0;
    let dy = 0;
    for (const segment of g.segments) {
      const x = b.x - segment.x;
      const y = b.y - segment.y;
      const part = clamp((x * segment.dx + y * segment.dy) / (segment.length * segment.length), 0, 1);
      const offsetX = part * segment.dx - x;
      const offsetY = part * segment.dy - y;
      const d2 = offsetX * offsetX + offsetY * offsetY + z * z;
      if (d2 > 1e-8 && d2 < distance2) {
        distance2 = d2;
        dx = offsetX;
        dy = offsetY;
      }
    }
    if (distance2 >= g.r * g.r) return;
    const distance = Math.sqrt(distance2);
    const nx = dx / distance;
    const ny = dy / distance;
    const nz = z / distance;
    const overlap = g.r - distance + .01;
    // The slab supports a grounded ball during cushion impact.
    if (nz > 0 && b.z >= g.r && isCloth(g, b.x, b.y)) {
      const reach = Math.sqrt(g.r * g.r - z * z);
      const planar = Math.hypot(dx, dy);
      if (planar > 1e-6) {
        b.x -= dx / planar * (reach - planar + .01);
        b.y -= dy / planar * (reach - planar + .01);
      }
    } else {
      b.x -= nx * overlap;
      b.y -= ny * overlap;
      b.z -= nz * overlap;
    }
    if (impact(g, b, null, nx, ny, nz, g.cushion, .19) && shot.first !== null) shot.railAfterContact = true;
  }

  function hitBed(g, b) {
    if (b.pocket >= 0 || b.z > g.r || !isCloth(g, b.x, b.y)) return;
    b.z = g.r;
    if (b.vz < 0) b.vz = b.vz < -350 ? -b.vz * .18 : 0;
  }

  function hitPocket(g, b, shot) {
    if (b.z >= g.cushionTop + g.r || (b.pocket < 0 && isCloth(g, b.x, b.y))) return;
    const pocket = g.pockets[b.pocket] ?? g.pockets.find(p => {
      const x = b.x - p.mouthX;
      const y = b.y - p.mouthY;
      const depth = -x * p.inwardX - y * p.inwardY;
      const across = -x * p.inwardY + y * p.inwardX;
      return depth >= p.shelf && depth <= p.rearDepth + g.r && Math.abs(across) <= p.rearHalf + g.r * .45
        && p.drop.every(s => (b.x - s.x) * s.nx + (b.y - s.y) * s.ny >= 0);
    });
    if (!pocket) return;
    let wall;
    let clearance = Infinity;
    for (const s of pocket.walls) {
      const distance = (b.x - s.x) * s.nx + (b.y - s.y) * s.ny;
      if (distance < clearance) {
        clearance = distance;
        wall = s;
      }
    }
    if (b.pocket < 0 && clearance < -g.r * .45) return;
    if (b.z < g.r * .60) b.pocket = pocket.index;
    const aboveRim = Math.max(0, b.z - g.cushionTop);
    const reach = Math.sqrt(g.r * g.r - aboveRim * aboveRim) * (b.pocket >= 0 ? .83 : .53);
    if (clearance >= reach) return;
    b.x += (reach - clearance) * wall.nx;
    b.y += (reach - clearance) * wall.ny;
    // The liner angles downward into the pocket and damps hard shots.
    const nz = b.pocket < 0 ? .55 : 0;
    const horizontal = Math.sqrt(1 - nz * nz);
    if (impact(g, b, null, -wall.nx * horizontal, -wall.ny * horizontal, nz, .18, .22) && shot.first !== null) shot.railAfterContact = true;
  }

  function step(g, balls, shot) {
    for (const b of balls) if (!b.sunk) move(g, b);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < balls.length; i++) {
        const a = balls[i];
        if (a.sunk) continue;
        for (let j = i + 1; j < balls.length; j++) if (!balls[j].sunk) collide(g, a, balls[j], shot);
        hitCushion(g, a, shot);
        hitBed(g, a);
      }
    }
    let moving = false;
    for (const b of balls) {
      if (b.sunk) continue;
      hitPocket(g, b, shot);
      if (b.z < -g.r * 1.45) {
        b.sunk = true;
        const removed = b.pocket >= 0 ? shot.potted : shot.offTable;
        removed.push(b.id);
      } else if (b.z !== g.r || b.vz !== 0 || !isCloth(g, b.x, b.y) || Math.hypot(b.vx, b.vy) > 1
          || Math.hypot(b.wx, b.wy) * g.r > 2) {
        moving = true;
      } else {
        b.vx = b.vy = b.wx = b.wy = b.wz = 0;
      }
    }
    return moving;
  }

  function circleEntry(x, y, dx, dy, r) {
    const forward = x * dx + y * dy;
    if (forward <= 0) return Infinity;
    const cross = x * dy - y * dx;
    const discriminant = r * r - cross * cross;
    return discriminant < 0 ? Infinity : Math.max(0, forward - Math.sqrt(discriminant));
  }

  function trace(g, balls, origin, dx, dy, limit = Infinity) {
    let distance = Math.min(g.w + g.h, limit);
    const railRadius = Math.sqrt(g.r * g.r - (g.cushionHeight - g.r) ** 2);
    for (const s of g.segments) {
      const x = s.x - origin.x;
      const y = s.y - origin.y;
      distance = Math.min(distance, circleEntry(x, y, dx, dy, railRadius),
        circleEntry(x + s.dx, y + s.dy, dx, dy, railRadius));
      const across = dx * s.nx + dy * s.ny;
      if (Math.abs(across) < 1e-9) continue;
      const offset = -x * s.nx - y * s.ny;
      if (offset * across >= 0) continue;
      const t = (Math.sign(offset) * railRadius - offset) / across;
      if (t < 0 || t >= distance) continue;
      const along = ((t * dx - x) * s.dx + (t * dy - y) * s.dy) / s.length;
      if (along >= 0 && along <= s.length) distance = t;
    }
    for (const p of g.pockets) {
      for (const s of p.drop) {
        const across = dx * s.nx + dy * s.ny;
        if (across <= 1e-9) continue;
        const x = s.x - origin.x;
        const y = s.y - origin.y;
        const t = (x * s.nx + y * s.ny) / across;
        if (t < 0 || t >= distance) continue;
        const along = ((t * dx - x) * s.dx + (t * dy - y) * s.dy) / s.length;
        if (along >= 0 && along <= s.length) distance = t;
      }
    }
    let target;
    for (const b of balls) {
      if (b.id === 0 || b.id === origin.id || b.sunk) continue;
      const contact = circleEntry(b.x - origin.x, b.y - origin.y, dx, dy, 2 * g.r);
      if (contact < distance) { distance = contact; target = b; }
    }
    return {x: origin.x + dx * distance, y: origin.y + dy * distance, distance, target};
  }

  function cueExitPath(g, balls, hit, nx, ny, {angle, power, side, top}) {
    const cue = ball(g, 0, hit.x, hit.y);
    const target = ball(g, hit.target.id, hit.target.x, hit.target.y);
    strike(g, cue, angle, power, side, top);
    const speed = Math.hypot(cue.vx, cue.vy);
    rubCloth(g, cue, hit.distance / speed);
    impact(g, cue, target, nx, ny, 0, BALL_RESTITUTION, BALL_FRICTION);
    // Estimate the first outgoing leg from the velocity once sliding gives way to rolling.
    const vx = (5 * cue.vx + 2 * g.r * cue.wy) / 7;
    const vy = (5 * cue.vy - 2 * g.r * cue.wx) / 7;
    const exitSpeed = Math.hypot(vx, vy);
    const length = 10 * g.r * Math.min(1, exitSpeed / speed);
    if (length < 1) return null;
    // The first target is moving away after impact and cannot act as a stationary blocker here.
    return trace(g, balls.filter(b => b !== hit.target), cue, vx / exitSpeed, vy / exitSpeed, length);
  }

  function ray(g, balls, angle, side, top = 0, power = .45) {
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
    const startOffset = g.r + 1;
    const lineLength = 2 * g.r * (1 + 4 * alignment);
    hit.objectPath = trace(g, [], hit.target, nx, ny, startOffset + lineLength);
    hit.objectPath.startX = hit.target.x + nx * startOffset;
    hit.objectPath.startY = hit.target.y + ny * startOffset;
    hit.cuePath = cueExitPath(g, balls, hit, nx, ny, {angle, power, side, top});
    return hit;
  }

  globalThis.CuePhysics = {STEP, MAX_SPIN, COLORS, ball, tableGeometry, rack, spots, isCloth, canPlaceCue, restoreCue, respot, strike, step, ray, clamp,
    normalizeOrientation, blendOrientation};
})();
