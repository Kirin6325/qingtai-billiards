'use strict';

(() => {
  const P = CuePhysics;
  const R = CueRules;
  const $ = id => document.getElementById(id);
  const table = $('table');
  const view = createCueView(table);
  const wheel = $('wheel');
  const spin = $('spin');
  const room = $('room');
  const updateDialog = $('updates');
  const resultDialog = $('match-result');
  const endedDialog = $('room-ended');
  const native = window.CueAndroid;
  const browserGuest = /^https?:$/.test(location.protocol) && location.pathname === '/play';
  const apkGuest = browserGuest && navigator.userAgent.includes('QingtaiApk/');
  const roomCodeFromLink = new URLSearchParams(location.search).get('room') || '';
  const modeNames = {pool: '中式八球', snooker: '斯诺克'};
  const entryPages = ['home', 'lan-choice', 'choose-table', 'lan-join', 'guest-entry'];
  const shotDuration = 30_000;
  const pauseCooldown = 30_000;
  const aimInterval = 50;
  const wireVersion = '3/' + P.ENGINE + '/0.11.0';
  let frameInterval = 34, jitter=0, rtt=0, lastArrival=0, liveSocket, retryAt=0;
  const motionFrames = [];
  let playTick = 0, playbackTime = 0, bufferMs = 60;
  let contacts=[], lastPing=0, lastPong=0;
  function closeStream() {
    const old=liveSocket;
    liveSocket=null;
    old?.close();
  }
  function openStream() {
    if (!window.WebSocket || liveSocket || !connected || !guestToken || performance.now()<retryAt) return;
    retryAt=performance.now()+3000;
    let socket;
    try {
      socket=new WebSocket('ws://'+location.host+'/room/live','cue.'+wireVersion.replaceAll('/','.')+'.'+guestToken);
    } catch (_) { return; }
    liveSocket=socket;
    lastPong=performance.now();
    let opened=false;
    socket.onopen=()=>{ opened=true; if (liveSocket===socket) lastPing=0; };
    socket.onmessage=e=>{
      if (liveSocket!==socket || !connected) return;
      lastPong=performance.now();
      if (e.data.startsWith('ping:')) { rtt=lastPong-Number(e.data.slice(5)); return; }
      try { receiveFrame(JSON.parse(e.data)); } catch (_) { socket.close(); }
    };
    socket.onclose=()=>{
      if (liveSocket!==socket) return;
      liveSocket=null;
      if (!opened) return;
      lastArrival=0;
      lastGuestAim=null;
      interrupt();
    };
  }
  function streamActive(){
    return liveSocket?.readyState===1;
  }
  const meter = new URLSearchParams(location.search).get('debug') === 'physics' ? document.createElement('output') : null;
  let renderMs=0, stepCount=0, degeneracies=0, intervals=[];
  let meterTime = 0, renders = 0, frames = 0, cpu = 0;
  if (meter) {
    meter.style.cssText='position:fixed;z-index:100;left:4px;bottom:4px;background:#061b20;color:#9effdc;padding:4px;pointer-events:none';
    document.body.append(meter);
  }
  const fullCircle = 2 * Math.PI;
  const increment = .01 * Math.PI / 180;
  const dragThreshold = 6;
  const dragSensitivity = .35 * Math.PI / 180;
  let mode = 'pool';
  let geometry = P.tableGeometry(mode);
  let balls = P.rack(geometry);
  let rules = R.newState(mode, true);
  let session = browserGuest ? 'guest' : 'practice';
  let choice = 'practice';
  let selectedMode = 'pool';
  let screen = 'home';
  let shot = null;
  let remoteMoving = false;
  let localAngle = Math.PI;
  let power = 0, pull = null, stroke = null, follow = null;
  let shotId = 0;
  const travel = n => n <= 20 ? n * .015 : .3 + (n - 20) * .00875;
  const percent = d => Math.round(d <= .3 ? d / .015 : 20 + (d - .3) / .00875);
  function paintPower(n, state) {
    $('power').dataset.state = state;
    $('power').style.setProperty('--pull', travel(n)*100+'%');
    $('power-value').textContent = n ? n+'%' : '';
    $('shoot').disabled = state !== 'LOCKED';
    dirty = true;
  }
  function cancelPull() {
    if (pull && $('power').hasPointerCapture(pull.id)) $('power').releasePointerCapture(pull.id);
    pull = stroke = follow = null;
    power = 0;
    paintPower(0, 'IDLE');
  }
  function startStroke() {
    if (!canAim() || !power) return cancelPull();
    stroke = {start:performance.now(), revision, pauseVersion, round, ...localAim()};
    showStatus();
  }
  function animateStroke(now) {
    if (follow && now-follow.start >= 65) { follow = null; dirty = true; }
    if (!stroke) return;
    const action = stroke;
    if (revision !== action.revision || pauseVersion !== action.pauseVersion || round !== action.round ||
        document.hidden || (deadline !== null && now >= deadline)) return interrupt();
    const progress = P.clamp((now-action.start)/65,0,1);
    action.gap = (19 + 140*action.power)*(1-progress*progress);
    paintPower(percent(travel(Math.round(action.power*100))*(1-progress*progress)), 'STRIKING');
    if (progress < 1) return;
    cancelPull();
    if (!canAim()) return;
    follow = {...action,start:now,x:balls[0].x,y:balls[0].y};
    dispatch({kind:'shoot',angle:action.angle,side:action.side,top:action.top,power:action.power});
    previousTime = now;
  }
  let side = 0;
  let top = 0;
  let rimOffset = 0;
  let previousTime = performance.now();
  let accumulator = 0;
  let lastPublication = 0;
  let dirty = true;
  table.addEventListener('rendererchange',()=>{dirty=true;});
  let revision = 0;
  let connected = false;
  let networkBusy = false;
  let guestRequest = false;
  let guestToken = '';
  let roomAddress = '';
  let roomCode = '';
  let roomDetails = '';
  let frameNumber = -1;
  let lastFrame = 0;
  let remoteReady = false;

  let emergency = false;
  let emergencyUntil = 0;
  let pauseVersion = 0;
  let round = 0;
  let rematchInviter = null;
  let roomEnding = null;
  let roomCloseTimer;
  let endedTimer;
  let afterEnded;
  let clockRemaining = shotDuration;
  let deadline = null;
  let lastBallList = '';
  let remoteAim = null;
  let publishedAim = null;
  let lastGuestAim = null;
  let lastAimRequest = -Infinity;
  let sendingAim = false;
  let placementDrag = null;
  let scanTimer;
  let scanRequest = 0;
  let foundRooms = [];
  let roomListKey = '';
  let selectedRoom = '';
  let updateMode = '';
  let hotNotice = null;
  let readHotVersion = '';
  let updateInfo = {game: '', apk: '', available: '', apkNotes: '', gameNotes: '', status: '', busy: false, ready: false, auto: false};

  function networkSession() { return session === 'host' || session === 'guest'; }

  function localPlayer() { return session === 'guest' ? 1 : 0; }

  function playerLabel(player) {
    if (networkSession()) return player === localPlayer() ? '我方' : '对方';
    return player === 0 ? '左方' : '右方';
  }

  function showScreen(next) {
    const previous = screen;
    screen = next;
    $('game').hidden = next !== 'game';
    $('entry').hidden = next === 'game';
    for (const page of entryPages) $(page).hidden = next !== page;
    dirty = true;
    native?.setUpdateHome?.(next === 'home');
    if (previous === 'lan-join' && next !== previous) clearInterval(scanTimer);
    if (next === 'lan-join' && next !== previous) {
      foundRooms = [];
      selectedRoom = '';
      renderRooms();
      $('net-status').textContent = '';
      scanRooms(true);
      scanTimer = setInterval(() => scanRooms(false), 3000);
    }
  }

  function controlsAllowed() {
    if (stroke || screen !== 'game' || room.open || emergency || shot || remoteMoving || rules.winner !== null || networkBusy || guestRequest) return false;
    if (session === 'host') return connected && rules.turn === 0;
    if (session === 'guest') return connected && remoteReady && rules.turn === 1;
    return true;
  }

  function canAim() { return controlsAllowed() && !balls[0].sunk && !placementDrag; }
  function placementArea() { return R.placementArea(rules, mode, session === 'practice'); }

  function localAim() { return {angle: localAngle, side, top, power}; }

  function sameAim(a, b) {
    return a === b || Boolean(a && b && a.angle === b.angle && a.side === b.side && (a.top ?? 0) === (b.top ?? 0) && a.power === b.power);
  }

  function validAim(aim) {
    return aim && [aim.angle, aim.side, aim.top ?? 0, aim.power].every(Number.isFinite) && aim.angle >= 0 && aim.angle < fullCircle
      && Math.hypot(aim.side, aim.top ?? 0) <= P.MAX_SPIN + .00001 && aim.power >= 0 && aim.power <= 1;
  }

  function roomCanShowAim() {
    return connected && !emergency && !shot && !remoteMoving && rules.winner === null && !placementDrag && !balls[0].sunk;
  }

  function currentRoomAim() {
    if (!roomCanShowAim()) return null;
    if (rules.turn === 0) return localAim();
    return remoteAim?.revision === revision && remoteAim.pauseVersion === pauseVersion ? remoteAim : null;
  }

  function displayedAim() {
    if (canAim()) return localAim();
    if (!roomCanShowAim()) return null;
    if (session === 'host' && rules.turn === 1) return currentRoomAim();
    if (session === 'guest' && remoteReady && rules.turn === 0) return remoteAim;
    return null;
  }

  function showStatus() {
    const sideControls = canAim();
    for (const id of ['aim-left', 'aim-right', 'spin', 'center-hit', 'power', 'shoot']) $(id).disabled = !sideControls;
    if (!sideControls && !stroke && (power || pull)) cancelPull();
    $('power').dataset.state = stroke ? 'STRIKING' : shot || remoteMoving ? 'MOVING' :
      !sideControls ? 'DISABLED' : pull ? 'DRAGGING' : power ? 'LOCKED' : 'IDLE';
    $('shoot').disabled = $('power').dataset.state !== 'LOCKED';
    wheel.setAttribute('aria-disabled', String(!sideControls));
    $('match-mode').textContent = modeNames[mode];
    const [corner, middle] = geometry.pockets;
    $('spec').textContent = `${geometry.w} × ${geometry.h} mm · 球径 ${geometry.r * 2} mm · 角袋 ${corner.width} / 中袋 ${middle.width} mm`;
    const practice = session === 'practice';
    const moving = Boolean(shot || remoteMoving);
    let notice = practice ? '自由练习' : `${playerLabel(rules.turn)}击球　目标球：${R.targetLabel(rules, balls, mode)}`;
    if (networkBusy) notice = '正在连接局域网房间…';
    else if (session === 'host' && !connected) notice = '房间等待玩家加入';
    else if (session === 'guest' && (!connected || !remoteReady)) notice = '等待房主同步';
    else if (rules.winner !== null) notice = `${playerLabel(rules.winner)}获得胜利`;
    const status = $('notice');
    if (status.textContent !== notice) status.textContent = notice;
    const area = controlsAllowed() ? placementArea() : null;
    const placementHint = {break: '按住白球，在发球线后摆球', d: '按住白球，在 D 区摆球', table: '按住白球，在台面空位摆球'};
    let hint = rules.notice;
    if (emergency) hint = '对局已暂停';
    else if (moving) hint = '球在滚动…';
    else if (area) hint = hint.startsWith('单击') ? placementHint[area] : `${hint} · ${placementHint[area]}`;
    if ($('shot-hint').textContent !== hint) $('shot-hint').textContent = hint;
    $('player-0').parentElement.dataset.reversed = String(session === 'guest');
    for (let i = 0; i < 2; i++) {
      const player = $(`player-${i}`);
      player.hidden = practice;
      player.classList.toggle('active', !practice && (rules.winner ?? rules.turn) === i);
      $(`player-name-${i}`).textContent = playerLabel(i);
      $(`balls-${i}`).setAttribute('aria-label', `${playerLabel(i)}剩余球`);
      const group = rules.groups[i];
      $(`score-${i}`).textContent = practice ? '–' : mode === 'snooker' ? rules.score[i]
        : group ? `${R.groupNames[group]} ${7 - R.countGroup(balls, group)}/7` : '';
    }
    showBallLists(practice);
    const activeRoom = networkSession();
    $('emergency').hidden = !activeRoom;
    $('shot-clock').hidden = !activeRoom;
    $('clock-label').textContent = emergency ? '已暂停' : moving ? '球在滚动' : '出杆倒计时';
    drawClock(performance.now());
    for (const button of $('choose-table').querySelectorAll('[data-mode]')) button.disabled = networkBusy;
    $('copy-link').hidden = session !== 'host' || !roomAddress;
    $('join').disabled = !native || activeRoom || networkBusy;
    $('address').disabled = !native || activeRoom || networkBusy;
    $('manual-code').disabled = $('address').disabled;
    $('scan-rooms').disabled = !native || networkBusy;
    $('confirm-join').disabled = !native || networkBusy || !foundRooms.some(candidate => candidate.key === selectedRoom && candidate.available);
    renderResult();
  }

  function chip(id) {
    const element = document.createElement('span');
    element.className = 'ball-chip';
    element.dataset.ball = id;
    if (typeof id === 'number') {
      const stripe = id > 8;
      element.classList.toggle('stripe', stripe);
      element.style.setProperty('--ball-color', P.COLORS[stripe ? id - 8 : id]);
      element.setAttribute('aria-label', `${id} 号球`);
      const number = document.createElement('i');
      number.textContent = id;
      element.append(number);
    } else {
      element.style.setProperty('--ball-color', P.COLORS[id]);
      element.setAttribute('aria-label', id === 'red' ? '红球' : `${R.colorNames[id]}球`);
    }
    return element;
  }

  function showBallLists(practice) {
    const onTable = balls.filter(b => !b.sunk && b.id !== 0).map(b => b.id);
    const pool = mode === 'pool';
    if (pool) onTable.sort((a, b) => a - b);
    const shared = !pool || practice || !rules.groups[0];
    const key = JSON.stringify([pool, practice, rules.groups, onTable]);
    if (lastBallList === key) return;
    lastBallList = key;
    const common = $('shared-balls');
    common.replaceChildren();
    common.hidden = !shared;
    for (let i = 0; i < 2; i++) {
      const row = $(`balls-${i}`);
      row.replaceChildren();
      if (shared) continue;
      const remaining = onTable.filter(id => R.group(id) === rules.groups[i]);
      if (!remaining.length && onTable.includes(8)) remaining.push(8);
      row.append(...remaining.map(chip));
    }
    if (!shared) return;
    const caption = document.createElement('span');
    caption.textContent = pool && !practice ? '未分组 · 台面剩球' : '台面剩球';
    common.append(caption);
    if (pool) {
      common.append(...onTable.map(chip));
    } else {
      const reds = onTable.filter(id => id.startsWith('red-')).length;
      if (reds) common.append(chip('red'), `×${reds}`);
      common.append(...R.colorIds.filter(id => onTable.includes(id)).map(chip));
    }
    if (!onTable.length) common.append('已清台');
  }

  function setAngle(angle) {
    localAngle = (angle % fullCircle + fullCircle) % fullCircle;
    const degrees = Math.round(localAngle * 180 / Math.PI * 100) / 100 % 360;
    $('angle').textContent = `${degrees.toFixed(2)}°`;
    wheel.setAttribute('aria-valuenow', degrees);
    wheel.setAttribute('aria-valuetext', `${degrees.toFixed(2)} 度`);
    dirty = true;
  }

  function tune(steps) {
    if (!canAim()) return;
    rimOffset = (rimOffset + steps * 6) % 600;
    wheel.style.setProperty('--wheel-shift', `${rimOffset}px`);
    setAngle(localAngle + steps * increment);
  }

  function setSpin(x, y) {
    const limit = Math.max(1, Math.hypot(x, y) / P.MAX_SPIN);
    side = x / limit;
    top = y / limit;
    spin.style.setProperty('--spin-x', `${50 + side * 50}%`);
    spin.style.setProperty('--spin-y', `${50 - top * 50}%`);
    dirty = true;
  }

  function aimAtStart() {
    const red = balls.find(b => b.id === 'red-14');
    const cue = balls[0];
    setAngle(red ? Math.atan2(red.y - cue.y, red.x - cue.x) : Math.PI);
  }

  function remainingTime(now) {
    return deadline === null ? clockRemaining : P.clamp(deadline - now, 0, shotDuration);
  }

  function drawClock(now) {
    if (!networkSession()) return;
    const seconds = Math.ceil(remainingTime(now) / 1000);
    const shown = rules.winner === null ? String(seconds) : '–';
    if ($('clock-value').textContent !== shown) $('clock-value').textContent = shown;
    const low = String(seconds <= 5 && deadline !== null);
    if ($('shot-clock').dataset.low !== low) $('shot-clock').dataset.low = low;
    const button = $('emergency');
    const cooldown = emergency ? 0 : Math.max(0, Math.ceil((emergencyUntil - now) / 1000));
    const label = emergency ? '老师走了' : cooldown ? `老师来了 ${cooldown}s` : '老师来了';
    const cooling = String(cooldown > 0);
    const disabled = cooldown > 0 || !connected || (session === 'guest' && !remoteReady) || guestRequest || room.open || rules.winner !== null;
    if (button.disabled !== disabled) button.disabled = disabled;
    if (button.textContent !== label) button.textContent = label;
    if (button.dataset.cooling !== cooling) button.dataset.cooling = cooling;
    if (button.getAttribute('aria-pressed') !== String(emergency)) button.setAttribute('aria-pressed', String(emergency));
  }

  function syncClock(now) {
    if (session !== 'host') return false;
    if (!connected || emergency || shot || rules.winner !== null) {
      clockRemaining = remainingTime(now);
      deadline = null;
      return false;
    }
    if (deadline === null) deadline = now + clockRemaining;
    if (deadline > now) return false;
    cancelPull();
    const previous = rules.turn;
    R.timeOut(rules, balls, mode);
    changeTurn(previous);
    clockRemaining = shotDuration;
    deadline = now + shotDuration;
    setSpin(0, 0);
    revision++;
    showStatus();
    publish();
    return true;
  }

  function reset(newMode = mode) {
    cancelPull();
    mode = newMode;
    geometry = P.tableGeometry(mode);
    balls = P.rack(geometry);
    rules = R.newState(mode, session === 'practice');
    placementDrag = null;
    shot = null;
    remoteMoving = false;
    accumulator = 0;
    motionFrames.length = 0;
    remoteAim = null;
    emergency = false;
    rematchInviter = null;
    roomEnding = null;
    events = [];
    round++;
    pauseVersion++;
    clockRemaining = shotDuration;
    deadline = null;
    revision++;
    aimAtStart();
    setSpin(0, 0);
    syncClock(performance.now());
    showStatus();
    publish();
  }

  function roundPosition(value) { return Math.round(value * 100) / 100; }

  function publish() {
    if (session !== 'host' || !native) return;
    if (meter) frames++;
    lastPublication = performance.now();
    publishedAim = currentRoomAim();
    // Keep enough collision history for missed snapshots, not the entire break.
    while (contacts.length && contacts[0][0] < tick - P.HZ / 4) contacts.shift();
    while (events.length && lastPublication - events[0].time > 180) events.shift();
    native.publish(JSON.stringify({v: wireVersion, frame: ++lastFrame, matchId, tick, contacts, time:lastPublication, shooterId, events, revision, round, shotId, rematchInviter, roomEnding, mode, rules, moving: Boolean(shot),
      emergency, pauseVersion, clockRemaining: remainingTime(lastPublication), clockRunning: deadline !== null,
      pauseCooldown: Math.max(0, emergencyUntil - lastPublication),
      aim: publishedAim ? {angle: publishedAim.angle, side: publishedAim.side, top: publishedAim.top ?? 0, power: publishedAim.power} : null,
      balls: balls.map(b => [b.id, shot ? roundPosition(b.x) : b.x, shot ? roundPosition(b.y) : b.y,
        0, b.sunk, shot ? roundPosition(b.z) : b.z, b.pocket,
        b.orientation.map(value => Math.round(value * 10000) / 10000), Math.round(Math.hypot(b.wx, b.wy, b.wz)),
        Math.round(b.vx), Math.round(b.vy), Math.round(b.vz), Math.round(b.wx), Math.round(b.wy), Math.round(b.wz)])}));
  }

  function receiveFrame(frame) {
    if (!frame || frame.v !== wireVersion) {
      showGuestEntry('房间版本不兼容，请重新打开房主提供的链接。');
      return;
    }
    if (frameNumber >= frame.frame || !Array.isArray(frame.balls)) return;
    if (remoteReady && frame.matchId!==matchId) return;
    const oldTurn = rules.turn;
    const updatingMotion = remoteReady && remoteMoving && frame.moving && frame.revision===revision &&
      frame.pauseVersion===pauseVersion && frame.shotId===shotId && frame.round===round;
    const sameTable = frame.mode === mode;
    const nextRound = frame.round ?? 0;
    const sameRound = nextRound === round && matchId===frame.matchId;
    if (meter) frames++;
    acceptEvents(frame,remoteReady && sameRound && !document.hidden && lastArrival>0 && performance.now()-lastArrival < 1200);
    lastArrival=performance.now();
    frameNumber = frame.frame;
    if (frame.roomEnding) {
      const {actor, reason} = frame.roomEnding;
      exitGuest({notice: actor === 0 ? roomEndMessage(reason) : '', acknowledge: nextRound, final: true});
      return;
    }
    const now = performance.now();
    clockRemaining = Number.isFinite(frame.clockRemaining) ? frame.clockRemaining : shotDuration;
    // A delayed aim packet must never restart a second we already counted down.
    const sameClock = remoteReady && sameRound && frame.pauseVersion === pauseVersion;
    const due = now + clockRemaining;
    deadline = frame.clockRunning ?
      (sameClock && frame.revision === revision && deadline !== null ? Math.min(deadline, due) : due) : null;
    const cooldownEnd = now + (frame.pauseCooldown ?? 0);
    emergencyUntil = sameClock ? Math.min(emergencyUntil, cooldownEnd) : cooldownEnd;
    const aim = validAim(frame.aim) ? frame.aim : null;
    if (!sameAim(aim, remoteAim)) dirty = true;
    remoteAim = aim;
    if (sameTable && sameRound && frame.revision === revision && frame.pauseVersion === pauseVersion && remoteReady && !remoteMoving && !frame.moving) return;
    if (!updatingMotion) cancelPull();
    const newShot = shotId !== frame.shotId;
    revision = frame.revision;
    round = nextRound;
    shotId = frame.shotId;
    matchId = frame.matchId;
    rematchInviter = frame.rematchInviter ?? null;
    emergency = Boolean(frame.emergency);
    pauseVersion = frame.pauseVersion;
    mode = frame.mode;
    if (!sameTable) geometry = P.tableGeometry(mode);
    if (!updatingMotion || emergency) motionFrames.length = 0;
    const oldBalls=balls;
    balls = frame.balls.map(([id, x, y, rotation, sunk, z = geometry.r, pocket = -1, orientation, spinSpeed = 0,vx,vy,vz,wx,wy,wz]) => ({vx,vy,vz,wx,wy,wz,id, x, y, z, pocket, sunk,
      orientation: Array.isArray(orientation) && orientation.length === 4 && orientation.every(Number.isFinite)
        ? P.normalizeOrientation(orientation) : [0, 0, Math.sin(rotation / 2 || 0), Math.cos(rotation / 2 || 0)], spinSpeed}));
    rules = frame.rules;
    remoteMoving = frame.moving;
    if (remoteMoving && !emergency) bufferMotion(frame, now);
    remoteReady = true;
    if (screen !== 'game') showScreen('game');
    if (!sameRound) {
      placementDrag = null;
      aimAtStart();
    }
    if (!sameRound || !sameTable || oldTurn !== rules.turn || newShot) setSpin(0, 0);
    dirty = true;
    if (!updatingMotion || balls.some((b,i)=>b.sunk!==oldBalls[i]?.sunk)) showStatus();
  }

  function applyEmergency(action) {
    if (session !== 'host' || !connected || rules.winner !== null || action.pauseVersion !== pauseVersion ||
        typeof action.paused !== 'boolean' || action.paused === emergency) return false;
    const now = performance.now();
    if (action.paused && now < emergencyUntil) return false;
    syncClock(now);
    cancelPull();
    emergency = action.paused;
    if (emergency) events=[];
    if (emergency) emergencyUntil = now + pauseCooldown;
    pauseVersion++;
    syncClock(now);
    dirty = true;
    showStatus();
    publish();
    return true;
  }

  function applyAction(action, actor) {
    const now = performance.now();
    syncClock(now);
    if (action.matchId !== matchId || action.round !== round || action.pauseVersion !== pauseVersion || action.revision !== revision || actor !== rules.turn || emergency || shot || rules.winner !== null) return false;
    if (action.kind === 'shoot' && !balls[0].sunk) {
      const values = [action.angle, action.power, action.side, action.top];
      if (!values.every(Number.isFinite) || Math.abs(action.angle) > fullCircle || action.power < .01 || action.power > 1 ||
          Math.hypot(action.side, action.top) > P.MAX_SPIN + .00001) return false;
      if (action.shotId !== shotId+1 || Math.abs(action.power*100-Math.round(action.power*100))>1e-8) return false;
      shotId++;
      shooterId = actor;
      events = [];
      contacts=[];
      shot = R.begin(rules, balls, mode);
      if (session==='host') shot.observe=e=>{
        if (e.type==='out' || e.type==='drop') return;
        contacts.push([tick,e.id,roundPosition(e.x),roundPosition(e.y),roundPosition(e.z)]);
        if (e.other!==undefined) {
          const b=balls.find(b=>b.id===e.other);
          if (b) contacts.push([tick,b.id,roundPosition(b.x),roundPosition(b.y),roundPosition(b.z)]);
        }
        if (contacts.length>40) contacts.splice(0,contacts.length-40);
      };
      rules.inHand = false;
      accumulator = 0;
      P.strike(geometry, balls[0], action.angle, action.power, action.side, action.top, rules.opening);
      signal('strike',action.power);
      syncClock(now);
    } else if (action.kind === 'place' && rules.inHand) {
      if (![action.x, action.y].every(Number.isFinite) || !P.canPlaceCue(geometry, balls, action.x, action.y, placementArea())) return false;
      Object.assign(balls[0], P.ball(geometry, 0, action.x, action.y));
    } else {
      return false;
    }
    revision++;
    dirty = true;
    showStatus();
    publish();
    return true;
  }

  async function dispatch(action) {
    const urgent = action.kind === 'emergency';
    const rematch = action.kind === 'rematch';
    if (rematch) {
      if (!connected || guestRequest || rules.winner === null || roomEnding) return;
      action.round = round;
    } else if (urgent) {
      if ($('emergency').disabled || !networkSession()) return;
    } else {
      if (!controlsAllowed()) return;
      Object.assign(action,{matchId,revision,pauseVersion,round,shotId:shotId+1});
    }
    if (session !== 'guest') {
      if (rematch) applyRematch(action, 0);
      else if (urgent) applyEmergency(action);
      else applyAction(action, rules.turn);
      return;
    }
    guestRequest = true;
    showStatus();
    try {
      const answer = await request('/room/action', 'POST', JSON.stringify(action));
      if (answer.ok) {
        await readFrame();
        // HTTP acknowledges receipt before the host WebView may process it.
        for (let i=0; action.kind==='shoot' && connected && action.revision===revision && i<12; i++) {
          await new Promise(resolve=>setTimeout(resolve,40));
          if (!streamActive() && connected) await readFrame();
        }
      }
      else throw Error('房间连接已失效');
    } catch (error) {
      rules.notice = error.message;
      showStatus();
    } finally {
      guestRequest = false;
      showStatus();
    }
  }

  async function sendGuestAim(now) {
    if (sendingAim || now - lastAimRequest < aimInterval || !canAim()) return;
    const aim = {kind: 'aim', round, revision, pauseVersion, ...localAim()};
    if (lastGuestAim?.revision === revision && lastGuestAim.pauseVersion === pauseVersion && sameAim(aim, lastGuestAim)) return;
    sendingAim = true;
    lastAimRequest = now;
    try {
      if (streamActive()) {
        if (liveSocket.bufferedAmount >= 1024) return;
        liveSocket.send(JSON.stringify(aim));
        lastGuestAim=aim;
        return;
      }
      const response = await request('/room/action', 'POST', JSON.stringify(aim));
      if (response.ok) lastGuestAim = aim;
    } catch (_) { /* A missed preview will be retried without locking the shot controls. */ }
    finally { sendingAim = false; }
  }

  function receiveGuestAim(action) {
    if (action.round !== round || rules.turn !== 1 || !roomCanShowAim() || action.revision !== revision || action.pauseVersion !== pauseVersion || !validAim(action)) return;
    remoteAim = action;
    dirty = true;
  }

  // Carry short foreground stalls across frames without simulating background time.
  document.addEventListener('visibilitychange', () => { previousTime = performance.now(); });
  const previewEnabled = meter && new URLSearchParams(location.search).get('preview')==='1';
  let prediction, predictionKey, previewTimer;
  function predict(aim) {
    if (!previewEnabled) return;
    const key = session==='practice' && canAim() && aim && power ?
      [round,revision,localAngle,side,top,power].join('/') : '';
    if (predictionKey===key) return;
    predictionKey=key;
    prediction=null;
    clearTimeout(previewTimer);
    if (!key) return;
    const g=geometry, copy=balls.map(b=>({...b,orientation:b.orientation.slice()}));
    const state={first:null,potted:[],offTable:[]};
    const paths=copy.map(b=>[[b.x,b.y]]);
    P.strike(g,copy[0],aim.angle,aim.power,aim.side,aim.top,rules.opening);
    let count=0;
    function batch() {
      if (predictionKey!==key || document.hidden || session!=='practice') return;
      const end=performance.now()+2;
      do {
        const moving=P.step(g,copy,state);
        count++;
        if (!moving || count%15===0) copy.forEach((b,i)=>{
          const last=paths[i].at(-1);
          if (b.x!==last[0] || b.y!==last[1]) paths[i].push([b.x,b.y]);
        });
        if (!moving || count>=P.HZ*30) {
          prediction=paths.map((path,i)=>({path,sunk:state.potted.includes(copy[i].id)}));
          dirty=true;
          return;
        }
      } while(performance.now()<end);
      previewTimer=setTimeout(batch,0);
    }
    previewTimer=setTimeout(batch,55);
  }

  // Use the host simulation clock for spacing. Arrivals may be batched by a hotspot.
  function bufferMotion(frame, now) {
    const last = motionFrames.at(-1);
    if (!last || now - last.arrival > 350 || frame.tick < last.tick) {
      motionFrames.length = 0;
      playTick = frame.tick;
      playbackTime = now + bufferMs;
    } else {
      if (frame.tick === last.tick) return;
      const interval = (frame.tick - last.tick) * 1000 / P.HZ;
      const error = Math.abs(now - last.arrival - interval);
      jitter = .85 * jitter + .15 * Math.min(error, 120);
      frameInterval = .8 * frameInterval + .2 * P.clamp(interval, 16, 80);
      bufferMs = P.clamp(frameInterval * 1.6 + jitter * 1.8, 45, 145);
    }
    const collisions = frame.contacts.filter(c => last && c[0] > last.tick);
    motionFrames.push({tick:frame.tick, arrival:now, balls, collisions});
    if (motionFrames.length > 12) motionFrames.shift();
  }

  function sampleMotion(now) {
    if (!motionFrames.length) return balls;
    const newest = motionFrames.at(-1);
    if (now > playbackTime) {
      const ahead = (newest.tick - playTick) * 1000 / P.HZ;
      const rate = P.clamp(1 + (ahead - bufferMs) / 350, .85, 1.15);
      playTick = Math.min(newest.tick, playTick + (now - playbackTime) * P.HZ / 1000 * rate);
      playbackTime = now;
    }
    playTick = Math.max(playTick, motionFrames[0].tick, newest.tick - .22 * P.HZ);
    while (motionFrames.length > 1 && motionFrames[1].tick <= playTick) motionFrames.shift();
    const [left, right] = motionFrames;
    if (!right || playTick === left.tick) return left.balls;
    const span = right.tick - left.tick;
    const u = (playTick - left.tick) / span;
    return right.balls.map((b,i) => interpolateBall(b,left.balls[i],u,span,right));
  }

  function interpolateBall(b,prev,u,span,frame) {
    if (prev.sunk || b.id!==prev.id || span<=0) return b;
    if (b.sunk) return prev;
    let from=0,to=1,left=prev,right=b;
    for (const [t,id,x,y,z] of frame.collisions) {
      if (id!==b.id) continue;
      const f=(t-frame.tick+span)/span;
      if (f<=u) {from=f;left={x,y,z};}
      else {to=f;right={x,y,z};break;}
    }
    const v=to>from?(u-from)/(to-from):1;
    const result={...b};
    for(const axis of ['x','y','z']) {
      const delta=right[axis]-left[axis];
      let value=left[axis]+v*delta;
      if (left===prev && right===b && span<100 && b.pocket===prev.pocket) {
        const dv=span/P.HZ, velocity='v'+axis;
        const correction=v*(1-v)*((1-v)*(prev[velocity]*dv-delta)-v*(b[velocity]*dv-delta));
        value+=P.clamp(correction,-Math.abs(delta)*.25,Math.abs(delta)*.25);
      }
      result[axis]=value;
    }
    result.orientation=P.blendOrientation(prev.orientation,b.orientation,u);
    result.spinSpeed=prev.spinSpeed+(b.spinSpeed-prev.spinSpeed)*u;
    return result;
  }

  function chartFrame(now) {
    animateStroke(now);
    if (meter && now>previousTime && !document.hidden) intervals.push(now-previousTime);
    const elapsed = Math.max(0, (now - previousTime) / 1000);
    previousTime = now;
    syncClock(now);
    drawClock(performance.now());
    const frozen = emergency || (room.open && !networkSession());
    if (shot && !frozen) {
      const started = meter && performance.now();
      const removed = shot.potted.length + shot.offTable.length;
      // Accumulate fractional ticks, independent of display cadence.
      accumulator = Math.min(P.HZ / 4, accumulator + elapsed * P.HZ);
      let budget = P.HZ / 20;
      // rAF timestamps contain fractional milliseconds. Tolerate rounding at a tick boundary.
      while (accumulator >= 1 - 1e-8 && shot && budget-- > 0) {
        accumulator -= 1;
        tick++;
        const priorDegenerate=shot.degenerate || 0;
        if (meter) stepCount++;
        const moving = P.step(geometry, balls, shot);
        degeneracies+=(shot.degenerate || 0)-priorDegenerate;
        if (!shot.touched && shot.first !== null) {
          shot.touched = true;
          if (shot.firstImpulse > 260) signal('contact',Math.min(.55,shot.firstImpulse/6000));
        }
        if (!shot.potSent && shot.potted.some(id => id !== 0)) {
          shot.potSent = true;
          signal('pot',.18);
        }
        if (!moving) {
          const oldTurn = rules.turn;
          R.finish(geometry, rules, balls, shot, session === 'practice');
          if (rules.inHand && rules.winner === null && balls[0].sunk) P.restoreCue(geometry, balls, placementArea());
          shot = null;
          clockRemaining = shotDuration;
          deadline = null;
          syncClock(now);
          changeTurn(oldTurn);
          setSpin(0, 0);
          revision++;
          showStatus();
          publish();
        }
      }
      if (shot && shot.potted.length + shot.offTable.length !== removed) showStatus();
      dirty = true;
      if (meter) cpu += performance.now() - started;
      if (shot && now - lastPublication >= 24) publish();
    }
    if (session === 'host' && ((now - lastPublication >= aimInterval && !sameAim(currentRoomAim(), publishedAim))
        || (deadline !== null && now - lastPublication >= 240))) publish();
    if (session === 'guest') sendGuestAim(now);
    if (screen === 'game' && (dirty || remoteMoving || follow)) {
      const aim = follow ? {...follow,fade:(now-follow.start)/65} : stroke || displayedAim();
      const guide = aim ? {...aim, isLegal: id => session === 'practice' || R.firstBallLegal(rules, balls, mode, id)} : null;
      const area = controlsAllowed() ? placementArea() : null;
      const shownBalls = placementDrag?.revision === revision && area ? [placementDrag.cue, ...balls.slice(1)]
        : remoteMoving ? sampleMotion(now) : balls;
      predict(aim);
      const submitted=meter && performance.now();
      view.draw(geometry, shownBalls, guide, area, prediction);
      if (meter) { renders++; renderMs+=performance.now()-submitted; }
      dirty = false;
    }
    if (meter && now-meterTime>=1000) {
      const dt = (now-meterTime)/1000;
      intervals.sort((a,b)=>a-b);
      const fmt=n=>n.toFixed(2), mean=n=>fmt(n/Math.max(1,renders));
      const pct=p=>fmt(intervals[Math.floor(intervals.length*p)]||0);
      meter.style.maxWidth='85vw';
      meter.style.fontSize='11px';
      meter.textContent = [table.dataset.renderer,Math.round(renders/dt)+' FPS',
        '间隔均值/P95/P99 '+fmt(intervals.reduce((s,x)=>s+x,0)/Math.max(1,intervals.length))+'/'+pct(.95)+'/'+pct(.99)+' ms',
        '物理/提交/GPU '+mean(cpu)+'/'+mean(renderMs)+'/'+(view.gpuMs?.toFixed(2)??'—')+' ms',
        mean(stepCount)+' 步/帧 积压 '+fmt(Math.max(0,accumulator)*1000/P.HZ)+' ms 退化 '+degeneracies,
        (frames/dt).toFixed(1)+' Hz LAN RTT '+fmt(rtt)+' ms 缓冲 '+fmt(bufferMs)+' ms',
        '屏幕 '+(window.CueTouch?.refreshRate?.()||'—')+' Hz'].join(' · ');
      intervals.length=0;
      renderMs=stepCount=0;
      renders = frames = cpu = 0;
      meterTime = now;
    }
    requestAnimationFrame(chartFrame);
  }

  function bindDrag(element, start, move, end) {
    let active = null;
    element.addEventListener('pointerdown', event => {
      if (active !== null || event.button !== 0 || !start(event)) return;
      active = event.pointerId;
      element.setPointerCapture(active);
      event.preventDefault();
    });
    element.addEventListener('pointermove', event => {
      if (event.pointerId === active) move(event);
    });
    function release(event) {
      if (event.pointerId !== active) return;
      active = null;
      end?.(event, event.type === 'pointerup');
    }
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) element.addEventListener(type, release);
  }

  function onEmptyCloth(point) {
    return P.isCloth(geometry, point.x, point.y)
      && !balls.some(b => !b.sunk && Math.hypot(b.x - point.x, b.y - point.y) <= geometry.r);
  }

  function moveCue(event) {
    if (!controlsAllowed() || !placementDrag || placementDrag.revision !== revision || !placementArea()) return;
    const point = view.point(event, geometry);
    const x = point.x + placementDrag.offsetX;
    const y = point.y + placementDrag.offsetY;
    if (!P.canPlaceCue(geometry, balls, x, y, placementArea())) return;
    placementDrag.cue = P.ball(geometry, 0, x, y);
    dirty = true;
  }

  let aimGesture;
  function moveAim(event) {
    if (!canAim() || aimGesture.revision !== revision) return;
    const x = event.clientX - aimGesture.x;
    const y = event.clientY - aimGesture.y;
    if (!aimGesture.dragged && Math.hypot(x, y) < dragThreshold) return;
    aimGesture.dragged = true;
    const distance = x * aimGesture.tangentX + y * aimGesture.tangentY;
    setAngle(aimGesture.angle + distance * dragSensitivity);
  }

  bindDrag(table, event => {
    if (!controlsAllowed()) return false;
    const point = view.point(event, geometry);
    const cue = balls[0];
    const area = placementArea();
    const grabRadius = area === 'd' ? Math.max(geometry.r * 1.4, view.touchRadius()) : geometry.r * 1.4;
    if (area && !cue.sunk && Math.hypot(cue.x - point.x, cue.y - point.y) <= grabRadius) {
      placementDrag = {cue, revision, offsetX: cue.x - point.x, offsetY: cue.y - point.y};
      dirty = true;
      showStatus();
      return true;
    }
    if (!canAim() || !onEmptyCloth(point)) return false;
    // Keep the tangent from the initial touch so a drag can cross the cue ball without reversing.
    const rx = point.x - cue.x;
    const ry = point.y - cue.y;
    const radius = Math.hypot(rx, ry);
    aimGesture = {x: event.clientX, y: event.clientY, angle: localAngle, revision, dragged: false,
      tangentX: -ry / radius, tangentY: rx / radius};
    return true;
  }, event => {
    if (placementDrag) moveCue(event);
    else if (aimGesture) moveAim(event);
  }, (event, released) => {
    if (placementDrag) {
      if (released) moveCue(event);
      const {cue, revision: started} = placementDrag;
      placementDrag = null;
      dirty = true;
      if (released && started === revision && (cue.x !== balls[0].x || cue.y !== balls[0].y)) {
        dispatch({kind: 'place', x: cue.x, y: cue.y});
      }
      showStatus();
    } else if (aimGesture) {
      if (released && canAim() && aimGesture.revision === revision) {
        moveAim(event);
        const point = view.point(event, geometry);
        if (!aimGesture.dragged && onEmptyCloth(point)) setAngle(Math.atan2(point.y - balls[0].y, point.x - balls[0].x));
      }
      aimGesture = null;
    }
  });

  let wheelX = 0;
  let remainder = 0;
  bindDrag(wheel, event => {
    if (!canAim()) return false;
    wheelX = event.clientX;
    remainder = 0;
    return true;
  }, event => {
    remainder += event.clientX - wheelX;
    wheelX = event.clientX;
    const steps = Math.trunc(remainder / 4);
    if (steps) {
      remainder -= steps * 4;
      tune(steps);
    }
  });
  wheel.addEventListener('wheel', event => {
    if (!canAim()) return;
    event.preventDefault();
    tune(Math.sign(event.deltaX || event.deltaY));
  }, {passive: false});
  wheel.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      tune(event.key === 'ArrowLeft' ? -1 : 1);
    }
  });
  $('aim-left').onclick = () => tune(-1);
  $('aim-right').onclick = () => tune(1);

  function spinAt(event) {
    const rect = spin.getBoundingClientRect();
    setSpin((event.clientX - rect.left) / (rect.width / 2) - 1, 1 - (event.clientY - rect.top) / (rect.height / 2));
  }
  bindDrag(spin, event => {
    if (!canAim()) return false;
    spinAt(event);
    return true;
  }, event => { if (canAim()) spinAt(event); });
  spin.addEventListener('keydown', event => {
    const delta = {ArrowLeft: [-.06, 0], ArrowRight: [.06, 0], ArrowDown: [0, -.06], ArrowUp: [0, .06]}[event.key];
    if (!delta || !canAim()) return;
    event.preventDefault();
    setSpin(side + delta[0], top + delta[1]);
  });
  $('center-hit').onclick = () => setSpin(0, 0);
  const handle = $('power');
  function movePull(e) {
    if (!pull || pull.id !== e.pointerId || !canAim()) return;
    const dy = e.clientY - pull.y;
    if (!pull.moved && Math.abs(dy) < (pull.initial ? .7 : Math.min(1.5,pull.range*.015))) return;
    pull.moved = true;
    const n = percent(P.clamp(pull.initial + dy/(dy<0 ? pull.reverse : pull.range), 0, 1));
    power = n/100;
    paintPower(n,'DRAGGING');
    if (n === 100 && !pull.full) { pull.full = true; onFull(); }
  }
  const touch = {enabled:true, full:1, pot:2, contact:3, strike:4, turn:5, cooldown:145};
  let lastTouch = -Infinity, lastRank = 0, tick = 0, eventId = 0, seenEvent = 0;
  let matchId = Date.now().toString(36), events = [], shooterId = null;
  function vibrate(type, intensity, owner) {
    const rank = touch[type], now = performance.now();
    if (!touch.enabled || !rank || document.hidden || emergency || screen !== 'game' ||
        (networkSession() && (!connected || (type !== 'turn' && owner !== localPlayer()))) ||
        (rank <= lastRank && now-lastTouch < touch.cooldown)) return;
    lastTouch = now;
    lastRank = rank;
    try { (window.CueTouch || native)?.haptic?.(type,intensity); } catch (_) { /* optional */ }
  }
  function onFull() { vibrate('full',.12,rules.turn); }
  function signal(type,intensity) {
    if (session === 'host' && connected) {
      events.push({matchId,round,shotId,shooterId,eventId:++eventId,type,tick,intensity,time:performance.now()});
      if (events.length > 4) events.shift();
    }
    vibrate(type,intensity,shooterId);
  }
  function changeTurn(previous) {
    if (previous !== rules.turn && rules.winner === null && session !== 'practice') signal('turn',.9);
  }
  function acceptEvents(frame,live) {
    for (const e of frame.events || []) {
      if (e.eventId <= seenEvent) continue;
      seenEvent = e.eventId;
      if (!live || frame.matchId !== e.matchId || e.round !== frame.round || e.shotId !== frame.shotId ||
          e.tick > frame.tick || frame.tick-e.tick > 216 || frame.time-e.time > 180 ||
          frame.emergency || frame.rules.winner !== null || e.shooterId !== frame.shooterId) continue;
      vibrate(e.type,e.intensity,e.shooterId);
    }
  }
  handle.onpointerdown = e => {
    if (e.button || !e.isPrimary || pull || !canAim()) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const initial = travel(Math.round(power*100));
    const range = Math.max(12,Math.min(handle.clientHeight, (innerHeight-e.clientY-5)/(1-initial)));
    pull = {id:e.pointerId,y:e.clientY,initial,range,reverse:initial ? Math.min(range,(e.clientY-5)/initial) : range};
    paintPower(Math.round(power*100),'DRAGGING');
  };
  handle.onpointermove = movePull;
  handle.onpointerup = e => {
    if (!pull || pull.id !== e.pointerId) return;
    movePull(e);
    pull = null;
    if (!canAim() || !power) cancelPull();
    else if (power <= .2) paintPower(Math.round(power*100),'LOCKED');
    else startStroke();
  };
  handle.onlostpointercapture = handle.onpointercancel = e => {
    if (pull?.id === e.pointerId) cancelPull();
  };
  function interrupt() {
    cancelPull();
    showStatus();
  }
  window.addEventListener('pointerdown', e => { if (pull && pull.id !== e.pointerId) interrupt(); },true);
  for (const type of ['blur','pagehide','orientationchange','resize']) window.addEventListener(type,interrupt);
  document.addEventListener('visibilitychange',()=>{
    lastArrival=0;
    motionFrames.length=0;
    previewKeyReset();
    interrupt();
  });
  function previewKeyReset() {
    predictionKey=null;
    clearTimeout(previewTimer);
  }
  $('shoot').onclick = () => { if (handle.dataset.state === 'LOCKED') startStroke(); };
  $('emergency').onclick = () => dispatch({kind: 'emergency', paused: !emergency, pauseVersion});

  function selectLocal(nextSession, nextScreen) {
    if (session === 'host') native.stopRoom();
    clearTimeout(roomCloseTimer);
    emergencyUntil = 0;
    connected = false;
    networkBusy = false;
    session = nextSession;
    roomAddress = '';
    roomCode = '';
    roomDetails = '';
    if (room.open) room.close();
    showScreen(nextScreen);
    reset(selectedMode);
  }

  function chooseTable() {
    const hosting = choice === 'host';
    $('table-title').textContent = hosting ? '创建房间 · 选择球种' : '选择台球种类';
    $('table-back').dataset.back = hosting ? 'lan-choice' : 'home';
    $('table-back').textContent = hosting ? '‹ 返回局域网联机' : '‹ 返回玩法';
    $('host-status').textContent = '';
    showScreen('choose-table');
  }

  for (const button of document.querySelectorAll('[data-session]')) button.onclick = () => {
    choice = button.dataset.session;
    if (choice === 'host') showScreen('lan-choice');
    else chooseTable();
  };
  $('create-room').onclick = () => { choice = 'host'; chooseTable(); };
  $('find-room').onclick = () => showScreen('lan-join');
  window.cueOpenLanJoin = () => { choice = 'host'; showScreen('lan-join'); };
  for (const button of document.querySelectorAll('[data-mode]')) button.onclick = () => {
    selectedMode = button.dataset.mode;
    if (choice === 'host') {
      if (!native) {
        $('host-status').textContent = '请在青台 APK 内创建房间。';
        return;
      }
      networkBusy = true;
      showStatus();
      $('host-status').textContent = '正在创建房间…';
      native.startRoom(selectedMode);
    } else selectLocal(choice, 'game');
  };
  for (const button of document.querySelectorAll('[data-back]')) button.onclick = () => {
    if (!networkBusy) showScreen(button.dataset.back);
  };

  function showRoomDetails() {
    const info = $('room-info');
    $('room-invite').hidden = !networkSession() || !roomCode;
    $('room-code').textContent = roomCode;
    info.hidden = !networkSession();
    info.textContent = [roomDetails, '联机时用「老师来了」暂停双方倒计时。'].filter(Boolean).join('\n');
  }

  function openMenu() {
    if (room.open || resultDialog.open || endedDialog.open) return;
    showRoomDetails();
    cancelPull();
    room.showModal();
    dirty = true;
    showStatus();
  }

  function renderResult() {
    if (screen !== 'game' || rules.winner === null || (roomEnding && roomEnding.actor !== localPlayer())) {
      if (resultDialog.open) resultDialog.close();
      return;
    }
    const primary = $('result-primary');
    const decline = $('result-decline');
    const exit = $('result-exit');
    const waiting = rematchInviter === localPlayer();
    const invited = rematchInviter !== null && !waiting;
    $('result-title').textContent = `${playerLabel(rules.winner)}获得胜利`;
    const message = roomEnding ? '正在退出房间…' : waiting ? '等待对方接受邀请…'
      : invited ? '对方邀请再来一局，是否接受？' : '';
    const status = $('result-message');
    if (status.textContent !== message) status.textContent = message;
    status.hidden = !message;
    primary.hidden = waiting || Boolean(roomEnding);
    primary.textContent = invited ? '接受' : networkSession() ? '邀请再来一局' : '再来一局';
    decline.hidden = !invited || Boolean(roomEnding);
    for (const button of [primary, decline, exit]) button.disabled = guestRequest || Boolean(roomEnding);
    if (!resultDialog.open) {
      if (room.open) room.close();
      resultDialog.showModal();
    }
  }

  function roomEndMessage(reason) {
    return reason === 'declined' ? '对方拒绝再来一局' : '对方已退出房间';
  }

  function notifyRoomEnded(text, afterClose = null) {
    if (resultDialog.open) resultDialog.close();
    $('room-ended-title').textContent = text;
    afterEnded = afterClose;
    endedDialog.showModal();
    endedTimer = setTimeout(() => endedDialog.close(), 2000);
  }

  function closeHostedMatch() {
    selectLocal('practice', 'home');
  }

  function applyRematch(action, actor) {
    if (action.round !== round || rules.winner === null) return;
    if (action.decision === 'seen') {
      if (actor === 1 && roomEnding) closeHostedMatch();
      return;
    }
    if (!connected || roomEnding) return;
    const invited = rematchInviter !== null && rematchInviter !== actor;
    if (action.decision === 'invite' && rematchInviter === null) {
      rematchInviter = actor;
    } else if (action.decision === 'accept' && invited) {
      reset();
      return;
    } else if (action.decision === 'exit' || (action.decision === 'decline' && invited)) {
      roomEnding = {actor, reason: action.decision === 'decline' ? 'declined' : 'exit'};
      if (actor === 1) notifyRoomEnded(roomEndMessage(roomEnding.reason));
      // Let an active guest receive the final snapshot before stopping the room server.
      roomCloseTimer = setTimeout(closeHostedMatch, 6500);
    } else {
      return;
    }
    revision++;
    showStatus();
    publish();
  }

  $('result-primary').onclick = () => {
    if (session === 'local') reset();
    else dispatch({kind: 'rematch', decision: rematchInviter === null ? 'invite' : 'accept'});
  };
  $('result-decline').onclick = () => dispatch({kind: 'rematch', decision: 'decline'});
  $('result-exit').onclick = () => {
    if (session === 'local') selectLocal('practice', 'home');
    else dispatch({kind: 'rematch', decision: 'exit'});
  };
  resultDialog.addEventListener('cancel', event => event.preventDefault());
  $('room-ended-close').onclick = () => endedDialog.close();
  endedDialog.addEventListener('close', () => {
    clearTimeout(endedTimer);
    const callback = afterEnded;
    afterEnded = null;
    callback?.();
  });

  function lockHome(locked) {
    $('entry').inert = locked;
    $('entry').style.pointerEvents = locked ? 'none' : '';
  }

  function renderUpdates() {
    const settings = updateMode === 'settings';
    const hot = updateMode === 'hot';
    const notes = hot ? hotNotice.notes : updateInfo.available ? updateInfo.apkNotes : updateInfo.gameNotes;
    $('updates-title').textContent = hot ? '游戏已更新' : settings ? '软件更新' : `发现新版 v${updateInfo.available}`;
    $('updates-version').textContent = hot ? `游戏 v${hotNotice.version}` : updateInfo.game === updateInfo.apk
      ? `当前版本 v${updateInfo.game}` : `游戏 v${updateInfo.game} · APK v${updateInfo.apk}`;
    $('updates-status').hidden = hot || !updateInfo.status;
    $('updates-status').textContent = hot ? '' : updateInfo.status;
    $('updates-log').hidden = !notes;
    $('updates-log-title').textContent = settings && updateInfo.available ? `v${updateInfo.available} 更新日志` : '更新日志';
    $('updates-notes').textContent = notes;
    $('updates-settings').hidden = !settings;
    $('updates-auto').checked = updateInfo.auto;
    $('updates-check').hidden = !settings;
    $('updates-check').disabled = updateInfo.busy;
    $('updates-install').hidden = hot || !updateInfo.available;
    $('updates-install').disabled = updateInfo.busy;
    $('updates-install').textContent = updateInfo.ready ? '安装更新' : settings ? '下载并安装' : '更新';
    $('updates-close').textContent = updateMode === 'apk' ? '稍后' : '关闭';
    $('updates-close').classList.toggle('primary', hot);
  }

  function showUpdates(mode) {
    if (screen !== 'home' || room.open || endedDialog.open || updateDialog.open || $('entry').inert || !native?.updateWindow) return false;
    updateMode = mode;
    renderUpdates();
    updateDialog.showModal();
    $('updates-scroll').scrollTop = 0;
    native.updateWindow(true, '');
    return true;
  }

  function closeUpdates(explicit = false) {
    if (updateMode === 'hot') {
      if (!explicit) return;
      readHotVersion = hotNotice.version;
    }
    updateDialog.close();
  }

  $('room-open').onclick = openMenu;
  $('update-open').onclick = () => showUpdates('settings');
  $('updates-close').onclick = () => closeUpdates(true);
  $('updates-check').onclick = () => native.updateCommand('check');
  $('updates-install').onclick = () => native.updateCommand('install');
  $('updates-auto').onchange = event => native.updateCommand(event.target.checked ? 'auto-on' : 'auto-off');
  $('updates-gitee').onclick = () => native.updateCommand('gitee');
  $('updates-github').onclick = () => native.updateCommand('github');
  updateDialog.addEventListener('cancel', event => { if (updateMode === 'hot') event.preventDefault(); });
  updateDialog.addEventListener('close', () => {
    updateMode = '';
    hotNotice = null;
    const acknowledged = readHotVersion;
    readHotVersion = '';
    native?.updateWindow?.(false, acknowledged);
  });
  window.cueReportUpdateHome = () => native?.setUpdateHome?.(screen === 'home');
  window.cueLockHomeForUpdate = () => {
    if (screen !== 'home' || room.open || endedDialog.open || updateDialog.open) return false;
    lockHome(true);
    return true;
  };
  window.cueUnlockHomeForUpdate = () => lockHome(false);
  window.cueUpdateState = state => {
    updateInfo = state;
    const button = $('update-open');
    button.hidden = typeof native?.updateWindow !== 'function';
    button.textContent = state.available ? `${state.ready ? '安装' : '更新'} v${state.available}` : `软件更新 · v${state.game}`;
    button.classList.toggle('available', Boolean(state.available));
    if (updateDialog.open && updateMode !== 'hot') renderUpdates();
  };
  window.cueShowApkUpdate = version => updateInfo.available === version && showUpdates('apk');
  window.cueShowHotUpdate = (version, notes) => {
    if (updateDialog.open) return false;
    hotNotice = {version, notes};
    if (showUpdates('hot')) return true;
    hotNotice = null;
    return false;
  };
  $('continue').onclick = () => room.close();
  room.addEventListener('close', () => {
    dirty = true;
    showStatus();
  });

  window.cueBack = () => {
    if (updateDialog.open) closeUpdates();
    else if (endedDialog.open) endedDialog.close();
    else if (resultDialog.open) return true;
    else if (room.open) room.close();
    else if (screen === 'game') openMenu();
    else if (screen === 'choose-table') { if (!networkBusy) showScreen($('table-back').dataset.back); }
    else if (screen === 'lan-choice') showScreen('home');
    else if (screen === 'lan-join') { if (!networkBusy) showScreen('lan-choice'); }
    else return false;
    return true;
  };

  function scanRooms(manual) {
    if (!native?.scanRooms) {
      $('scan-status').textContent = '请使用青台 APK 搜索，或在浏览器打开房主分享的地址。';
      return;
    }
    if (networkBusy) return;
    const next = scanRequest + 1;
    if (native.scanRooms(next)) {
      scanRequest = next;
      if (manual) $('scan-status').textContent = '正在搜索同一局域网的房间…';
    }
  }

  function renderRooms() {
    if (!foundRooms.some(candidate => candidate.key === selectedRoom && candidate.available)) selectedRoom = '';
    const list = $('room-results');
    const listKey = JSON.stringify(foundRooms);
    if (roomListKey !== listKey) {
      roomListKey = listKey;
      list.replaceChildren(...foundRooms.map(candidate => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.key = candidate.key;
        button.disabled = !candidate.available;
        const code = document.createElement('strong');
        code.textContent = candidate.code;
        const details = document.createElement('span');
        details.textContent = `${modeNames[candidate.mode]} · ${candidate.available ? '等待加入' : '已满'}`;
        button.append(code, details);
        button.onclick = () => { selectedRoom = candidate.key; renderRooms(); };
        item.append(button);
        return item;
      }));
    }
    for (const button of list.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.key === selectedRoom));
    }
    showStatus();
  }

  function joinRoom(address, code) {
    if (!native || networkBusy) return;
    if (!native.joinRoom(address, code)) {
      $('net-status').textContent = '请输入房主显示的局域网 IPv4 地址和 6 位房间号。';
      return;
    }
    $('net-status').textContent = `正在加入房间 ${code}…`;
    networkBusy = true;
    showStatus();
  }

  $('scan-rooms').onclick = () => scanRooms(true);
  $('confirm-join').onclick = () => {
    const candidate = foundRooms.find(item => item.key === selectedRoom && item.available);
    if (candidate) joinRoom(candidate.address, candidate.code);
  };
  $('manual-join').onsubmit = event => {
    event.preventDefault();
    joinRoom($('address').value.trim(), $('manual-code').value.trim());
  };
  $('copy-link').onclick = () => {
    native.copyRoomLink(roomAddress);
    $('room-info').textContent = `已复制浏览器加入地址\n${roomAddress}`;
  };

  function showGuestEntry(message, enterCode = false) {
    closeStream();
    if (room.open) room.close();
    connected = false;
    networkBusy = false;
    remoteReady = false;
    remoteMoving = false;
    deadline = null;
    showScreen('guest-entry');
    $('guest-status').textContent = message;
    $('guest-rejoin').hidden = enterCode;
    $('guest-code-form').hidden = !enterCode;
    $('guest-back').hidden = !apkGuest;
    showStatus();
  }

  function exitGuest({notice = '', acknowledge = null, final = false} = {}) {
    const leaving = acknowledge === null ? request('/room/leave', 'POST')
      : request('/room/action', 'POST', JSON.stringify({kind: 'rematch', decision: 'seen', round: acknowledge}));
    const done = leaving.catch(() => {});
    guestToken = '';
    try { sessionStorage.removeItem(`cue-room:${roomCodeFromLink}`); } catch (_) { /* Storage is optional. */ }
    showGuestEntry('已退出房间。');
    if (final) $('guest-rejoin').hidden = true;
    const returnHome = apkGuest ? () => { location.href = 'qingtai://home'; } : null;
    if (notice) notifyRoomEnded(notice, returnHome);
    else if (returnHome) done.then(returnHome);
  }

  $('guest-rejoin').onclick = () => location.reload();
  $('guest-back').onclick = () => { location.href = 'qingtai://home'; };
  $('guest-code-form').onsubmit = event => {
    event.preventDefault();
    const url = new URL(location.href);
    url.searchParams.set('room', $('guest-code').value);
    location.replace(url.href);
  };
  $('disconnect').onclick = () => {
    if (networkSession() && rules.winner !== null) dispatch({kind: 'rematch', decision: 'exit'});
    else if (browserGuest) exitGuest();
    else selectLocal('practice', 'home');
  };

  window.cueNativeEvent = (type, value) => {
    if (type === 'hosting') {
      const [code, addresses, discoverable] = value;
      matchId=Date.now().toString(36);
      session = 'host';
      networkBusy = false;
      connected = false;
      emergencyUntil = 0;
      roomCode = code;
      roomAddress = addresses[0] ? `http://${addresses[0]}:8765/play?room=${code}` : '';
      roomDetails = addresses.length ? `${discoverable ? '同一局域网内可按房间号搜索。' : '自动搜索不可用，请分享浏览器地址或手动填写 IP 和房间号。'}\n房主 IP：${addresses.join(' 或 ')}\n浏览器加入：${roomAddress}`
        : '房间已启动。请连接 Wi‑Fi 或开启热点，再查看手机的局域网 IPv4 地址。';
      showScreen('game');
      reset(selectedMode);
      openMenu();
    } else if (type === 'room-list' && screen === 'lan-join' && !networkBusy && value[0] === scanRequest) {
      const [, results, completed] = value;
      foundRooms = results.map(([code, address, mode, available]) => ({key: `${code}/${address}`, code, address, mode, available}))
        .sort((a, b) => Number(b.available) - Number(a.available) || a.key.localeCompare(b.key));
      $('scan-status').textContent = foundRooms.length ? '选择房主显示的房间号，再确认加入。' : completed
        ? '暂未找到房间。请确认双方连着同一个 Wi‑Fi 或热点。' : '自动搜索不可用，可以手动输入房主 IP。';
      renderRooms();
    } else if (type === 'connected' && session === 'host') {
      connected = true;
      dirty = true;
      syncClock(performance.now());
      if (room.open) room.close();
      showStatus();
      publish();
      showRoomDetails();
    } else if (type === 'disconnected' && session === 'host') {
      if (rules.winner !== null) {
        if (!roomEnding) notifyRoomEnded(roomEndMessage('exit'));
        closeHostedMatch();
        return;
      }
      connected = false;
      cancelPull();
      events=[];
      remoteAim = null;
      dirty = true;
      syncClock(performance.now());
      showStatus();
      showRoomDetails();
    } else if (type === 'action' && session === 'host' && connected) {
      try {
        const action = JSON.parse(value);
        if (action.kind === 'emergency') applyEmergency(action);
        else if (action.kind === 'aim') receiveGuestAim(action);
        else if (action.kind === 'rematch') applyRematch(action, 1);
        else applyAction(action, 1);
      } catch (_) { /* Ignore invalid game messages. */ }
    } else if (type === 'error') {
      networkBusy = false;
      if (session === 'host') selectLocal('practice', 'choose-table');
      $('host-status').textContent = value;
      showStatus();
    }
  };

  async function request(path, method = 'GET', body) {
    const headers = guestToken ? {'X-Room-Key': guestToken} : {};
    if (path === '/room/join' && /^[1-9][0-9]{5}$/.test(roomCodeFromLink)) headers['X-Room-Code'] = roomCodeFromLink;
    headers['X-Cue-Protocol'] = wireVersion;
    if (body) headers['Content-Type'] = 'application/json';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    try { return await fetch(path, {method, headers, body, signal: controller.signal, cache: 'no-store'}); }
    finally { clearTimeout(timeout); }
  }

  async function readFrame() {
    const response = await request('/room/frame');
    if (response.status === 403) throw Error('房间已关闭或玩家席位已失效');
    if (response.status === 200) {
      const frame = await response.json();
      if (connected) receiveFrame(frame);
    }
    else if (response.status === 426) showGuestEntry('房间版本已更换，请重新打开房主提供的链接。');
    else if (response.status !== 204) throw Error('无法同步房间');
  }

  async function joinBrowser() {
    showScreen('guest-entry');
    roomCode = /^[1-9][0-9]{5}$/.test(roomCodeFromLink) ? roomCodeFromLink : '';
    networkBusy = true;
    showStatus();
    try {
      try { guestToken = sessionStorage.getItem(`cue-room:${roomCodeFromLink}`) || ''; } catch (_) { /* Storage may be disabled. */ }
      const response = await request('/room/join', 'POST');
      if (response.status === 403) {
        showGuestEntry('请填写房主当前显示的 6 位房间号。', true);
        return;
      }
      if (response.status === 426) throw Error('房间版本不兼容，请刷新页面');
      if (response.status === 409) throw Error('房间已有两位玩家');
      if (!response.ok) throw Error('无法加入房间');
      guestToken = await response.text();
      try { sessionStorage.setItem(`cue-room:${roomCodeFromLink}`, guestToken); } catch (_) { /* Storage is optional. */ }
      connected = true;
      networkBusy = false;
      showStatus();
      let failures = 0;
      const poll = async () => {
        if (!guestToken || !connected) return;
        try {
          const now=performance.now();
          if (liveSocket && now-lastPong>3500) {
            closeStream();
            lastArrival=0;
            interrupt();
          }
          openStream();
          if (streamActive()) {
            if (now-lastPing>1100) {
              lastPing=now;
              liveSocket.send('ping:'+now);
            }
          } else {
            await readFrame();
            rtt=performance.now()-now;
          }
          failures = 0;
        } catch (error) {
          if (!connected) return;
          failures++;
          if (failures===2) {
            lastArrival=0;
            remoteReady=false;
            interrupt();
          }
          if (error.message.includes('失效') && failures<10) {
            try {
              const answer=await request('/room/join','POST');
              if (answer.ok) {
                guestToken=await answer.text();
                sessionStorage.setItem('cue-room:'+roomCodeFromLink,guestToken);
                remoteReady=false;
                frameNumber=-1;
                seenEvent=0;
                failures=0;
              }
            } catch (_) { /* back off below */ }
          }
          if (failures>=10) {
            if (rules.winner !== null) exitGuest({notice: roomEndMessage('exit'), final: true});
            else showGuestEntry('房间已断开。确认房主仍在局域网内，再重新加入。');
            return;
          }
        }
        setTimeout(poll, failures ? Math.min(2000,failures*250) : streamActive() ? 250 : remoteMoving ? 22 : 48);
      };
      poll();
    } catch (error) {
      showGuestEntry(`${error.message}，请确认地址和房间状态。`);
    }
  }

  setAngle(Math.PI);
  showStatus();
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { dirty = true; }).observe(table);
  window.addEventListener('resize', () => { dirty = true; });
  requestAnimationFrame(chartFrame);
  if (browserGuest) joinBrowser();
  if (native?.contentReady) {
    if (location.pathname.startsWith('/trial/')) lockHome(true);
    window.cueReportContentReady = () => native.contentReady(location.href);
    window.cueReportContentReady();
  }
})();
