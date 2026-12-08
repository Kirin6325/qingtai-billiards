'use strict';

(() => {
  const {COLORS, ray} = CuePhysics;

  function rounded(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function dot(ctx, x, y, radius, fill) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function drawTable(ctx, g) {
    const {w, h, rail: r} = g;
    rounded(ctx, -r, -r + 17, w + r * 2, h + r * 2, 65);
    ctx.fillStyle = '#070d09';
    ctx.fill();

    const wood = ctx.createLinearGradient(0, -r, 0, h + r);
    wood.addColorStop(0, '#75503a');
    wood.addColorStop(.18, '#3b2920');
    wood.addColorStop(.8, '#483025');
    wood.addColorStop(1, '#6a442c');
    rounded(ctx, -r, -r, w + r * 2, h + r * 2, 58);
    ctx.fillStyle = wood;
    ctx.fill();
    ctx.strokeStyle = '#a07a4c';
    ctx.lineWidth = 4;
    ctx.stroke();
    rounded(ctx, -r + 16, -r + 16, w + (r - 16) * 2, h + (r - 16) * 2, 44);
    ctx.strokeStyle = '#b18a5677';
    ctx.lineWidth = 2;
    ctx.stroke();

    const felt = ctx.createRadialGradient(w * .39, h * .35, 20, w * .48, h * .48, w * .72);
    const pool = g.mode === 'pool';
    felt.addColorStop(0, pool ? '#338765' : '#41894f');
    felt.addColorStop(.64, pool ? '#21664e' : '#2d6d42');
    felt.addColorStop(1, pool ? '#17513c' : '#1d5231');
    rounded(ctx, -30, -30, w + 60, h + 60, 25);
    ctx.fillStyle = felt;
    ctx.fill();
    ctx.save();
    ctx.clip();
    for (let y = 0; y < h; y += 9) {
      ctx.fillStyle = y % 2 ? '#fff03a0a' : '#041c140a';
      ctx.fillRect(0, y, w, 1.8);
    }
    ctx.restore();

    ctx.beginPath();
    ctx.moveTo(g.baulk, 0);
    ctx.lineTo(g.baulk, h);
    if (!pool) {
      ctx.moveTo(g.baulk, h / 2 - 292);
      ctx.arc(g.baulk, h / 2, 292, -Math.PI / 2, Math.PI / 2);
    }
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = '#f4edd384';
    ctx.stroke();
    if (pool) {
      dot(ctx, w / 4, h / 2, 5.5, '#f4edd384');
      dot(ctx, g.baulk, h / 2, 5.5, '#f4edd384');
    } else {
      for (const [x, y] of Object.values(CuePhysics.spots(g))) dot(ctx, x, y, 5.2, '#f4edd38f');
    }

    for (const p of g.pockets) {
      const {radius} = p;
      dot(ctx, p.x, p.y, radius + 6, '#261b15');
      const cavity = ctx.createRadialGradient(p.x, p.y, radius * .15, p.x, p.y, radius);
      cavity.addColorStop(0, '#070b08');
      cavity.addColorStop(.72, '#0f1310');
      cavity.addColorStop(1, '#25241c');
      dot(ctx, p.x, p.y, radius, cavity);
    }

    ctx.lineJoin = 'round';
    ctx.lineCap = 'butt';
    for (const {path, outwardX, outwardY} of g.cushions) {
      ctx.beginPath();
      for (const [index, [x, y]] of path.entries()) index ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      for (let index = path.length - 1; index >= 0; index--) {
        const [x, y] = path[index];
        ctx.lineTo(x + outwardX * 29, y + outwardY * 29);
      }
      ctx.closePath();
      ctx.fillStyle = pool ? '#326b4f' : '#377950';
      ctx.fill();
      ctx.beginPath();
      for (const [index, [x, y]] of path.entries()) index ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#afd5a85e';
      ctx.stroke();
    }

    if (pool) {
      function diamond(x, y) {
        ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4);
        ctx.fillStyle = '#efcc88b0'; ctx.fillRect(-5, -5, 10, 10); ctx.restore();
      }
      for (let i = 1; i < 8; i++) if (i !== 4) {
        diamond(w * i / 8, -r * .62);
        diamond(w * i / 8, h + r * .62);
      }
      for (let i = 1; i < 4; i++) {
        diamond(-r * .62, h * i / 4);
        diamond(w + r * .62, h * i / 4);
      }
    }
  }

  function drawBall(ctx, g, b) {
    if (b.sunk || b.z <= -g.r) return;
    const pocket = g.pockets[b.pocket];
    const r = b.z < 0 ? Math.sqrt(g.r * g.r - b.z * b.z) : g.r;
    if (r < .5) return;
    const pool = typeof b.id === 'number';
    const stripe = pool && b.id > 8;
    const color = COLORS[stripe ? b.id - 8 : String(b.id).split('-')[0]];
    ctx.save();
    if (pocket) {
      ctx.beginPath();
      ctx.arc(pocket.x, pocket.y, pocket.radius, 0, Math.PI * 2);
      ctx.clip();
      ctx.globalAlpha = .55 + .45 * Math.max(0, b.z / g.r);
    } else if (b.z >= 0) {
      const lift = Math.max(0, (b.z - g.r) * .32);
      dot(ctx, b.x + r * .16 + lift, b.y + r * .25 + lift, r * 1.04, '#08130b80');
    }
    ctx.translate(b.x, b.y);
    dot(ctx, 0, 0, r, stripe ? '#ece7d0' : color);
    ctx.clip();
    if (stripe) {
      ctx.save();
      ctx.rotate(b.rotation);
      ctx.fillStyle = color;
      ctx.fillRect(-r, -r * .58, r * 2, r * 1.16);
      ctx.restore();
    }
    const light = ctx.createRadialGradient(-r * .34, -r * .41, r * .03, r * .10, r * .21, r * 1.16);
    light.addColorStop(0, '#fffbd8a8');
    light.addColorStop(.3, '#fffbd830');
    light.addColorStop(.6, '#141a0b00');
    light.addColorStop(1, '#060a06b0');
    dot(ctx, 0, 0, r, light);
    if (pool && b.id !== 0) {
      dot(ctx, r * .07, r * .08, r * .45, '#f7f0db');
      ctx.fillStyle = '#25241f';
      ctx.font = `bold ${r * (stripe ? .60 : .73)}px sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillText(String(b.id), r * .07, r * .12);
    }
    ctx.restore();
  }

  function drawAim(ctx, g, balls, {angle, power, side, isLegal}) {
    const cue = balls[0];
    const hit = ray(g, balls, angle, side);
    ctx.save();
    ctx.strokeStyle = '#fff4d1a1';
    ctx.lineWidth = 3.8;
    ctx.setLineDash([13, 12]);
    ctx.beginPath();
    ctx.moveTo(cue.x, cue.y);
    ctx.lineTo(hit.x, hit.y);
    ctx.stroke();
    ctx.setLineDash([]);
    if (hit.target) {
      const legal = isLegal(hit.target.id);
      const path = hit.objectPath;
      if (path && path.distance > g.r + 2) {
        ctx.beginPath();
        ctx.moveTo(path.startX, path.startY);
        ctx.lineTo(path.x, path.y);
        ctx.strokeStyle = legal ? '#f9db8abc' : '#ff8d80b5';
        ctx.lineWidth = 5.3;
        ctx.lineCap = 'round';
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(hit.x, hit.y, g.r, 0, Math.PI * 2);
      ctx.strokeStyle = legal ? '#fff4d1b0' : '#ff786e';
      ctx.lineWidth = legal ? 3.8 : 7;
      if (!legal) {
        const diagonal = g.r / Math.SQRT2;
        ctx.moveTo(hit.x - diagonal, hit.y + diagonal);
        ctx.lineTo(hit.x + diagonal, hit.y - diagonal);
      }
      ctx.stroke();
    }
    ctx.translate(cue.x, cue.y);
    ctx.rotate(angle);
    const tip = -g.r - 19 - power * 48;
    const tail = tip - g.w * .22;
    const shaft = ctx.createLinearGradient(0, -10, 0, 10);
    shaft.addColorStop(0, '#805133');
    shaft.addColorStop(.47, '#f0c987');
    shaft.addColorStop(1, '#6d492c');
    ctx.beginPath();
    ctx.moveTo(tip, -5); ctx.lineTo(tail, -13); ctx.lineTo(tail, 13); ctx.lineTo(tip, 5);
    ctx.closePath();
    ctx.fillStyle = shaft;
    ctx.fill();
    ctx.fillStyle = '#493428'; ctx.fillRect(tail, -12, (tip - tail) * .3, 24);
    ctx.fillStyle = '#f8e8be'; ctx.fillRect(tip - 11, -5.5, 9, 11);
    ctx.fillStyle = '#5d8493'; ctx.fillRect(tip - 2, -5.5, 5, 11);
    ctx.restore();
  }

  function createView(canvas) {
    const layer = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const bg = layer.getContext('2d');
    let geometry, transform, cssWidth, cssHeight, density;

    function layout(g) {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const pixelRatio = Math.min(2, window.devicePixelRatio || 1);
      if (g === geometry && width === cssWidth && height === cssHeight && density === pixelRatio) return;
      geometry = g;
      cssWidth = width;
      cssHeight = height;
      density = pixelRatio;
      canvas.width = layer.width = Math.max(1, Math.round(width * density));
      canvas.height = layer.height = Math.max(1, Math.round(height * density));
      const scale = Math.max(.0001, Math.min((width - 14) / (g.w + 2 * g.rail), (height - 14) / (g.h + 2 * g.rail)));
      transform = {scale, x: (width - g.w * scale) / 2, y: (height - g.h * scale) / 2};
      bg.setTransform(density * scale, 0, 0, density * scale, density * transform.x, density * transform.y);
      drawTable(bg, g);
    }

    function draw(g, balls, aim, placement) {
      layout(g);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(layer, 0, 0);
      ctx.setTransform(density * transform.scale, 0, 0, density * transform.scale, density * transform.x, density * transform.y);
      if (placement && !balls[0].sunk) {
        ctx.fillStyle = '#dcffb41c';
        if (placement === 'break') ctx.fillRect(g.baulk, g.r, g.w - g.r - g.baulk, g.h - 2 * g.r);
        if (placement === 'd') {
          ctx.beginPath();
          ctx.arc(g.baulk, g.h / 2, 292, -Math.PI / 2, Math.PI / 2);
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(balls[0].x, balls[0].y, g.r + 9, 0, Math.PI * 2);
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#edffc1';
        ctx.stroke();
      }
      if (aim && !balls[0].sunk) drawAim(ctx, g, balls, aim);
      for (const b of balls) drawBall(ctx, g, b);
    }

    function point(event, g) {
      layout(g);
      const rect = canvas.getBoundingClientRect();
      return {x: (event.clientX - rect.left - transform.x) / transform.scale,
        y: (event.clientY - rect.top - transform.y) / transform.scale};
    }

    return {draw, point};
  }

  globalThis.createCueView = createView;
})();
