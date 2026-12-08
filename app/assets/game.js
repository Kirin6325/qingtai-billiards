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
  const native = window.CueAndroid;
  const browserGuest = /^https?:$/.test(location.protocol) && location.pathname === '/play';
  const apkGuest = browserGuest && navigator.userAgent.includes('QingtaiApk/');
  const roomCodeFromLink = new URLSearchParams(location.search).get('room') || '';
  const modeNames = {pool: '中式八球', snooker: '斯诺克'};
  const entryPages = ['home', 'lan-choice', 'choose-table', 'lan-join', 'guest-entry'];
  const shotDuration = 30_000;
  const aimInterval = 70;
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
  let power = .45;
  let side = 0;
  let top = 0;
  let rimOffset = 0;
  let previousTime = performance.now();
  let accumulator = 0;
  let lastPublication = 0;
  let dirty = true;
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
  let arrivalTime = 0;
  let priorPositions = null;
  let emergency = false;
  let pauseVersion = 0;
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
    if (screen !== 'game' || room.open || emergency || shot || remoteMoving || rules.winner !== null || networkBusy || guestRequest) return false;
    if (session === 'host') return connected && rules.turn === 0;
    if (session === 'guest') return connected && remoteReady && rules.turn === 1;
    return true;
  }

  function canAim() { return controlsAllowed() && !balls[0].sunk && !placementDrag; }
  function placementArea() { return R.placementArea(rules, mode, session === 'practice'); }

  function localAim() { return {angle: localAngle, side, power}; }

  function sameAim(a, b) {
    return a === b || Boolean(a && b && a.angle === b.angle && a.side === b.side && a.power === b.power);
  }

  function validAim(aim) {
    return aim && [aim.angle, aim.side, aim.power].every(Number.isFinite) && aim.angle >= 0 && aim.angle < fullCircle
      && Math.abs(aim.side) <= P.MAX_SPIN + .00001 && aim.power >= .01 && aim.power <= 1;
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
    wheel.setAttribute('aria-disabled', String(!sideControls));
    $('match-mode').textContent = modeNames[mode];
    const [corner, middle] = geometry.pockets;
    $('spec').textContent = `${geometry.w} × ${geometry.h} mm · 球径 ${geometry.r * 2} mm · 角袋 ${corner.width} / 中袋 ${middle.width} mm`;
    const practice = session === 'practice';
    const moving = Boolean(shot || remoteMoving);
    const title = rules.winner !== null ? `玩家 ${rules.winner + 1} 获胜` : practice ? '自由练习' : `玩家 ${rules.turn + 1} 击球`;
    $('turn').textContent = title;
    let notice = rules.notice;
    if (networkBusy) notice = '正在连接局域网房间…';
    else if (emergency) notice = '对局已暂停';
    else if (session === 'host' && !connected) notice = '房间等待玩家加入';
    else if (session === 'guest' && (!connected || !remoteReady)) notice = '等待房主同步';
    else if (moving) notice = '球在滚动…';
    else if (rules.winner === null) {
      const area = placementArea();
      if (area && controlsAllowed()) {
        const hint = {break: '按住白球，在发球线后摆球', d: '按住白球，在 D 区摆球', table: '按住白球，在台面空位摆球'}[area];
        notice = rules.notice.startsWith('单击') ? hint : `${notice} · ${hint}`;
      } else if (!practice && mode === 'snooker') notice = `${notice} · 目标 ${R.targetLabel(rules)}`;
    }
    $('notice').textContent = notice;
    for (let i = 0; i < 2; i++) {
      const player = $(`player-${i}`);
      player.hidden = practice;
      player.classList.toggle('active', !practice && (rules.winner ?? rules.turn) === i);
      const group = rules.groups[i];
      $(`score-${i}`).textContent = practice ? '–' : mode === 'snooker' ? rules.score[i]
        : group ? `${R.groupNames[group]} ${7 - R.countGroup(balls, group)}/7` : '';
    }
    showBallLists(practice);
    const activeRoom = networkSession();
    const emergencyButton = $('emergency');
    emergencyButton.hidden = !activeRoom;
    emergencyButton.disabled = !connected || (session === 'guest' && !remoteReady) || guestRequest || room.open || rules.winner !== null;
    emergencyButton.textContent = emergency ? '老师走了' : '老师来了';
    emergencyButton.setAttribute('aria-pressed', String(emergency));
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
    R.timeOut(rules, balls, mode);
    clockRemaining = shotDuration;
    deadline = now + shotDuration;
    setSpin(0, 0);
    revision++;
    showStatus();
    publish();
    return true;
  }

  function reset(newMode = mode) {
    mode = newMode;
    geometry = P.tableGeometry(mode);
    balls = P.rack(geometry);
    rules = R.newState(mode, session === 'practice');
    placementDrag = null;
    shot = null;
    remoteMoving = false;
    accumulator = 0;
    priorPositions = null;
    remoteAim = null;
    emergency = false;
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

  function publish() {
    if (session !== 'host' || !native) return;
    lastPublication = performance.now();
    publishedAim = currentRoomAim();
    native.publish(JSON.stringify({v: 1, frame: ++lastFrame, revision, mode, rules, moving: Boolean(shot),
      emergency, pauseVersion, clockRemaining: remainingTime(lastPublication), clockRunning: deadline !== null,
      aim: publishedAim ? {angle: publishedAim.angle, side: publishedAim.side, power: publishedAim.power} : null,
      balls: balls.map(b => [b.id, b.x, b.y, 0, b.sunk, b.z, b.pocket,
        b.orientation.map(value => Math.round(value * 10000) / 10000), Math.round(Math.hypot(b.wx, b.wy, b.wz))])}));
  }

  function receiveFrame(frame) {
    if (!frame || frame.v !== 1 || frameNumber >= frame.frame || !Array.isArray(frame.balls)) return;
    const oldTurn = rules.turn;
    const sameTable = frame.mode === mode;
    frameNumber = frame.frame;
    const now = performance.now();
    clockRemaining = Number.isFinite(frame.clockRemaining) ? frame.clockRemaining : shotDuration;
    deadline = frame.clockRunning ? now + clockRemaining : null;
    const aim = validAim(frame.aim) ? frame.aim : null;
    if (!sameAim(aim, remoteAim)) dirty = true;
    remoteAim = aim;
    if (sameTable && frame.revision === revision && frame.pauseVersion === pauseVersion && remoteReady && !remoteMoving && !frame.moving) return;
    revision = frame.revision;
    emergency = Boolean(frame.emergency);
    pauseVersion = frame.pauseVersion;
    mode = frame.mode;
    if (!sameTable) geometry = P.tableGeometry(mode);
    priorPositions = sameTable && frame.moving && remoteMoving ? balls : null;
    arrivalTime = now;
    balls = frame.balls.map(([id, x, y, rotation, sunk, z = geometry.r, pocket = -1, orientation, spinSpeed = 0]) => ({id, x, y, z, pocket, sunk,
      orientation: Array.isArray(orientation) && orientation.length === 4 && orientation.every(Number.isFinite)
        ? P.normalizeOrientation(orientation) : [0, 0, Math.sin(rotation / 2 || 0), Math.cos(rotation / 2 || 0)], spinSpeed}));
    rules = frame.rules;
    remoteMoving = frame.moving;
    remoteReady = true;
    if (screen !== 'game') showScreen('game');
    if (!sameTable || oldTurn !== rules.turn) setSpin(0, 0);
    dirty = true;
    showStatus();
  }

  function applyEmergency(action) {
    if (session !== 'host' || !connected || rules.winner !== null || action.pauseVersion !== pauseVersion ||
        typeof action.paused !== 'boolean' || action.paused === emergency) return false;
    const now = performance.now();
    syncClock(now);
    emergency = action.paused;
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
    if (action.revision !== revision || actor !== rules.turn || emergency || shot || rules.winner !== null) return false;
    if (action.kind === 'shoot' && !balls[0].sunk) {
      const values = [action.angle, action.power, action.side, action.top];
      if (!values.every(Number.isFinite) || Math.abs(action.angle) > fullCircle || action.power < .01 || action.power > 1 ||
          Math.hypot(action.side, action.top) > P.MAX_SPIN + .00001) return false;
      shot = R.begin(rules, balls, mode);
      rules.inHand = false;
      accumulator = 0;
      P.strike(geometry, balls[0], action.angle, action.power, action.side, action.top);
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
    if (urgent ? $('emergency').disabled || !networkSession() : !controlsAllowed()) return;
    if (!urgent) action.revision = revision;
    if (session !== 'guest') {
      if (urgent) applyEmergency(action);
      else applyAction(action, rules.turn);
      return;
    }
    guestRequest = true;
    showStatus();
    try {
      const answer = await request('/room/action', 'POST', JSON.stringify(action));
      if (answer.ok) await readFrame();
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
    const aim = {kind: 'aim', revision, pauseVersion, ...localAim()};
    if (lastGuestAim?.revision === revision && lastGuestAim.pauseVersion === pauseVersion && sameAim(aim, lastGuestAim)) return;
    sendingAim = true;
    lastAimRequest = now;
    try {
      const response = await request('/room/action', 'POST', JSON.stringify(aim));
      if (response.ok) lastGuestAim = aim;
    } catch (_) { /* A missed preview will be retried without locking the shot controls. */ }
    finally { sendingAim = false; }
  }

  function receiveGuestAim(action) {
    if (rules.turn !== 1 || !roomCanShowAim() || action.revision !== revision || action.pauseVersion !== pauseVersion || !validAim(action)) return;
    remoteAim = action;
    dirty = true;
  }

  function chartFrame(now) {
    const elapsed = Math.min(.05, (now - previousTime) / 1000);
    previousTime = now;
    syncClock(now);
    drawClock(now);
    const frozen = emergency || (room.open && !networkSession());
    if (shot && !frozen) {
      const removed = shot.potted.length + shot.offTable.length;
      accumulator += elapsed;
      while (accumulator >= P.STEP && shot) {
        accumulator -= P.STEP;
        if (!P.step(geometry, balls, shot)) {
          const oldTurn = rules.turn;
          R.finish(geometry, rules, balls, shot, session === 'practice');
          if (rules.inHand && rules.winner === null && balls[0].sunk) P.restoreCue(geometry, balls, placementArea());
          shot = null;
          clockRemaining = shotDuration;
          deadline = null;
          syncClock(now);
          if (oldTurn !== rules.turn) setSpin(0, 0);
          revision++;
          showStatus();
          publish();
        }
      }
      if (shot && shot.potted.length + shot.offTable.length !== removed) showStatus();
      dirty = true;
      if (shot && now - lastPublication >= 55) publish();
    }
    if (session === 'host' && ((now - lastPublication >= aimInterval && !sameAim(currentRoomAim(), publishedAim))
        || (deadline !== null && now - lastPublication >= 240))) publish();
    if (session === 'guest') sendGuestAim(now);
    if (screen === 'game' && (dirty || remoteMoving)) {
      const aim = displayedAim();
      const guide = aim ? {...aim, isLegal: id => session === 'practice' || R.firstBallLegal(rules, balls, mode, id)} : null;
      const interpolation = P.clamp((now - arrivalTime) / 65, 0, 1);
      const area = controlsAllowed() ? placementArea() : null;
      const shownBalls = placementDrag?.revision === revision && area ? [placementDrag.cue, ...balls.slice(1)]
        : remoteMoving && priorPositions ? balls.map((b, i) => {
        const prior = priorPositions[i];
        return b.sunk || prior.sunk || b.id !== prior.id ? b : {...b,
          x: prior.x + (b.x - prior.x) * interpolation, y: prior.y + (b.y - prior.y) * interpolation,
          z: prior.z + (b.z - prior.z) * interpolation,
          orientation: P.blendOrientation(prior.orientation, b.orientation, interpolation),
          spinSpeed: prior.spinSpeed + (b.spinSpeed - prior.spinSpeed) * interpolation};
      }) : balls;
      view.draw(geometry, shownBalls, guide, area);
      dirty = false;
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
    if (!controlsAllowed() || placementDrag.revision !== revision || !placementArea()) return;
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
    if (placementArea() && !cue.sunk && Math.hypot(cue.x - point.x, cue.y - point.y) <= geometry.r * 1.4) {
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
  $('power').oninput = event => {
    power = Number(event.target.value) / 100;
    $('power-value').textContent = `${event.target.value}%`;
    dirty = true;
  };
  $('shoot').onclick = () => dispatch({kind: 'shoot', angle: localAngle, power, side, top});
  $('emergency').onclick = () => dispatch({kind: 'emergency', paused: !emergency, pauseVersion});

  function selectLocal(nextSession, nextScreen) {
    if (session === 'host') native.stopRoom();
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
    if (room.open) return;
    showRoomDetails();
    room.showModal();
    dirty = true;
    showStatus();
  }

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
    if (screen !== 'home' || room.open || updateDialog.open || $('entry').inert || !native?.updateWindow) return false;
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
    if (screen !== 'home' || room.open || updateDialog.open) return false;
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

  $('guest-rejoin').onclick = () => location.reload();
  $('guest-back').onclick = () => { location.href = 'qingtai://home'; };
  $('guest-code-form').onsubmit = event => {
    event.preventDefault();
    const url = new URL(location.href);
    url.searchParams.set('room', $('guest-code').value);
    location.replace(url.href);
  };
  $('disconnect').onclick = async () => {
    if (browserGuest) {
      const leaving = request('/room/leave', 'POST').catch(() => {});
      guestToken = '';
      try { sessionStorage.removeItem(`cue-room:${roomCodeFromLink}`); } catch (_) { /* Storage is optional. */ }
      showGuestEntry('已退出房间。');
      await leaving;
      if (apkGuest) location.href = 'qingtai://home';
    } else {
      selectLocal('practice', 'home');
    }
  };

  window.cueNativeEvent = (type, value) => {
    if (type === 'hosting') {
      const [code, addresses, discoverable] = value;
      session = 'host';
      networkBusy = false;
      connected = false;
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
      connected = false;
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
          await readFrame();
          failures = 0;
        } catch (error) {
          if (!connected) return;
          failures++;
          if (failures >= 4 || error.message.includes('失效')) {
            showGuestEntry('房间已断开。确认房主仍在局域网内，再重新加入。');
            return;
          }
        }
        setTimeout(poll, 70);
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
