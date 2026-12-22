// intro.js — 開場說明與放映機倒數過場

import { storageName } from './env.js?v=0.6.1';

const SEEN_KEY = storageName('sanchang.introSeen');
const $ = id => document.getElementById(id);

let timers = [];

function finishProjector() {
  timers.forEach(clearTimeout);
  timers = [];
  $('proj').hidden = true;
  $('proj').classList.remove('end');
  window.scrollTo(0, 0);
  dispatchEvent(new Event('intro-done')); // 通知 app.js 過場結束，可以跳出解鎖通知了
}

// 播放 3、2、1 倒數，約 4 秒後淡出到主畫面
function playProjector() {
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion) return finishProjector();

  const proj = $('proj'), num = $('pnum'), sweep = $('sweep');
  num.textContent = '';
  proj.hidden = false;
  proj.classList.remove('end');

  const tick = n => {
    num.textContent = n;
    // 移除再加回 class，讓掃描動畫從頭再跑一次
    sweep.classList.remove('go');
    void sweep.offsetWidth;
    sweep.classList.add('go');
  };
  timers.push(
    setTimeout(() => tick(3), 800),
    setTimeout(() => tick(2), 1600),
    setTimeout(() => tick(1), 2400),
    setTimeout(() => proj.classList.add('end'), 3200),
    setTimeout(finishProjector, 4000),
  );
}

function hasSeen() {
  try { return localStorage.getItem(SEEN_KEY) === '1'; } catch { return false; }
}

export function showIntro() {
  $('intro').hidden = false;
}

export function resetIntro() {
  try { localStorage.removeItem(SEEN_KEY); } catch {}
}

export function initIntro() {
  if (!hasSeen()) showIntro();
  $('enter').addEventListener('click', () => {
    try { localStorage.setItem(SEEN_KEY, '1'); } catch {}
    $('intro').hidden = true;
    playProjector();
  });
  $('pskip').addEventListener('click', finishProjector);
}
