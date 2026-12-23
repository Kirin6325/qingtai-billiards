'use strict';

(() => {
  const HZ = 1200;
  const STEP = 1 / HZ;
  const MAX_SPIN = 0.78;
  const GRAVITY = 9810;

  const COLORS = {
    0: '#f4f1da',
    1: '#e6ba37',
    2: '#2859be',
    3: '#c33a37',
    4: '#7743a3',
    5: '#e78236',
    6: '#27844f',
    7: '#873b38',
    8: '#1d2020',
    red: '#c52e38',
    yellow: '#e6c242',
    green: '#238754',
    brown: '#97603d',
    blue: '#3766cf',
    pink: '#e899a9',
    black: '#25282a'
  };

  function roundedJaw(tangentX, { radius, turn }, direction) {
    return Array.from({ length: 25 }, (_, i) => {
      const angle = (turn * i) / 24;
      return [tangentX + direction * radius * Math.sin(angle), -2 * radius * Math.sin(angle / 2) ** 2];
    });
  }

  function segmentsOf(path) {
    return path.slice(1).map(([x, y], i) => {
      const [ax, ay] = path[i];
      const dx = x - ax;
      const dy = y - ay;
      const length = Math.hypot(dx, dy);
      return { x: ax, y: ay, dx, dy, length, nx: -dy / length, ny: dx / length };
    });
  }

  function makePocket(index, mouthX, mouthY, inwardX, inwardY, spec) {
    const half = spec.width / 2;
    const lipHalf = half + spec.flare * 0.44;
    const rearHalf = half + spec.flare;
    const linerDepth = spec.shelf + spec.lipCurve + 16;
    const rearDepth = linerDepth + spec.depth;
    const at = (u, d) => [mouthX - u * inwardY - d * inwardX, mouthY + u * inwardX - d * inwardY];
    const tips = [at(-half, 0), at(half, 0)];
    const cheeks = [-1, 1].map((side) =>
      Array.from({ length: 9 }, (_, i) => {
        const depth = spec.shelf + spec.lipCurve,
          flare = lipHalf - half;
        const radius = (depth * depth + flare * flare) / (2 * flare);
        const angle = (2 * Math.atan(flare / depth) * i) / 8;
        return at(side * (half + radius * (1 - Math.cos(angle))), radius * Math.sin(angle));
      })
    );
    const slate = Array.from({ length: 25 }, (_, i) => {
      const u = (i - 12) / 12;
      return at(lipHalf * u, spec.shelf + spec.lipCurve * u * u);
    });
    const liner = Array.from({ length: 49 }, (_, i) => {
      const angle = (Math.PI * i) / 48;
      return at(rearHalf * Math.cos(angle), linerDepth + spec.depth * Math.sin(angle));
    });
    const rear = [slate.at(-1), ...liner, slate[0]];
    const opening = [...slate, ...liner];
    const drop = segmentsOf(slate);
    const walls = segmentsOf(rear);
    return {
      index,
      mouthX,
      mouthY,
      inwardX,
      inwardY,
      tips,
      cheeks,
      slate,
      rear,
      opening,
      drop,
      walls,
      width: spec.width,
      rearHalf,
      rearDepth,
      shelf: spec.shelf
    };
  }

  function cheekAt(pocket, [x, y]) {
    const [tx, ty] = pocket.tips[0];
    return pocket.cheeks[Math.hypot(x - tx, y - ty) < 0.01 ? 0 : 1];
  }

  // Minor circular arcs. Endpoints and midpoint come from the same profile as the felt.
  function primitive(path, i, j) {
    const [x, y] = path[i],
      [u, v] = path[j];
    const dx = u - x,
      dy = v - y;
    const s = { x, y, u, v, dx, dy, len2: dx * dx + dy * dy };
    if (j > i + 1) {
      const [mx, my] = path[(i + j) / 2],
        a = mx - x,
        b = my - y;
      const det = 2 * (a * dy - b * dx);
      s.cx = x + ((a * a + b * b) * dy - b * s.len2) / det;
      s.cy = y + (a * s.len2 - (a * a + b * b) * dx) / det;
      s.radius = Math.hypot(x - s.cx, y - s.cy);
      s.start = Math.atan2(y - s.cy, x - s.cx);
      s.end = Math.atan2(v - s.cy, u - s.cx);
      s.ccw = det < 0;
    }
    // All five subpaths are monotone in both coordinates.
    s.left = Math.min(x, u) - 1e-7;
    s.right = Math.max(x, u) + 1e-7;
    s.top = Math.min(y, v) - 1e-7;
    s.bottom = Math.max(y, v) + 1e-7;
    return s;
  }

  function closest(s, x, y) {
    const t = clamp(((x - s.x) * s.dx + (y - s.y) * s.dy) / s.len2, 0, 1);
    if (!s.radius) return [s.x + t * s.dx - x, s.y + t * s.dy - y];
    const a = x - s.cx,
      b = y - s.cy;
    const sign = s.ccw ? -1 : 1;
    if (sign * ((s.x - s.cx) * b - (s.y - s.cy) * a) >= 0 && sign * (a * (s.v - s.cy) - b * (s.u - s.cx)) >= 0) {
      const d = Math.hypot(a, b);
      if (d) return [a * (s.radius / d - 1), b * (s.radius / d - 1)];
    }
    return t < 0.5 ? [s.x - x, s.y - y] : [s.u - x, s.v - y];
  }

  function materials(mode) {
    const pool = mode === 'pool';
    const corner = pool
      ? { width: 84, radius: 53, turn: Math.PI / 4, shelf: 26, lipCurve: 5, flare: 9, depth: 48 }
      : { width: 83, radius: 57, turn: Math.PI / 4, shelf: 21, lipCurve: 4, flare: 7, depth: 44 };
    const middle = pool
      ? { width: 86, radius: 26, turn: Math.PI / 2, shelf: 13, lipCurve: 3, flare: 9, depth: 46 }
      : { width: 87, radius: 30, turn: Math.PI / 2, shelf: 11, lipCurve: 3, flare: 7, depth: 44 };
    const cushionTop = pool ? 42 : 39.5;
    return {corner,middle,cushionTop,mass:pool ? .17:.142,inertiaRatio:.4,
      spinFriction:.04,sliding:pool ? .19:.18,rolling:pool ? .018:.014,
      cushion:pool ? .79:.81,cushionFriction:.19,speedLoss:.035,model:'coupled',
      restitution:.94,ballFriction:.045,throwModel:true,cueMass:pool ? .54:.51,tipMass:.003,stiffness:8e7,
      linerSlope:.52,linerFriction:.24,linerRestitution:.16,slateRestitution:.12};
  }

  function tableGeometry(mode) {
    const pool = mode === 'pool';
    const w = pool ? 2540 : 3569;
    const h = pool ? 1270 : 1778;
    const r = pool ? 57.15 / 2 : 52.5 / 2;
    const baulk = pool ? w * 0.75 : w - 737;
    // Mouth widths and cushion-top heights are nominal GB/T 22751–2008 values in mm.
    // The arcs, lip and liner approximate the separate corner and middle pocket profiles.
    const settings = materials(mode);
    const {corner,middle,cushionTop} = settings;
    const cornerTipY = -2 * corner.radius * Math.sin(corner.turn / 2) ** 2;
    const cornerTipX = cornerTipY + corner.width * Math.SQRT1_2;
    const cornerStart = cornerTipX + corner.radius * Math.sin(corner.turn);
    const middleStart = w / 2 - middle.width / 2 - middle.radius * Math.sin(middle.turn);
    const cornerJaw = roundedJaw(cornerStart, corner, -1).reverse();
    const middleJaw = roundedJaw(middleStart, middle, 1);
    const upperLeft = cornerJaw.concat(middleJaw);
    const left = cornerJaw
      .map(([x, y]) => [y, x])
      .concat(
        cornerJaw
          .slice()
          .reverse()
          .map(([x, y]) => [y, h - x])
      );
    const top = [upperLeft, upperLeft.map(([x, y]) => [w - x, y])];
    const cushions = [
      ...top.map((path) => ({ path, outwardX: 0, outwardY: -1 })),
      ...top.map((path) => ({ path: path.map(([x, y]) => [x, h - y]), outwardX: 0, outwardY: 1 })),
      { path: left, outwardX: -1, outwardY: 0 },
      { path: left.map(([x, y]) => [w - x, y]), outwardX: 1, outwardY: 0 }
    ];
    const diagonal = Math.SQRT1_2;
    const inset = (cornerTipX + cornerTipY) / 2;
    const middleTipY = middleJaw.at(-1)[1];
    const pockets = [
      [inset, inset, diagonal, diagonal],
      [w / 2, middleTipY, 0, 1],
      [w - inset, inset, -diagonal, diagonal],
      [inset, h - inset, diagonal, -diagonal],
      [w / 2, h - middleTipY, 0, -1],
      [w - inset, h - inset, -diagonal, -diagonal]
    ].map(([x, y, ix, iy], index) => makePocket(index, x, y, ix, iy, ix === 0 ? middle : corner));
    // Walk the perimeter clockwise. Each jaw runs through its narrowest point
    // and then flares to the slate edge, where it meets the pocket liner.
    const perimeter = [
      [0, false, 1],
      [1, true, 2],
      [5, false, 5],
      [3, false, 4],
      [2, true, 3],
      [4, true, 0]
    ];
    const bed = perimeter.flatMap(([cushionIndex, reverse, pocketIndex], i) => {
      const cushion = cushions[cushionIndex];
      const { path } = cushion;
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
    const segments = cushions.flatMap(({ path }) => segmentsOf(path));
    for (const c of cushions) {
      c.shapes = [
        [0, 8],
        [8, 32],
        [32, 33],
        [33, 57],
        [57, 65]
      ].map(([a, b]) => primitive(c.path, a, b));
    }
    for (const p of pockets) {
      p.liner = p.walls.map((_, i) => primitive(p.rear, i, i + 1));
      p.edges = p.drop.map((_, i) => primitive(p.slate, i, i + 1));
    }
    return {
      ...settings,
      surfaces: cushions.flatMap((c) => c.shapes),
      mode,
      w,
      h,
      r,
      baulk,
      cushions,
      segments,
      pockets,
      bed,
      rail: pool ? 110 : 120,
      cushionTop,
      cushionHeight: cushionTop - (pool ? 5.5 : 4),
    };
  }

  function ball(g, id, x, y) {
    return {
      id,
      x,
      y,
      z: g.r,
      vx: 0,
      vy: 0,
      vz: 0,
      wx: 0,
      wy: 0,
      wz: 0,
      orientation: [0, 0, 0, 1],
      pocket: -1,
      over: -1,
      sunk: false
    };
  }

  function spots(g) {
    const { baulk } = g;
    return {
      yellow: [baulk, g.h / 2 - 292],
      green: [baulk, g.h / 2 + 292],
      brown: [baulk, g.h / 2],
      blue: [g.w / 2, g.h / 2],
      pink: [g.w / 4, g.h / 2],
      black: [324, g.h / 2]
    };
  }

  function rack(g) {
    const pool = g.mode === 'pool';
    const balls = [startingCue(g)];
    const order = [1, 10, 5, 12, 8, 3, 14, 7, 9, 6, 4, 2, 11, 15, 13];
    const distance = 2 * g.r;
    const head = pool ? g.w / 4 : g.w / 4 - distance - 0.75;
    let index = 0;
    for (let row = 0; row < 5; row++) {
      for (let column = 0; column <= row; column++) {
        balls.push(
          ball(
            g,
            pool ? order[index++] : `red-${index++}`,
            head - (row * distance * Math.sqrt(3)) / 2,
            g.h / 2 + (column - row / 2) * distance
          )
        );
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
      if (ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay)) inside = !inside;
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
    return balls.every(
      (other) => other === ignored || other.sunk || Math.hypot(other.x - x, other.y - y) >= 2 * g.r + 0.1
    );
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
        const available = Object.values(spots(g))
          .reverse()
          .find(([sx, sy]) => canPlace(g, balls, sx, sy));
        if (available) [x, y] = available;
      }
      if (!canPlace(g, balls, x, y)) {
        for (let offset = 1; offset < g.w; offset++) {
          if (canPlace(g, balls, x - offset, y)) {
            x -= offset;
            break;
          }
          if (canPlace(g, balls, x + offset, y)) {
            x += offset;
            break;
          }
        }
      }
    }
    Object.assign(target, ball(g, target.id, x, y));
  }

  // Map the full selector range to an effective tip offset of half a radius.
  const tipScale = 0.5 / MAX_SPIN;

  function launchAngle(g, angle, side) {
    side *= tipScale;
    // Effective cue-end mass (kg), independent of table units.
    const face = Math.sqrt(1 - side * side);
    return angle - Math.atan2(2.5 * side * face, 1 + g.mass / g.tipMass + 2.5 * face * face);
  }

  function strike(g, cue, angle, power, side, top, opening = false) {
    const scale = Math.max(1, Math.hypot(side, top) / MAX_SPIN);
    side /= scale;
    top /= scale;
    // The slider sets stroke speed. Inverse mass at the tip is
    // 1/Mcue + 1/m + offset²/I. Normalize to a center hit in mm/s.
    const p = clamp(power, 0, 1);
    const boost = opening && g.mode === 'pool' ? Math.max(0, (p - .7) / .3) : 0;
    const centeredSpeed = 60 + p * (1900 + 3390 * p) + 3650 * boost ** 2;
    const centered = 1 + g.mass / g.cueMass;
    const leverage = (side ** 2 + top ** 2) * tipScale ** 2 / g.inertiaRatio;
    const speed = centeredSpeed * (centered / (centered + leverage));
    const adjustedAngle = launchAngle(g, angle, side);
    cue.vx = Math.cos(adjustedAngle) * speed;
    cue.vy = Math.sin(adjustedAngle) * speed;
    const angularGain = tipScale / (g.inertiaRatio * g.r);
    cue.wx = -cue.vy * top * angularGain;
    cue.wy = cue.vx * top * angularGain;
    cue.wz = -speed * side * angularGain;
  }

  // mm, s, radians. Constant acceleration up to the first change of constraint.
  function phase(g, b, m = {}) {
    const r = g.r;
    m.ax = m.ay = m.az = m.alphaX = m.alphaY = m.reach = 0;
    m.end = Infinity;
    m.state = 'rest';
    if (b.over >= 0 || b.pocket >= 0 || b.z !== r || b.vz !== 0 || !isCloth(g, b.x, b.y)) {
      m.state = 'flight';
      m.az = -GRAVITY;
    } else {
      if (!(b.vx || b.vy || b.wx || b.wy || b.wz)) return m;
      const sx = b.vx - r * b.wy,
        sy = b.vy + r * b.wx;
      const slip = Math.hypot(sx, sy),
        speed = Math.hypot(b.vx, b.vy);
      if (slip > 1e-7) {
        m.state = 'slide';
        m.end = slip / (3.5 * g.sliding * GRAVITY);
        m.ax = -sx / (3.5 * m.end);
        m.ay = -sy / (3.5 * m.end);
        m.alphaX = (2.5 * m.ay) / r;
        m.alphaY = (-2.5 * m.ax) / r;
      } else if (speed > 1e-8) {
        m.state = 'roll';
        m.end = speed / (g.rolling * GRAVITY);
        m.ax = -b.vx / m.end;
        m.ay = -b.vy / m.end;
        m.alphaX = -m.ay / r;
        m.alphaY = m.ax / r;
      } else if (b.wz) m.state = 'spin';
    }
    return m;
  }

  function advance(g, b, m, t) {
    if (m.state === 'rest' || !t) return;
    b.x += (b.vx + 0.5 * m.ax * t) * t;
    b.y += (b.vy + 0.5 * m.ay * t) * t;
    b.z += (b.vz + 0.5 * m.az * t) * t;
    b.vx += m.ax * t;
    b.vy += m.ay * t;
    b.vz += m.az * t;
    const spinLoss = m.az ? 0 : (2.5 * g.spinFriction * GRAVITY) / g.r;
    const spinTime = spinLoss ? Math.min(t, Math.abs(b.wz) / spinLoss) : t;
    const nextSpin = Math.sign(b.wz) * Math.max(0, Math.abs(b.wz) - spinLoss * t);
    rotateBall(b, t, b.wx + 0.5 * m.alphaX * t, b.wy + 0.5 * m.alphaY * t, ((b.wz + nextSpin) * spinTime) / (2 * t));
    b.wx += m.alphaX * t;
    b.wy += m.alphaY * t;
    b.wz = nextSpin;
    if (t >= m.end) {
      if (m.state === 'roll') b.vx = b.vy = 0;
      b.wx = -b.vy / g.r;
      b.wy = b.vx / g.r;
    }
  }

  function rotateBall(b, t, wx, wy, wz) {
    const speed = Math.hypot(wx, wy, wz);
    if (speed === 0) return;
    const halfAngle = (speed * t) / 2;
    const factor = Math.sin(halfAngle) / speed;
    const ax = wx * factor;
    const ay = wy * factor;
    const az = wz * factor;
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
  // Alciatore throw fit (m/s). Freeze friction at the first loaded
  // contact rather than recomputing it on every solver iteration.
  function ballGrip(g, slip) {
    return g.throwModel ? .009951 + .108 * Math.exp(-1.088 * slip / 1000) : g.ballFriction;
  }

  // With unit ball mass, the inertia of a uniform sphere is 2r²/5.
  function impact(g, a, b, nx, ny, nz, restitution, friction, reaction) {
    const wx = (a.wx + (b?.wx ?? 0)) * g.r;
    const wy = (a.wy + (b?.wy ?? 0)) * g.r;
    const wz = (a.wz + (b?.wz ?? 0)) * g.r;
    const vx = (b?.vx ?? 0) - a.vx - (wy * nz - wz * ny);
    const vy = (b?.vy ?? 0) - a.vy - (wz * nx - wx * nz);
    const vz = (b?.vz ?? 0) - a.vz - (wx * ny - wy * nx);
    const approach = vx * nx + vy * ny + vz * nz;
    if (approach >= 0) return false;
    const inverseMass = b ? 2 : 1;
    const normal = (-(1 + restitution) * approach) / inverseMass;
    const tx = vx - approach * nx;
    const ty = vy - approach * ny;
    const tz = vz - approach * nz;
    const slip = Math.hypot(tx, ty, tz);
    if (b) friction = ballGrip(g, slip);
    const tangent = slip > 0 ? Math.min(1 / (3.5 * inverseMass), (friction * normal) / slip) : 0;
    const ix = nx * normal - tx * tangent;
    const iy = ny * normal - ty * tangent;
    const iz = nz * normal - tz * tangent;
    const dwx = ((nz * iy - ny * iz) * 2.5) / g.r;
    const dwy = ((nx * iz - nz * ix) * 2.5) / g.r;
    const dwz = ((ny * ix - nx * iy) * 2.5) / g.r;
    if (reaction) {
      reaction[0] -= ix;
      reaction[1] -= iy;
      reaction[2] -= iz;
    }
    a.vx -= ix;
    a.vy -= iy;
    a.vz -= iz;
    a.wx += dwx;
    a.wy += dwy;
    a.wz += dwz;
    if (b) {
      b.vx += ix;
      b.vy += iy;
      b.vz += iz;
      b.wx += dwx;
      b.wy += dwy;
      b.wz += dwz;
    }
    return true;
  }

  function clamp(value, low, high) {
    return Math.max(low, Math.min(value, high));
  }

  function energy(g, b) {
    return 0.5e-6 * g.mass * (b.vx ** 2 + b.vy ** 2 + b.vz ** 2 + g.inertiaRatio * g.r ** 2 * (b.wx ** 2 + b.wy ** 2 + b.wz ** 2));
  }

  // Search the *interior* minimum as well as the endpoint: a thin cut may
  // enter and leave the contact shell in a single slice. The local interval
  // is bounded by motion transitions. Long previews are straight monotone runs.
  function entry(distance, duration, closing, pair = false) {
    // For a separating pair with residual compression, search for the
    // next return to its current radius even if it never fully clears.
    const residual = pair ? Math.min(0, distance(0)) : 0;
    const gap = residual < 0 ? (t) => distance(t) - residual : distance;
    const f0 = gap(0);
    if (f0 <= 1e-8 && closing > 1e-7) return 0;
    let lo = 0,
      hi = duration;
    if (gap(hi) > 0 || f0 <= 1e-8) {
      let a = 0,
        b = hi;
      for (let k = 0; k < 49; k++) {
        const c = (b - a) / 3;
        if (gap(a + c) < gap(b - c)) b -= c;
        else a += c;
      }
      hi = (a + b) * 0.5;
      if (gap(hi) >= Math.min(0, f0) - 1e-9) return Infinity;
      if (f0 <= 1e-8) {
        // A separating contact can return under gravity.
        lo = hi * 0.5;
        while (lo > 1e-10 && gap(lo) <= 0) lo *= 0.5;
        if (lo <= 1e-10) return Infinity;
      }
    }
    for (let i = 0; i < 48; i++) {
      const mid = (lo + hi) * 0.5;
      if (gap(mid) > 0) lo = mid;
      else hi = mid;
    }
    return hi;
  }

  const pos = (x, v, a, t) => x + t * (v + 0.5 * a * t);
  function surfaceVector(g, b, m, s, t, kind) {
    const x = pos(b.x, b.vx, m.ax, t),
      y = pos(b.y, b.vy, m.ay, t),
      z = pos(b.z, b.vz, m.az, t);
    const [dx, dy] = closest(s, x, y);
    if (kind === 'liner') {
      // A flared liner under the rim. Project onto the inclined wall,
      // clamping at its upper edge rather than prescribing a bounce.
      const d = Math.hypot(dx, dy),
        slope = g.linerSlope;
      const h = Math.min(g.cushionTop - z, (slope * (d + slope * (g.cushionTop - z))) / (1 + slope * slope));
      const k = 1 + (slope * (g.cushionTop - z - h)) / Math.max(d, 1e-10);
      return [dx * k, dy * k, h];
    }
    return [dx, dy, kind === 'slate' ? Math.min(0, -z) : g.cushionHeight - z];
  }

  // The squared pair gap is quartic. Isolate the stationary points of
  // its derivative, then bracket the earliest inward crossing.
  function pairEntry(x,y,z,vx,vy,vz,ax,ay,az,d,end) {
    const c0=x*x+y*y+z*z-d*d, c1=2*(x*vx+y*vy+z*vz);
    const c2=vx*vx+vy*vy+vz*vz+x*ax+y*ay+z*az;
    const c3=vx*ax+vy*ay+vz*az, c4=.25*(ax*ax+ay*ay+az*az);
    if (c0<=1e-8 && c1 < -2e-7*d) return 0;
    const gap=t=>Math.max(0,c0)+t*(c1+t*(c2+t*(c3+t*c4)));
    const slope=t=>c1+t*(2*c2+t*(3*c3+t*4*c4));
    const cuts=[0,end], disc=36*c3*c3-96*c4*c2;
    if (c4 && disc>=0) {
      for (const sign of [-1,1]) {
        const t=(-6*c3+sign*Math.sqrt(disc))/(24*c4);
        if (t>0 && t<end) cuts.push(t);
      }
      cuts.sort((a,b)=>a-b);
    }
    function root(fn,l,h) {
      const up=fn(l)<0;
      for(let i=0;i<52;i++){
        const m=(l+h)/2;
        if ((fn(m)<0)===up) l=m; else h=m;
      }
      return h;
    }
    let last=0;
    for(let i=1;i<cuts.length;i++){
      const l=cuts[i-1],h=cuts[i];
      if (slope(l)*slope(h)<0) {
        const t=root(slope,l,h);
        if (gap(t)<-1e-9 && gap(last)>0) return root(gap,last,t);
        last=t;
      }
      if (gap(h)<=0 && gap(last)>0) return root(gap,last,h);
      last=h;
    }
    return Infinity;
  }

  function firstEvent(g, balls, phases, duration) {
    let best = null,
      limit = duration;
    function offer(t, type, a, b, normal, pocket) {
      if (!(t >= 0 && t <= limit) || (best && t === limit)) return;
      best = { t, type, a, b, normal, pocket };
      limit = t;
    }
    const r = g.r,
      d = 2 * r;
    for (let i = 0; i < balls.length; i++) {
      const a = balls[i],
        m = phases[i];
      if (!m) continue;
      m.reach = (Math.hypot(a.vx, a.vy, a.vz) + 0.5 * duration * Math.hypot(m.ax, m.ay, m.az)) * duration;
    }
    for (let i = 0; i < balls.length; i++) {
      const a = balls[i],
        m = phases[i];
      if (!m) continue;
      for (let j = i + 1; j < balls.length; j++) {
        const b = balls[j],
          n = phases[j];
        if (!n || !(m.reach + n.reach)) continue;
        const x = b.x - a.x,
          y = b.y - a.y,
          z = b.z - a.z;
        const bound = d + m.reach + n.reach + 1e-8;
        if (x * x + y * y + z * z > bound * bound) continue;
        const vx = b.vx - a.vx,
          vy = b.vy - a.vy,
          vz = b.vz - a.vz;
        const ax = n.ax - m.ax,
          ay = n.ay - m.ay,
          az = n.az - m.az;
        const approach = -(x * vx + y * vy + z * vz);
        if (approach <= 0 && x * ax + y * ay + z * az >= 0) continue;
        const t = pairEntry(x,y,z,vx,vy,vz,ax,ay,az,d,limit);
        if (t <= limit) offer(t, 'ball', a, b, [pos(x, vx, ax, t), pos(y, vy, ay, t), pos(z, vz, az, t)]);
      }
      if (!m.reach) continue;
      if (m.az && a.z >= r && a.pocket < 0 && (a.over < 0 || a.z > r || a.vz > 0)) {
        const t = (a.vz + Math.sqrt(a.vz * a.vz + 2 * GRAVITY * (a.z - r))) / GRAVITY;
        if (t <= limit && isCloth(g, a.x + t * a.vx, a.y + t * a.vy)) offer(t, 'bed', a, null, [0, 0, -1]);
      }
      const margin = m.reach + r + 1e-8;
      if (a.x > margin && a.y > margin && a.x < g.w - margin && a.y < g.h - margin) continue;
      // Bound quadratic deviation from the chord by |a| dt² / 8 per axis.
      const x1 = pos(a.x, a.vx, m.ax, limit),
        y1 = pos(a.y, a.vy, m.ay, limit);
      const mx = r + (Math.abs(m.ax) * limit ** 2) / 8,
        my = r + (Math.abs(m.ay) * limit ** 2) / 8;
      const surface = (s, kind) => {
        if (
          Math.max(a.x, x1) + mx < s.left ||
          Math.min(a.x, x1) - mx > s.right ||
          Math.max(a.y, y1) + my < s.top ||
          Math.min(a.y, y1) - my > s.bottom
        )
          return;
        if (a.x < s.left - margin || a.x > s.right + margin || a.y < s.top - margin || a.y > s.bottom + margin) return;
        const vector = (t) => surfaceVector(g, a, m, s, t, kind);
        const [x, y, z] = vector(0);
        const closing = x * a.vx + y * a.vy + z * a.vz;
        if (closing <= 0 && !m.az && !s.radius && x * m.ax + y * m.ay <= 0) return;
        const t = entry(
          (t) => {
            const [u, v, w] = vector(t);
            return u * u + v * v + w * w - r * r;
          },
          limit,
          closing / r
        );
        if (t <= limit) offer(t, kind, a, null, vector(t));
      };
      if (a.pocket < 0) for (const s of g.surfaces) surface(s, s.radius ? 'jaw' : 'rail');
      for (const p of g.pockets) {
        if (Math.abs(a.x - p.mouthX) > margin + 160 || Math.abs(a.y - p.mouthY) > margin + 160) continue;
        for (const wall of p.liner) surface(wall, 'liner');
        if (a.pocket >= 0) continue;
        if (m.az) {
          if (a.z < r) for (const edge of p.edges) surface(edge, 'slate');
          continue;
        }
        // The slate polyline is a convex threshold in local pocket coordinates.
        for (const s of p.drop) {
          const signed = (t) => (pos(a.x, a.vx, m.ax, t) - s.x) * s.nx + (pos(a.y, a.vy, m.ay, t) - s.y) * s.ny;
          if (signed(0) > 1e-8 || signed(limit) < 0) continue;
          let lo = 0,
            hi = limit;
          for (let k = 0; k < 48; k++) {
            const mid = 0.5 * (lo + hi);
            if (signed(mid) < 0) lo = mid;
            else hi = mid;
          }
          const u = ((pos(a.x, a.vx, m.ax, hi) - s.x) * s.dx + (pos(a.y, a.vy, m.ay, hi) - s.y) * s.dy) / s.length;
          if (u >= -1e-7 && u <= s.length + 1e-7) offer(hi, 'lip', a, null, [s.nx, s.ny, 0], p);
        }
      }
    }
    return best;
  }

  // Local Hertz contact model for a packed group. Integrate virtual contact
  // compression at fixed normals; centers stay at the CCD event positions.
  // Force per unit mass is k * compression^(3/2). On unloading, retain e²
  // of the work. All edges read the same velocities before applying impulses.
  function compressCluster(g, contacts) {
    const r = g.r;
    const stiffness = g.stiffness * Math.sqrt(r / 28.575) * (0.17 / g.mass);
    const maxSpeed = Math.max(...contacts.map((c) => c.goal)) / g.restitution;
    const dt = 0.000002 * Math.pow(5000 / maxSpeed, 0.2);
    for (const c of contacts) c.depth = 0;
    for (let k = 0; k < 900; k++) {
      let loaded = false;
      for (const c of contacts) {
        const { a, b, x, y, z } = c;
        const vx = a.vx - b.vx,
          vy = a.vy - b.vy,
          vz = a.vz - b.vz;
        const closing = vx * x + vy * y + vz * z;
        c.depth += closing * dt;
        if (c.depth <= 0) continue;
        loaded = true;
        const normal = dt * stiffness * c.depth ** 1.5 * (closing > 0 ? 1 : g.restitution ** 2);
        c.n += normal;
        const wx = (a.wx + b.wx) * r,
          wy = (a.wy + b.wy) * r,
          wz = (a.wz + b.wz) * r;
        const tx = vx - closing * x + wy * z - wz * y;
        const ty = vy - closing * y + wz * x - wx * z;
        const tz = vz - closing * z + wx * y - wy * x;
        const slip = Math.hypot(tx, ty, tz);
        c.mu ??= ballGrip(g, slip);
        const friction = slip ? Math.min(1 / 7, (c.mu * normal) / slip) : 0;
        c.u = x * normal + tx * friction;
        c.v = y * normal + ty * friction;
        c.w = z * normal + tz * friction;
      }
      if (!loaded) break;
      for (const { a, b, x, y, z, u, v, w, depth } of contacts) {
        if (depth <= 0) continue;
        a.vx -= u;
        a.vy -= v;
        a.vz -= w;
        b.vx += u;
        b.vy += v;
        b.vz += w;
        const dwx = ((z * v - y * w) * 2.5) / r,
          dwy = ((x * w - z * u) * 2.5) / r,
          dwz = ((y * u - x * v) * 2.5) / r;
        a.wx += dwx;
        a.wy += dwy;
        a.wz += dwz;
        b.wx += dwx;
        b.wy += dwy;
        b.wz += dwz;
      }
    }
  }

  // A split hit must not depend on the order in which balls were racked.
  // Solve the connected set of closing sphere contacts at the same TOI with
  // accumulated normal impulses and tangential impulses on the Coulomb disk.
  function splitImpact(g, balls, event, shot) {
    const contacts = [],
      active = new Set([event.a, event.b]);
    const r = g.r;
    for (const a of active)
      for (const b of balls) {
        if (a === b || b.sunk || contacts.some((c) => c.a === b && c.b === a)) continue;
        let x = b.x - a.x,
          y = b.y - a.y,
          z = b.z - a.z;
        const d = Math.hypot(x, y, z);
        if (!d || d > 2 * r + 1e-7) continue;
        x /= d;
        y /= d;
        z /= d;
        const closing = (a.vx - b.vx) * x + (a.vy - b.vy) * y + (a.vz - b.vz) * z;
        if (closing < -1e-7) continue;
        active.add(b);
        contacts.push({ a, b, x, y, z, goal: g.restitution * closing, n: 0, u: 0, v: 0, w: 0 });
      }
    if (contacts.length < 2) return false;
    const total = () => Array.from(active).reduce((sum, b) => sum + energy(g, b), 0);
    const initial = shot.observe && total();
    const before = shot.observe && [event.a.vx, event.a.vy, event.a.vz];
    if (contacts.some((c) => c.goal <= 1e-7) && contacts.some((c) => c.goal > 1e-7)) {
      compressCluster(g, contacts);
    } else
      for (let k = 0; k < 48; k++) {
        let residual = 0;
        for (const c of contacts) {
          const { a, b, x, y, z } = c;
          const wx = (a.wx + b.wx) * r,
            wy = (a.wy + b.wy) * r,
            wz = (a.wz + b.wz) * r;
          const vx = b.vx - a.vx - wy * z + wz * y,
            vy = b.vy - a.vy - wz * x + wx * z,
            vz = b.vz - a.vz - wx * y + wy * x;
          const vn = x * vx + y * vy + z * vz;
          const n = Math.max(0, c.n + (c.goal - vn) / 2);
          let u = c.u - (vx - vn * x) / 7,
            v = c.v - (vy - vn * y) / 7,
            w = c.w - (vz - vn * z) / 7;
          c.mu ??= ballGrip(g, Math.hypot(vx - vn*x, vy - vn*y, vz - vn*z));
          const scale = Math.min(1, (c.mu * n) / (Math.hypot(u, v, w) || 1));
          u *= scale;
          v *= scale;
          w *= scale;
          const ix = (n - c.n) * x + u - c.u,
            iy = (n - c.n) * y + v - c.v,
            iz = (n - c.n) * z + w - c.w;
          c.n = n;
          c.u = u;
          c.v = v;
          c.w = w;
          residual = Math.max(residual, Math.hypot(ix, iy, iz));
          a.vx -= ix;
          a.vy -= iy;
          a.vz -= iz;
          b.vx += ix;
          b.vy += iy;
          b.vz += iz;
          for (const o of [a, b]) {
            o.wx += ((z * iy - y * iz) * 2.5) / r;
            o.wy += ((x * iz - z * ix) * 2.5) / r;
            o.wz += ((y * ix - x * iy) * 2.5) / r;
          }
        }
        if (residual < 1e-10) break;
      }
    const bedDelta = shot.observe && [0, 0, 0]; // support impulse / ball mass
    for (const o of active) supportImpact(g, o, bedDelta);
    for (const { a, b, x, y, z, n } of contacts)
      if (n) {
        if (shot.first === null && (a.id === 0 || b.id === 0)) {
          shot.first = a.id === 0 ? b.id : a.id;
          shot.firstImpulse = n;
        }
        shot.observe?.({
          type: 'ball',
          id: a.id,
          other: b.id,
          x: a.x,
          y: a.y,
          z: a.z,
          nx: x,
          ny: y,
          nz: z,
          before: { energy: initial, speed: a === event.a ? before : undefined },
          speed: [a.vx, a.vy, a.vz],
          bedDelta,
          energy: total()
        });
      }
    return true;
  }

  // Integrate normal impulse in compression and restitution phases. Each
  // slice re-evaluates slip at both the elevated nose and cloth contact.
  function cushionImpact(g,a,nx,ny,nz) {
    const speed = a.vx*nx+a.vy*ny+a.vz*nz;
    if (speed <= 0) return false;
    const cor = g.cushion-g.speedLoss*Math.min(1,speed/5000);
    const supported = a.z===g.r && a.over<0 && isCloth(g,a.x,a.y);
    // Finer slip reversal resolution for fast banks.
    const slices = clamp(Math.ceil(speed / 100), 12, 64);
    for (const load of [speed,speed*cor]) {
      for (let i=0;i<slices;i++) {
        const normal=load/slices;
        const approach=a.vx*nx+a.vy*ny+a.vz*nz;
        const tx=a.vx+g.r*(a.wy*nz-a.wz*ny)-nx*approach;
        const ty=a.vy+g.r*(a.wz*nx-a.wx*nz)-ny*approach;
        const tz=a.vz+g.r*(a.wx*ny-a.wy*nx)-nz*approach;
        const f=Math.min(1/3.5,normal*g.cushionFriction/(Math.hypot(tx,ty,tz)||1));
        a.vx-=normal*nx+f*tx;
        a.vy-=normal*ny+f*ty;
        a.vz-=normal*nz+f*tz;
        const angular=f/(g.inertiaRatio*g.r);
        a.wx+=angular*(nz*ty-ny*tz);
        a.wy+=angular*(nx*tz-nz*tx);
        a.wz+=angular*(ny*tx-nx*ty);
        if (supported && a.vz<0) impact(g,a,null,0,0,-1,0,g.sliding);
      }
    }
    return true;
  }

  // The bed resists downward impulses with both support and friction.
  function supportImpact(g, b, reaction) {
    if (b.z === g.r && b.vz < 0 && b.over < 0 && isCloth(g, b.x, b.y))
      impact(g, b, null, 0, 0, -1, 0, g.sliding, reaction);
  }

  function resolve(g, e, shot) {
    const { type, a, b, normal, pocket } = e;
    const length = Math.hypot(...normal);
    if (!length) return;
    const [nx, ny, nz] = normal.map((v) => v / length);
    const bedDelta = shot.observe && b && [0, 0, 0];
    const before = shot.observe && { speed: [a.vx, a.vy, a.vz], energy: energy(g, a) + (b ? energy(g, b) : 0) };
    if (type === 'lip') {
      // At zero speed the support reaction can still balance gravity.
      if (a.vx * nx + a.vy * ny > 1e-7) a.over = pocket.index;
    } else if (type === 'bed') {
      a.z = g.r;
      impact(g, a, null, 0, 0, -1, a.vz < -180 ? .18 : 0, g.sliding);
      a.over = -1;
    } else {
      const liner = type === 'liner',
        edge = type === 'slate';
      const cor = b ? g.restitution : liner ? g.linerRestitution : edge ? g.slateRestitution : g.cushion;
      const mu = b ? g.ballFriction : liner ? g.linerFriction : g.cushionFriction;
      const impulse = b && Math.abs((a.vx-b.vx)*nx+(a.vy-b.vy)*ny+(a.vz-b.vz)*nz);
      if (!b && !edge && !liner && g.model==='coupled') {
        if (!cushionImpact(g,a,nx,ny,nz)) return;
      } else if (!impact(g, a, b, nx, ny, nz, cor, mu)) return;
      supportImpact(g, a, bedDelta);
      if (b) supportImpact(g, b, bedDelta);
      if (b && shot.first === null) {
        if (a.id === 0 || b.id === 0) shot.firstImpulse = impulse;
        if (a.id === 0) shot.first = b.id;
        else if (b.id === 0) shot.first = a.id;
      } else if (!b && !edge && shot.first !== null) shot.railAfterContact = true;
    }
    if (shot.observe)
      shot.observe({
        type,
        id: a.id,
        other: b?.id,
        bedDelta,
        x: a.x,
        y: a.y,
        z: a.z,
        nx,
        ny,
        nz,
        before,
        speed: [a.vx, a.vy, a.vz],
        energy: energy(g, a) + (b ? energy(g, b) : 0)
      });
  }

  function updateDrop(g, b, shot) {
    if (b.z < g.r && b.pocket < 0) {
      const p = g.pockets.find((p) => contains(p.opening, b.x, b.y)) || g.pockets[b.over];
      if (p && b.z < 0) {
        b.pocket = p.index;
        shot.observe?.({ type: 'drop', id: b.id, x: b.x, y: b.y, z: b.z });
      }
    }
    if (b.z < -g.r * 1.45) {
      b.sunk = true;
      (b.pocket >= 0 ? shot.potted : shot.offTable).push(b.id);
      shot.observe?.({ type: 'out', id: b.id, x: b.x, y: b.y, z: b.z });
    }
  }

  // After inelastic collapse the surfaces can remain in contact while
  // cloth drag differs. Enforce nonnegative normal acceleration at rest.
  function supportPairs(g, balls, phases, horizon) {
    const diameter = 2 * g.r;
    for (let i = 0; i < balls.length; i++) {
      const a = balls[i],
        m = phases[i];
      if (!m || m.az || m.end < 0.00005) continue;
      for (let j = i + 1; j < balls.length; j++) {
        const b = balls[j],
          n = phases[j];
        if (!n || n.az || n.end < 0.00005 || (!m.ax && !m.ay && !n.ax && !n.ay)) continue;
        const x = b.x - a.x,
          y = b.y - a.y;
        if (x * x + y * y > (diameter + 1e-6) ** 2) continue;
        const vx = b.vx - a.vx,
          vy = b.vy - a.vy;
        const speed = (x * vx + y * vy) / diameter;
        // Resolve reversals near sustained contact without shortening free flight.
        if (Math.abs(speed) < 5) horizon = Math.min(horizon, STEP / 4);
        if (speed < -1e-7 || speed > 0.001) continue;
        const compression = -((n.ax - m.ax) * x + (n.ay - m.ay) * y) / diameter;
        if (compression <= 0 || compression * diameter < vx * vx + vy * vy) continue;
        const reaction = compression / (2 * diameter);
        for (const [p, sign] of [
          [m, -1],
          [n, 1]
        ]) {
          p.ax += sign * reaction * x;
          p.ay += sign * reaction * y;
          if (p.state === 'roll' || p.state === 'rest' || p.state === 'spin') {
            p.state = 'roll';
            p.alphaX = -p.ay / g.r;
            p.alphaY = p.ax / g.r;
          }
          // The free phase end no longer applies under load.
          p.end = Infinity;
        }
      }
    }
    return horizon;
  }

  // Resolve the earliest contact, invalidate the remaining candidates and
  // re-evaluate touching neighbours at the same instant before advancing.
  const phaseBuffers = new WeakMap();
  function simulate(g, balls, shot, dt, stopAtContact = false) {
    // Per-scene storage keeps live state and the developer preview independent.
    let phases = phaseBuffers.get(balls);
    if (!phases) {
      phases = [];
      phaseBuffers.set(balls, phases);
    }
    phases.length = balls.length;
    let recoveries = 0, remaining = dt,
      simultaneous = 0;
    while (remaining > 1e-12) {
      let horizon = remaining;
      for (let i = 0; i < balls.length; i++) {
        const b = balls[i];
        phases[i] = b.sunk ? null : phase(g, b, phases[i] || {});
        if (phases[i]) horizon = Math.min(horizon, phases[i].end);
      }
      if (balls.length > 1) horizon = supportPairs(g, balls, phases, horizon);
      const e = firstEvent(g, balls, phases, horizon);
      const t = e ? e.t : horizon;
      for (let i = 0; i < balls.length; i++)
        if (phases[i]) {
          advance(g, balls[i], phases[i], t);
          if (phases[i].az) updateDrop(g, balls[i], shot);
        }
      remaining -= t;
      if (e) {
        if (!e.b || !splitImpact(g, balls, e, shot)) resolve(g, e, shot);
        if (stopAtContact && e.type !== 'bed') return e;
      }
      if (t > 1e-11) simultaneous = 0;
      else if (++simultaneous > 128) {
        // Bound inelastic collapse at the roundoff scale.
        shot.degenerate = (shot.degenerate || 0) + 1;
        // Let the time cursor escape a numerically identical root. At
        // maximum shot speed this advances by less than 0.00001 mm.
        const epsilon = Math.min(remaining, 1e-9);
        for (const b of balls) if (!b.sunk) advance(g, b, phase(g, b), epsilon);
        remaining -= epsilon;
        simultaneous = 0;
        if (++recoveries >= 3) {
          shot.timeDebt = remaining;
          shot.maxDebt = Math.max(shot.maxDebt || 0,remaining);
          return null;
        }
      }
      if (stopAtContact && !balls[0].vx && !balls[0].vy && !balls[0].wx && !balls[0].wy) break;
    }
    return null;
  }

  function step(g, balls, shot) {
    const debt=shot.timeDebt || 0;
    if (debt) shot.timeDebt=0;
    simulate(g, balls, shot, STEP+debt);
    if (shot.timeDebt) return true;
    return balls.some(
      (b) =>
        !b.sunk && (b.z !== g.r || b.vz || b.over >= 0 || Math.hypot(b.vx, b.vy, b.wx * g.r, b.wy * g.r) > 1e-7 || b.wz)
    );
  }

  const copy = (b) => ({ ...b, orientation: b.orientation.slice() });
  function previewState() {
    return { first: null, offTable: [], potted: [] };
  }

  // Unit speed makes event time a geometric distance. Only the probe moves.
  function guideSegment(g, origin, blockers, dx, dy, limit) {
    const probe = ball(g, 0, origin.x, origin.y);
    probe.vx = dx;
    probe.vy = dy;
    const scene = [probe, ...blockers];
    const phases = scene.map((b) => (b.sunk ? null : { ax: 0, ay: 0, az: 0 }));
    const event = firstEvent(g, scene, phases, limit);
    const distance = event?.t ?? limit;
    return { x: origin.x + dx * distance, y: origin.y + dy * distance, distance, target: event?.b ?? undefined };
  }

  function objectGuideLength(g, alignment) {
    const maxDiameters = g.mode === 'snooker' ? 8.5 : 5;
    return 2 * g.r * (1 + (maxDiameters - 1) * alignment);
  }

  function ray(g, balls, angle, side = 0) {
    const heading = launchAngle(g, angle, side);
    const dx = Math.cos(heading),
      dy = Math.sin(heading);
    const hit = guideSegment(g, balls[0], balls.slice(1), dx, dy, g.w + g.h);
    if (!hit.target) return hit;

    const x = hit.target.x - hit.x,
      y = hit.target.y - hit.y;
    const separation = Math.hypot(x, y);
    if (!separation) return hit;
    const nx = x / separation,
      ny = y / separation;
    const alignment = clamp(dx * nx + dy * ny, 0, 1);
    const start = g.r + 1;
    hit.objectPath = guideSegment(g, hit.target, [], nx, ny, start + objectGuideLength(g, alignment));
    hit.objectPath.startX = hit.target.x + nx * start;
    hit.objectPath.startY = hit.target.y + ny * start;

    // Signed projection onto the contact tangent selects the outgoing side.
    const tangent = dy * nx - dx * ny;
    if (Math.abs(tangent) > 1e-9) {
      const sign = Math.sign(tangent);
      const blockers = balls.filter((b) => b !== balls[0] && b !== hit.target);
      hit.cuePath = guideSegment(g, hit, blockers, -ny * sign, nx * sign, 10 * g.r * Math.abs(tangent));
    }
    return hit;
  }

  // Full dynamic preview is reserved for the developer lab.
  function preview(g, balls, angle, side = 0, top = 0, power = 0.45, opening = false) {
    const cloned = balls.map(copy),
      cue = cloned[0];
    strike(g, cue, angle, power, side, top, opening);
    const speed = Math.hypot(cue.vx, cue.vy),
      dx = cue.vx / speed,
      dy = cue.vy / speed;
    const shot = previewState();
    // Until first contact the cue travels on a straight line, so each
    // analytic motion phase can be searched in one interval.
    const e = simulate(g, cloned, shot, 60, true);
    const hit = { x: cue.x, y: cue.y, distance: Math.hypot(cue.x - balls[0].x, cue.y - balls[0].y) };
    if (!e?.b) return hit;
    const obj = e.b;
    hit.target = balls.find((b) => b.id === obj.id);
    const alignment = clamp((dx * e.normal[0] + dy * e.normal[1]) / (2 * g.r), 0, 1);
    const start = g.r + 1,
      length = start + objectGuideLength(g, alignment);
    // The object line is a chord of its simulated path. Ignore blockers
    // beyond first contact by design. For a shot too weak to span the guide,
    // extend its last tangent to the usual length or the first table boundary.
    const probe = copy(obj);
    const single = [probe];
    let travel = 0,
      ux = 0,
      uy = 0,
      clipped = false;
    for (let i = 0; i < HZ && travel < length; i++) {
      const speed = Math.hypot(probe.vx, probe.vy);
      if (speed < 1e-8) break;
      ux = probe.vx / speed;
      uy = probe.vy / speed;
      // After pure rolling begins, the remaining trajectory is straight.
      if (phase(g, probe).state === 'roll') break;
      const obstacle = simulate(g, single, shot, STEP, true);
      travel = Math.hypot(probe.x - obj.x, probe.y - obj.y);
      if (obstacle || probe.sunk) {
        clipped = true;
        break;
      }
    }
    if (!clipped && travel < length && (ux || uy)) {
      const along = (probe.x - obj.x) * ux + (probe.y - obj.y) * uy;
      const remaining = Math.sqrt(along * along + length * length - travel * travel) - along;
      Object.assign(probe, { vx: ux, vy: uy, vz: 0 });
      const clip = firstEvent(g, single, [{ ax: 0, ay: 0, az: 0 }], remaining);
      probe.x += ux * (clip?.t ?? remaining);
      probe.y += uy * (clip?.t ?? remaining);
      travel = Math.hypot(probe.x - obj.x, probe.y - obj.y);
    }
    if (travel > 0) {
      ux = (probe.x - obj.x) / travel;
      uy = (probe.y - obj.y) / travel;
      const distance = Math.min(length, travel);
      hit.objectPath = {
        startX: obj.x + ux * start,
        startY: obj.y + uy * start,
        x: obj.x + ux * distance,
        y: obj.y + uy * distance,
        distance
      };
    }
    // Subsequent collisions of the object ball are outside the guide scope.
    const outgoing = cloned.filter((b) => b !== obj);
    const points = [];
    let distance = 0;
    for (let i = 0; i < 0.8 * HZ && distance < 10 * g.r; i++) {
      const x = cue.x,
        y = cue.y;
      const next = simulate(g, outgoing, shot, STEP, true);
      const ds = Math.hypot(cue.x - x, cue.y - y);
      if (ds > 0) {
        const k = Math.min(1, (10 * g.r - distance) / ds);
        distance += k * ds;
        if (i % (HZ / 100) === 0 || k < 1 || next) points.push([x + (cue.x - x) * k, y + (cue.y - y) * k]);
      }
      if (next || (!ds && !cue.wx && !cue.wy)) break;
    }
    if (points.length) {
      const [x, y] = points.at(-1);
      hit.cuePath = { x, y, points, distance };
    }
    return hit;
  }

  globalThis.CuePhysics = {
    ENGINE: 3,
    materials,
    energy,
    phase,
    HZ,
    STEP,
    MAX_SPIN,
    COLORS,
    ball,
    tableGeometry,
    rack,
    spots,
    isCloth,
    canPlaceCue,
    restoreCue,
    respot,
    strike,
    step,
    ray,
    preview,
    clamp,
    normalizeOrientation,
    blendOrientation
  };
})();
