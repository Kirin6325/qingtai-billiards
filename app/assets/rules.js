'use strict';

(() => {
  const {spots, respot} = CuePhysics;
  const colorIds = ['yellow', 'green', 'brown', 'blue', 'pink', 'black'];
  const colorNames = {yellow: '黄', green: '绿', brown: '棕', blue: '蓝', pink: '粉', black: '黑'};
  const groupNames = {solid: '全色', stripe: '花色'};
  const red = id => typeof id === 'string' && id.startsWith('red-');
  const color = id => colorIds.includes(id);
  const group = id => id >= 1 && id <= 7 ? 'solid' : id >= 9 && id <= 15 ? 'stripe' : null;
  const points = id => red(id) ? 1 : color(id) ? colorIds.indexOf(id) + 2 : 0;

  function newState(mode, practice) {
    return {turn: 0, score: [0, 0], groups: [null, null], phase: 'red', clear: 0, nomination: 'black',
      opening: true, inHand: mode === 'pool' || !practice, winner: null, notice: '单击或滑动台面瞄准，滚轮微调'};
  }

  function placementArea(state, mode, practice) {
    if (!state.inHand) return null;
    if (mode === 'pool' && state.opening) return 'break';
    return mode === 'snooker' && !practice ? 'd' : 'table';
  }

  function available(balls, id) { return balls.some(b => b.id === id && !b.sunk); }

  function targetLabel(state, balls) {
    if (state.phase === 'red') return '红球';
    if (state.phase === 'clear') return `${colorNames[colorIds[state.clear]]}球`;
    const id = nominated(state, balls);
    return `${colorNames[id]}球`;
  }

  function nominated(state, balls) {
    return available(balls, state.nomination) ? state.nomination : colorIds.find(id => available(balls, id));
  }

  function countGroup(balls, assigned) {
    return balls.filter(b => !b.sunk && group(b.id) === assigned).length;
  }

  function begin(state, balls, mode) {
    return {first: null, potted: [], railAfterContact: false,
      expected: state.phase === 'red' ? 'red' : state.phase === 'clear' ? colorIds[state.clear] : nominated(state, balls),
      onEight: mode === 'pool' && Boolean(state.groups[state.turn]) && countGroup(balls, state.groups[state.turn]) === 0};
  }

  function matchesSnookerTarget(id, expected) {
    return expected === 'red' ? red(id) : id === expected;
  }

  function firstBallLegal(state, balls, mode, id, shot = begin(state, balls, mode)) {
    if (id === null) return false;
    if (mode === 'snooker') return matchesSnookerTarget(id, shot.expected);
    if (state.opening) return true;
    const assigned = state.groups[state.turn];
    if (!assigned) return Boolean(group(id));
    return shot.onEight ? id === 8 : group(id) === assigned;
  }

  function timeOut(state, balls, mode) {
    state.turn = 1 - state.turn;
    if (mode === 'snooker' && state.phase === 'color') {
      state.phase = balls.some(b => !b.sunk && red(b.id)) ? 'red' : 'clear';
    }
    state.notice = '30 秒未出杆 · 换手';
  }

  function finishPool(g, state, balls, shot) {
    const player = state.turn;
    const opponent = 1 - player;
    const scratch = shot.potted.includes(0);
    const black = shot.potted.includes(8);
    const first = shot.first;
    const sunk = shot.potted.filter(id => group(id));
    const assigned = state.groups[player];
    const wrongFirst = !firstBallLegal(state, balls, 'pool', first, shot);
    const foul = scratch || wrongFirst || (!shot.railAfterContact && !sunk.length && !black);
    if (state.opening && black) {
      respot(g, balls, balls.find(b => b.id === 8), g.w / 4, g.h / 2);
    } else if (black) {
      state.winner = !foul && shot.onEight ? player : opponent;
      state.notice = state.winner === player ? '黑八入袋，本局结束' : '黑八提前入袋或击打黑八犯规';
      return;
    }
    const wasOpening = state.opening;
    state.opening = false;
    if (!foul && !wasOpening && !assigned && sunk.length) {
      state.groups[player] = group(sunk[0]);
      state.groups[opponent] = state.groups[player] === 'solid' ? 'stripe' : 'solid';
    }
    const keepTurn = !foul && (state.groups[player] ? sunk.some(id => group(id) === state.groups[player]) : sunk.length || black);
    if (!keepTurn) state.turn = opponent;
    if (foul) {
      state.inHand = true;
      balls[0].sunk = true;
      state.notice = scratch ? '白球落袋' : wrongFirst ? '未先碰到合法目标球' : '碰球后无进球也无吃库';
    } else if (wasOpening && black) {
      state.notice = '开球黑八落袋，已复位';
    } else {
      state.notice = keepTurn ? '进球，继续击球' : '换手';
    }
  }

  function finishSnooker(g, state, balls, shot) {
    const player = state.turn;
    const opponent = 1 - player;
    const scratch = shot.potted.includes(0);
    const pots = shot.potted.filter(id => id !== 0);
    const foul = scratch || !firstBallLegal(state, balls, 'snooker', shot.first, shot)
      || pots.some(id => !matchesSnookerTarget(id, shot.expected));
    const redsLeft = balls.some(b => !b.sunk && red(b.id));
    const wasClear = state.phase === 'clear';
    const wasFinalBlack = wasClear && state.clear === 5;
    for (const id of pots.filter(color).reverse().sort((a, b) => points(b) - points(a))) {
      if (!wasClear || foul) respot(g, balls, balls.find(b => b.id === id), ...spots(g)[id]);
    }
    if (foul) {
      const penalty = Math.max(4, points(shot.expected), points(shot.first), ...pots.map(points));
      state.score[opponent] += penalty;
      state.notice = `${scratch ? '白球落袋' : '触球或入袋犯规'} · 对手 +${penalty} 分`;
      state.inHand = scratch;
    } else if (pots.length) {
      const earned = pots.reduce((sum, id) => sum + points(id), 0);
      state.score[player] += earned;
      state.notice = `+${earned} 分，继续击球`;
    } else {
      state.notice = '换手';
    }
    if (foul || !pots.length) state.turn = opponent;
    if (wasFinalBlack && (foul || pots.length)) {
      if (state.score[0] !== state.score[1]) {
        state.winner = state.score[0] > state.score[1] ? 0 : 1;
      } else {
        respot(g, balls, balls.find(b => b.id === 'black'), ...spots(g).black);
        balls[0].sunk = true;
        state.inHand = true;
        state.turn = opponent;
        state.notice = '同分争黑';
      }
    } else if (wasClear) {
      if (!foul && pots.length) state.clear++;
    } else if (state.phase === 'red' && !foul && pots.length) {
      state.phase = 'color';
      state.nomination = 'black';
    } else {
      state.phase = redsLeft ? 'red' : 'clear';
    }
  }

  function finish(g, state, balls, shot, practice) {
    if (!practice) {
      if (g.mode === 'pool') finishPool(g, state, balls, shot);
      else finishSnooker(g, state, balls, shot);
      return;
    }
    const scratch = shot.potted.includes(0);
    const count = shot.potted.length - Number(scratch);
    state.opening = false;
    if (scratch) {
      state.inHand = true;
      state.notice = '白球落袋';
      return;
    }
    state.notice = count ? `进球 ${count} 颗` : '单击或滑动台面瞄准，滚轮微调';
  }

  globalThis.CueRules = {newState, begin, finish, group, groupNames, countGroup, targetLabel, colorIds, colorNames, nominated, available,
    firstBallLegal, timeOut, placementArea};
})();
