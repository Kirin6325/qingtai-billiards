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

  function follow(ctx, points, closed = false) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(...points[i]);
    if (closed) ctx.closePath();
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
    follow(ctx, g.bed, true);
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

    ctx.lineJoin = 'round';
    ctx.lineCap = 'butt';
    for (const {path, shapes, outwardX, outwardY} of g.cushions) {
      const backEdge = width => path.slice().reverse().map(([x, y], i) => {
        const end = Math.min(i, path.length - 1 - i);
        const offset = width * (.28 + .72 * Math.min(1, end / 10));
        return [x + outwardX * offset, y + outwardY * offset];
      });
      const backing = backEdge(36);
      follow(ctx, path.concat(backing), true);
      ctx.fillStyle = pool ? '#285840' : '#2b633e';
      ctx.fill();
      const bevel = backEdge(25);
      follow(ctx, path.concat(bevel), true);
      ctx.fillStyle = pool ? '#39755a' : '#408457';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(...path[0]);
      for (const s of shapes) {
        if (s.radius) ctx.arc(s.cx,s.cy,s.radius,s.start,s.end,s.ccw);
        else ctx.lineTo(s.u,s.v);
      }
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#afd5a85e';
      ctx.stroke();
    }

    for (const p of g.pockets) {
      follow(ctx, p.rear);
      ctx.strokeStyle = '#241910';
      ctx.lineWidth = 17;
      ctx.stroke();
      ctx.strokeStyle = '#70513a';
      ctx.lineWidth = 10;
      ctx.stroke();
      const cavity = ctx.createLinearGradient(p.mouthX, p.mouthY,
        p.mouthX - p.inwardX * p.rearDepth, p.mouthY - p.inwardY * p.rearDepth);
      cavity.addColorStop(0, '#20241a');
      cavity.addColorStop(.55, '#070b08');
      cavity.addColorStop(1, '#191710');
      follow(ctx, p.opening, true);
      ctx.fillStyle = cavity;
      ctx.fill();
      follow(ctx, p.slate);
      ctx.strokeStyle = '#a3c49d74';
      ctx.lineWidth = 2.6;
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

  function makeTile(size) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = size;
    return tile;
  }

  function sphereSamples(size) {
    const result = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const sx = (2 * x + 1) / size - 1;
        const sy = (2 * y + 1) / size - 1;
        const distance = Math.hypot(sx, sy);
        const alpha = CuePhysics.clamp((1 - distance) * size / 2 + .5, 0, 1);
        if (!alpha) continue;
        const nx = sx / Math.max(1, distance);
        const ny = sy / Math.max(1, distance);
        const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
        const diffuse = .49 + .50 * Math.max(0, -.47 * nx - .52 * ny + .713 * nz);
        const highlight = 90 * Math.max(0, -.27 * nx - .30 * ny + .914 * nz) ** 45;
        result.push({offset: (y * size + x) * 4, nx, ny, nz, diffuse, highlight, alpha: 255 * alpha});
      }
    }
    return result;
  }

  function createBallPainter() {
    const glyphSize = 32;
    const glyphCanvas = makeTile(glyphSize);
    const glyph = glyphCanvas.getContext('2d', {willReadFrequently: true});
    const marks = new Map();
    const tiles = new Map();
    const shadow = makeTile(32);
    const shadowCtx = shadow.getContext('2d');
    const penumbra = shadowCtx.createRadialGradient(16, 16, 4, 16, 16, 16);
    penumbra.addColorStop(0, '#030905c9');
    penumbra.addColorStop(.55, '#050e098c');
    penumbra.addColorStop(1, '#050e0900');
    dot(shadowCtx, 16, 16, 16, penumbra);
    let size = 0;
    let samples = [];

    function numberMask(id) {
      if (!marks.has(id)) {
        glyph.clearRect(0, 0, glyphSize, glyphSize);
        glyph.font = `bold ${id < 10 ? 29 : 23}px sans-serif`;
        glyph.textBaseline = 'middle';
        glyph.textAlign = 'center';
        glyph.fillText(String(id), glyphSize / 2, glyphSize / 2 + 1);
        marks.set(id, glyph.getImageData(0, 0, glyphSize, glyphSize).data);
      }
      return marks.get(id);
    }

    function render(tile, b, spinSpeed) {
      const pool = typeof b.id === 'number';
      const stripe = pool && b.id > 8;
      const ink = pool && b.id !== 0 ? numberMask(b.id) : null;
      const rgb = Number.parseInt(COLORS[stripe ? b.id - 8 : String(b.id).split('-')[0]].slice(1), 16);
      const red = rgb >> 16;
      const green = rgb >> 8 & 255;
      const blue = rgb & 255;
      const blur = CuePhysics.clamp((spinSpeed - 33) / 165, 0, .7);
      const [x, y, z, w] = b.orientation;
      // Sample the visible hemisphere in table coordinates, then undo the ball rotation to read its surface.
      const xx = 1 - 2 * (y * y + z * z), xy = 2 * (x * y + z * w), xz = 2 * (x * z - y * w);
      const yx = 2 * (x * y - z * w), yy = 1 - 2 * (x * x + z * z), yz = 2 * (y * z + x * w);
      const zx = 2 * (x * z + y * w), zy = 2 * (y * z - x * w), zz = 1 - 2 * (x * x + y * y);
      const {data} = tile.pixels;
      const edge = size / 2;
      for (const {offset, nx, ny, nz, diffuse, highlight, alpha} of samples) {
        const u = xx * nx + xy * ny + xz * nz;
        const v = yx * nx + yy * ny + yz * nz;
        const t = zx * nx + zy * ny + zz * nz;
        const white = stripe ? CuePhysics.clamp((Math.abs(v) - .52) * edge + .5, 0, 1) * (1 - blur) + .48 * blur : 0;
        let r = red + (240 - red) * white;
        let g = green + (232 - green) * white;
        let bColor = blue + (210 - blue) * white;
        if (ink) {
          const spot = CuePhysics.clamp((Math.abs(t) - .88) * edge + .5, 0, 1) * (1 - blur);
          const col = Math.floor((.5 + (t < 0 ? -u : u) / .86) * glyphSize);
          const row = Math.floor((.5 + v / .86) * glyphSize);
          const letter = col >= 0 && col < glyphSize && row >= 0 && row < glyphSize ? ink[(row * glyphSize + col) * 4 + 3] / 255 : 0;
          r += (246 - 198 * letter - r) * spot;
          g += (238 - 192 * letter - g) * spot;
          bColor += (216 - 174 * letter - bColor) * spot;
        } else if (b.id === 0) {
          const dot = CuePhysics.clamp((Math.max(Math.abs(u), Math.abs(v), Math.abs(t)) - .980) * size, 0, 1) * (1 - blur);
          r += (176 - r) * dot;
          g += (53 - g) * dot;
          bColor += (48 - bColor) * dot;
        } else {
          const logo = CuePhysics.clamp((Math.abs(t) - .982) * size, 0, 1) * .47 * (1 - blur);
          r += (236 - r) * logo;
          g += (220 - g) * logo;
          bColor += (192 - bColor) * logo;
        }
        data[offset] = r * diffuse + highlight;
        data[offset + 1] = g * diffuse + highlight;
        data[offset + 2] = bColor * diffuse + highlight;
        data[offset + 3] = alpha;
      }
      tile.ctx.putImageData(tile.pixels, 0, 0);
      tile.orientation = b.orientation.slice();
      tile.spinSpeed = spinSpeed;
    }

    function drawShadow(ctx, g, b) {
      if (b.sunk || b.pocket >= 0 || b.z < 0) return;
      const lift = Math.max(0, b.z - g.r);
      const radius = g.r + Math.min(lift * .22, g.r);
      const x = b.x + g.r * .20 + lift * .42;
      const y = b.y + g.r * .24 + lift * .48;
      ctx.globalAlpha = 1 / (1 + lift / g.r);
      ctx.drawImage(shadow, x - radius, y - radius, radius * 2, radius * 2);
      ctx.globalAlpha = 1;
    }

    function draw(ctx, g, b, pixelScale) {
      if (b.sunk || b.z <= -g.r) return;
      const nextSize = CuePhysics.clamp(Math.ceil(2 * g.r * pixelScale) + 2, 16, 48);
      if (size !== nextSize) {
        size = nextSize;
        samples = sphereSamples(size);
        tiles.clear();
      }
      let tile = tiles.get(b.id);
      if (!tile) {
        const canvas = makeTile(size);
        const context = canvas.getContext('2d');
        tile = {canvas, ctx: context, pixels: context.createImageData(size, size), orientation: []};
        tiles.set(b.id, tile);
      }
      const spinSpeed = b.spinSpeed ?? Math.hypot(b.wx, b.wy, b.wz);
      if (spinSpeed !== tile.spinSpeed || !b.orientation.every((value, i) => value === tile.orientation[i])) render(tile, b, spinSpeed);
      const pocket = g.pockets[b.pocket];
      const clipped = pocket || b.z < 0;
      if (clipped) {
        ctx.save();
        if (pocket) {
          follow(ctx, pocket.opening, true);
          ctx.clip();
          ctx.globalAlpha = .45 + .55 * Math.max(0, b.z / g.r);
        }
        if (b.z < 0) {
          ctx.beginPath();
          ctx.arc(b.x, b.y, Math.sqrt(g.r * g.r - b.z * b.z), 0, Math.PI * 2);
          ctx.clip();
        }
      }
      ctx.drawImage(tile.canvas, b.x - g.r, b.y - g.r, g.r * 2, g.r * 2);
      if (clipped) ctx.restore();
    }

    return {draw, drawShadow};
  }

  let lastGuide;
  function drawAim(ctx, g, balls, {angle, side, isLegal}) {
    const cue = balls[0];
    const key = [angle,side,...balls.map(b=>[b.id,b.x,b.y,b.z,b.sunk].join(','))].join('|');
    if (g !== lastGuide?.g || key !== lastGuide.key) {
      lastGuide = {g,key,hit:ray(g, balls, angle, side)};
    }
    const hit = lastGuide.hit;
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
      const exit = hit.cuePath;
      if (exit && exit.distance > 1) {
        ctx.setLineDash([7, 6]);
        ctx.strokeStyle = '#b8e9ff';
        ctx.lineWidth = 4.2;
        ctx.beginPath();
        ctx.moveTo(hit.x, hit.y);
        ctx.lineTo(exit.x, exit.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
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
    ctx.restore();
  }

  function drawStick(ctx, g, ball, aim) {
    const {angle, power, fade} = aim;
    const cue = fade === undefined ? ball : aim;
    const gap = fade === undefined ? (aim.gap ?? 19 + power * 140) : -36 * fade;
    ctx.save();
    if (fade !== undefined) ctx.globalAlpha = 1 - fade;
    ctx.translate(cue.x, cue.y);
    ctx.rotate(angle);
    const tip = -g.r - 3 - gap;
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

  // One instanced quad per sphere. Pocket masks remain in the table's 2D path.
  function spheres(canvas, invalidate) {
    if (!canvas.closest('.table-stage') || new URLSearchParams(location.search).get('renderer') === 'canvas') return null;
    const overlay = document.createElement('canvas');
    // Keep WebGL offscreen. The WebView presents one complete 2D frame.
    const gl = overlay.getContext('webgl2',{alpha:true,antialias:false,depth:false});
    if (!gl) return null;
    function shader(type,source) {
      const s = gl.createShader(type);
      gl.shaderSource(s,'#version 300 es\nprecision highp float;\n'+source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
      return s;
    }
    const program = gl.createProgram();
    gl.attachShader(program,shader(gl.VERTEX_SHADER,`
      layout(location=0) in vec4 sphere;
      layout(location=1) in vec4 quat;
      layout(location=2) in vec4 pigment;
      uniform vec2 size;
      out vec2 uv;
      flat out vec4 q;
      flat out vec4 color;
      flat out float blur;
      void main(){
        uv=vec2(gl_VertexID & 1,gl_VertexID >> 1)*2.-1.;
        uv*=1.+1./sphere.z;
        gl_Position=vec4(((sphere.xy+uv*sphere.z)/size*2.-1.)*vec2(1.,-1.),0.,1.);
        q=quat; color=pigment; blur=sphere.w;
      }`));
    gl.attachShader(program,shader(gl.FRAGMENT_SHADER,`
      in vec2 uv;
      flat in vec4 q;
      flat in vec4 color;
      flat in float blur;
      uniform sampler2D atlas;
      out vec4 pixel;
      float edge(float x,float limit){
        float w=max(.0001,fwidth(x)*.55);
        return smoothstep(limit-w,limit+w,x);
      }
      void main(){
        float r=length(uv);
        float alpha=1.-edge(r,1.);
        vec3 n=vec3(uv/max(1.,r),sqrt(max(0.,1.-r*r)));
        vec3 p=n+2.*cross(q.xyz,cross(q.xyz,n)-q.w*n);
        vec3 c=color.rgb;
        float id=color.a;
        if(id>8.) c=mix(c,vec3(240,232,210),mix(edge(abs(p.y),.52),.48,blur));
        if(id>0.){
          vec2 st=vec2(sign(p.z)*p.x,p.y)/.86+.5;
          float ink=texture(atlas,(vec2(id,0.)+clamp(st,.003,.997))/vec2(16.,1.)).a;
          c=mix(c,mix(vec3(246,238,216),vec3(48,46,42),ink),edge(abs(p.z),.88)*(1.-blur));
        } else if(id==0.){
          c=mix(c,vec3(176,53,48),edge(max(max(abs(p.x),abs(p.y)),abs(p.z)),.98)*(1.-blur));
        } else c=mix(c,vec3(236,220,192),edge(abs(p.z),.982)*.47*(1.-blur));
        float light=.49+.5*max(0.,dot(n,vec3(-.47,-.52,.713)));
        float shine=90.*pow(max(0.,dot(n,vec3(-.27,-.30,.914))),45.);
        pixel=vec4((c*light+shine)/255.,alpha);
      }`));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const size = gl.getUniformLocation(program,'size');
    const atlas = makeTile(64);
    atlas.width = 16*64;
    const pen = atlas.getContext('2d');
    pen.textAlign='center';
    pen.textBaseline='middle';
    for (let id=1;id<=15;id++) {
      pen.font='bold '+(id<10?58:46)+'px sans-serif';
      pen.fillText(String(id),id*64+32,34);
    }
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,atlas);
    gl.generateMipmap(gl.TEXTURE_2D);
    const data = new Float32Array(32*12);
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER,data.byteLength,gl.DYNAMIC_DRAW);
    for (let i=0;i<3;i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i,4,gl.FLOAT,false,48,16*i);
      gl.vertexAttribDivisor(i,1);
    }
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    const timer=gl.getExtension('EXT_disjoint_timer_query_webgl2');
    let query, gpuMs;
    if (gl.getError() !== gl.NO_ERROR) return null;
    overlay.addEventListener('webglcontextlost',invalidate);
    return {overlay,get gpuMs(){return gpuMs;},draw(g,balls,t,d) {
      if (gl.isContextLost()) throw Error('context lost');
      if (canvas.width!==overlay.width || canvas.height!==overlay.height) {
        overlay.width=canvas.width;
        overlay.height=canvas.height;
        gl.viewport(0,0,overlay.width,overlay.height);
        gl.uniform2f(size,overlay.width,overlay.height);
      }
      let k=0;
      for (const b of balls) {
        if (b.sunk || b.pocket>=0 || b.z<0) continue;
        const id=typeof b.id==='number'?b.id:-1;
        const rgb=parseInt(COLORS[id<0?b.id.split('-')[0]:id>8?id-8:id].slice(1),16);
        data[k++]=(t.x+b.x*t.scale)*d;
        data[k++]=(t.y+b.y*t.scale)*d;
        data[k++]=g.r*t.scale*d;
        data[k++]=CuePhysics.clamp(((b.spinSpeed??Math.hypot(b.wx,b.wy,b.wz))-33)/165,0,.7);
        data.set(b.orientation,k); k+=4;
        data[k++]=rgb>>16; data[k++]=rgb>>8&255; data[k++]=rgb&255; data[k++]=id;
      }
      if (timer && query && gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE)) {
        if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) gpuMs=gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6;
        gl.deleteQuery(query); query=null;
      }
      const measure=timer && !query;
      if (measure) gl.beginQuery(timer.TIME_ELAPSED_EXT,query=gl.createQuery());
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bufferSubData(gl.ARRAY_BUFFER,0,data,0,k);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,k/12);
      if (measure) gl.endQuery(timer.TIME_ELAPSED_EXT);
    }};
  }

  function createView(canvas) {
    let gpu;
    function fallback() {
      gpu=null;
      canvas.dataset.renderer='canvas';
      canvas.dispatchEvent(new Event('rendererchange'));
    }
    try { gpu=spheres(canvas,fallback); } catch (_) { fallback(); }
    canvas.dataset.renderer=gpu?'webgl2':'canvas';
    const layer = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    // Keep the infrequently rebuilt table cache independent of GPU texture eviction.
    const bg = layer.getContext('2d', {willReadFrequently: true});
    let cached = false;
    let checkFrame = true;
    let wasAiming = false;
    function invalidateTable() {
      cached = false;
      geometry = null;
      canvas.dispatchEvent(new Event('rendererchange'));
    }
    layer.addEventListener('contextlost', invalidateTable);
    layer.addEventListener('contextrestored', invalidateTable);
    canvas.addEventListener('contextrestored', invalidateTable);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) invalidateTable();
    });
    const ballPainter = createBallPainter();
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
      cached = false;
      checkFrame = true;
      if (width && height && bg && !bg.isContextLost?.()) {
        bg.setTransform(density * scale, 0, 0, density * scale, density * transform.x, density * transform.y);
        drawTable(bg, g);
        cached = true;
      }
    }

    function draw(g, balls, aim, placement, prediction) {
      layout(g);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      // A driver may silently discard a backing store as play switches to motion.
      const aiming = Boolean(aim && aim.fade === undefined);
      if (aiming !== wasAiming) checkFrame = true;
      wasAiming = aiming;
      if (cached) {
        try {
          ctx.drawImage(layer, 0, 0);
          // Sample on rebuild and aim transitions, before adding any balls.
          if (checkFrame) {
            const [red, green, blue, alpha] = ctx.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data;
            cached = alpha === 255 && green > red && green > blue;
            checkFrame = false;
          }
        } catch (_) { cached = false; }
      }
      ctx.setTransform(density * transform.scale, 0, 0, density * transform.scale, density * transform.x, density * transform.y);
      if (!cached) {
        ctx.save();
        drawTable(ctx, g);
        ctx.restore();
      }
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
      if (aiming && !balls[0].sunk) drawAim(ctx, g, balls, aim);
      if (prediction) {
        ctx.save();
        ctx.lineWidth=5;
        prediction.forEach(({path,sunk},i)=>{
          if (path.length<2) return;
          ctx.strokeStyle=i?'#ffd585bf':'#95ffefdf';
          follow(ctx,path);
          ctx.stroke();
          const [x,y]=path.at(-1);
          ctx.beginPath();
          ctx.arc(x,y,g.r,0,2*Math.PI);
          if (sunk) {ctx.fillStyle='#ffd585aa';ctx.fill();}
          else ctx.stroke();
        });
        ctx.restore();
      }
      for (const b of balls) ballPainter.drawShadow(ctx, g, b);
      const elevated = balls.some(b => !b.sunk && b.z > g.r + .01);
      const drawOrder = elevated ? balls.slice().sort((a, b) => a.z - b.z) : balls;
      const pixelScale = density * transform.scale;
      if (gpu) {
        try {
          gpu.draw(g, drawOrder, transform, density);
          for (const b of drawOrder) {
            if (b.pocket >= 0 || b.z < 0) ballPainter.draw(ctx, g, b, pixelScale);
          }
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          try { ctx.drawImage(gpu.overlay, 0, 0); }
          finally { ctx.restore(); }
        } catch (_) { fallback(); }
      }
      if (!gpu) {
        for (const b of drawOrder) ballPainter.draw(ctx, g, b, pixelScale);
      }
      // The shaft passes above intervening balls, including during follow-through.
      if (aim && !balls[0].sunk) drawStick(ctx, g, balls[0], aim);
    }

    function point(event, g) {
      layout(g);
      const rect = canvas.getBoundingClientRect();
      return {x: (event.clientX - rect.left - transform.x) / transform.scale,
        y: (event.clientY - rect.top - transform.y) / transform.scale};
    }

    return {draw, point, get gpuMs(){return gpu?.gpuMs;}, touchRadius: () => 18 / transform.scale};
  }

  globalThis.createCueView = createView;
})();
