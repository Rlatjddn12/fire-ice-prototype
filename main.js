// Fire & Ice Prototype v2
// - "바로 FAIL" 방지: 준비시간(startOffset) 전에는 판정/미스 체크 없음
// - 오디오 없어도 비프(메트로놈)로 연습 가능
// - 타일은 time(초) + angleDeg(회전각) 데이터

const canvas = document.getElementById("c");
const ctx = canvas.getContext("2d");

const audioFile = document.getElementById("audioFile");
const bpmInput = document.getElementById("bpm");
const offsetInput = document.getElementById("offset");
const chkBeep = document.getElementById("chkBeep");
const chkEasyStart = document.getElementById("chkEasyStart");

const btnStart = document.getElementById("btnStart");
const btnPause = document.getElementById("btnPause");
const btnReset = document.getElementById("btnReset");

// ---------- Canvas resize ----------
let W=0,H=0,DPR=1;
function resize(){
  DPR = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
  W = Math.floor(window.innerWidth);
  H = Math.floor(window.innerHeight);
  canvas.width = Math.floor(W * DPR);
  canvas.height = Math.floor(H * DPR);
  canvas.style.width = W+"px";
  canvas.style.height = H+"px";
  ctx.setTransform(DPR,0,0,DPR,0,0);
}
window.addEventListener("resize", resize);
resize();

// ---------- Audio ----------
const audio = new Audio();
audio.preload = "auto";
audio.crossOrigin = "anonymous";

// ---------- WebAudio for beep ----------
let actx = null;
function ensureAudioCtx(){
  if(!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
  return actx;
}
function beep(freq=880, dur=0.03){
  const a = ensureAudioCtx();
  const t0 = a.currentTime;
  const o = a.createOscillator();
  const g = a.createGain();
  o.frequency.value = freq;
  o.type = "sine";
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(0.08, t0 + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(a.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.01);
}

// ---------- Game state ----------
const state = {
  // flow
  running:false,
  failed:false,
  // timing
  startOffset: 2.5, // 초
  bpm: 120,
  // tiles
  tiles: [],
  next: 0,
  // judgement windows
  hitWindow: 0.14,
  perfectWindow: 0.06,
  // orbit rotation
  baseAngle: 0,
  targetAngle: 0,
  // score
  combo: 0,
  best: 0,
  // render time
  lastNow: performance.now(),
  // beep schedule
  lastBeepBeat: -999,
  // text fx
  texts: [],
  shakeT: 0,
};

const deg = d => d * Math.PI / 180;
const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
const lerp = (a,b,t)=>a+(b-a)*t;

function pickAngle(i){
  // 불얼춤 느낌용 각도들(조합)
  const bag = [180,180,180, 120,240, 150,210, 90,270];
  return bag[i % bag.length];
}

function buildTiles(){
  state.tiles.length = 0;
  state.next = 0;

  const spb = 60 / state.bpm;
  const beats = 240;

  for(let i=0;i<beats;i++){
    let a = pickAngle(i);
    // 초반 연습용: 직선 몇 개
    if(chkEasyStart.checked && i < 6) a = 180;

    state.tiles.push({
      time: state.startOffset + i * spb,
      angleDeg: a,
      judged:false,
      result:null
    });
  }
}

function resetGame(keepAudio=false){
  state.running=false;
  state.failed=false;
  state.combo=0;
  state.baseAngle=0;
  state.targetAngle=0;
  state.texts.length=0;
  state.shakeT=0;
  state.lastBeepBeat=-999;

  // inputs -> state
  state.bpm = clamp(parseInt(bpmInput.value||"120",10), 60, 240);
  state.startOffset = clamp(parseFloat(offsetInput.value||"2.5"), 0, 10);

  buildTiles();

  if(!keepAudio){
    audio.pause();
    audio.currentTime = 0;
  }
}

audioFile.addEventListener("change", (e)=>{
  const f = e.target.files?.[0];
  if(!f) return;
  audio.src = URL.createObjectURL(f);
  resetGame(true);
});

btnStart.addEventListener("click", async ()=>{
  resetGame(true);

  // 사용자 제스처에서 오디오컨텍스트 활성화(비프용)
  try{ await ensureAudioCtx().resume(); }catch{}

  if(audio.src){
    try{
      await audio.play();
    }catch{}
  } else {
    // 오디오 없으면 내부 시간으로 진행
  }

  state.running = true;
  state.failed = false;
});

btnPause.addEventListener("click", ()=>{
  audio.pause();
  state.running = false;
});

btnReset.addEventListener("click", ()=>resetGame());

document.addEventListener("keydown", (e)=>{
  if(e.code==="Space"){
    e.preventDefault();
    attemptHit();
  } else if(e.code==="KeyR"){
    resetGame();
  }
});

document.addEventListener("pointerdown", ()=>{
  attemptHit();
}, {passive:true});

// ---------- Time base ----------
function getTime(){
  // 오디오 있으면 오디오 시간이 진짜 기준
  if(audio.src && !audio.paused) return audio.currentTime;
  // 오디오 없으면 performance 기반 가짜 시간
  if(!state.running) return 0;
  // 러닝 중이면 "시작 누른 순간부터" 흘러가게
  // 간단히: lastNow로 누적
  return fakeClock.t;
}
const fakeClock = { t: 0 };

function fail(){
  state.failed = true;
  state.running = false;
  state.combo = 0;
  state.shakeT = 0.25;
  audio.pause();
  pushText("MISS");
}

function pushText(s){
  state.texts.push({s, t:0.7});
  if(state.texts.length>6) state.texts.shift();
}

// ---------- Judgement ----------
function attemptHit(){
  if(state.failed) return;

  // 오디오가 있든 없든, 시작 안 했으면 Start처럼 처리
  if(!state.running){
    btnStart.click();
    return;
  }

  // 준비시간 전에는 입력해도 실패 안 나게(그냥 무시 or "READY")
  const t = getTime();
  if(t < state.startOffset){
    pushText("READY");
    return;
  }

  const i = state.next;
  if(i >= state.tiles.length) return;
  const tile = state.tiles[i];

  const dt = t - tile.time;

  if(Math.abs(dt) <= state.hitWindow){
    tile.judged = true;
    tile.result = (Math.abs(dt) <= state.perfectWindow) ? "PERFECT" : "GOOD";

    state.combo += 1;
    state.best = Math.max(state.best, state.combo);

    state.baseAngle = state.targetAngle;
    state.targetAngle += deg(tile.angleDeg);

    state.next += 1;
    pushText(tile.result);

    if(navigator.vibrate) navigator.vibrate(8);
  } else {
    tile.judged = true;
    tile.result = "MISS";
    fail();
  }
}

// ---------- Render helpers ----------
function shake(){
  if(state.shakeT<=0) return {x:0,y:0};
  const k = state.shakeT/0.25;
  const amp = 10*k;
  return {x:(Math.random()*2-1)*amp, y:(Math.random()*2-1)*amp};
}

function drawOrb(x,y,r,fill){
  ctx.beginPath();
  ctx.arc(x,y,r,0,Math.PI*2);
  ctx.fillStyle = fill;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(x-r*0.25,y-r*0.25,r*0.35,0,Math.PI*2);
  ctx.fillStyle = "rgba(255,255,255,0.20)";
  ctx.fill();
}

function drawPath(cx,cy){
  // 앞으로 보이는 타일만 간단히 그리기
  const maxShow = 18;
  const step = 46;
  const tileSize = 18;

  let x = cx, y = cy - 180;
  let dir = -Math.PI/2;

  const start = Math.max(0, state.next - 1);
  const end = Math.min(state.tiles.length, start + maxShow);

  for(let i=start;i<end;i++){
    const tile = state.tiles[i];
    const isNext = (i===state.next);

    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(dir);
    ctx.globalAlpha = isNext ? 1 : 0.55;

    const fill = isNext ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.10)";
    const stroke = isNext ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.18)";

    ctx.beginPath();
    ctx.moveTo(0,-tileSize);
    ctx.lineTo(tileSize,0);
    ctx.lineTo(0,tileSize);
    ctx.lineTo(-tileSize,0);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.restore();

    // 길 꺾임(각도에서 180 기준으로 조금만)
    const turn = deg((tile.angleDeg - 180) * 0.65);
    dir += turn;

    x += Math.cos(dir)*step;
    y += Math.sin(dir)*step;
  }

  ctx.globalAlpha = 1;
}

function countdownText(t){
  // startOffset 기준으로 3..2..1..GO
  const left = state.startOffset - t;
  if(left <= 0) return null;
  if(left < 0.35) return "GO!";
  if(left < 1.35) return "1";
  if(left < 2.35) return "2";
  if(left < 3.35) return "3";
  return "READY";
}

// ---------- Main loop ----------
function loop(){
  const now = performance.now();
  const dt = Math.min(0.033, (now - state.lastNow)/1000);
  state.lastNow = now;

  if(state.running && (!audio.src || audio.paused)){
    // 오디오 없는 모드: 가짜 시간 흘러감
    fakeClock.t += dt;
  } else if(!state.running){
    fakeClock.t = 0;
  }

  if(state.shakeT>0) state.shakeT = Math.max(0, state.shakeT - dt);

  // rotation smoothing
  state.baseAngle = lerp(state.baseAngle, state.targetAngle, 1 - Math.pow(0.001, dt));

  // beep: 오디오 없을 때(또는 체크)
  if(state.running && chkBeep.checked){
    const t = getTime();
    const spb = 60/state.bpm;
    const beat = Math.floor((t - state.startOffset)/spb);
    if(t >= state.startOffset && beat !== state.lastBeepBeat){
      state.lastBeepBeat = beat;
      // 강박/약박 느낌
      const isStrong = (beat % 4 === 0);
      beep(isStrong ? 980 : 820, 0.03);
    }
  }

  // auto miss check (준비시간 이후에만!)
  if(state.running && !state.failed){
    const t = getTime();
    if(t >= state.startOffset){
      const i = state.next;
      if(i < state.tiles.length){
        const tile = state.tiles[i];
        if(t > tile.time + state.hitWindow){
          tile.judged = true;
          tile.result = "MISS";
          fail();
        }
      }
    }
  }

  // render
  ctx.clearRect(0,0,W,H);
  const sh = shake();
  ctx.save();
  ctx.translate(sh.x, sh.y);

  const cx = W/2;
  const cy = H/2 + 40;

  drawPath(cx,cy);

  const orbitR = Math.min(W,H)*0.12;
  const orbR = Math.max(10, orbitR*0.18);

  // orbit ring
  ctx.beginPath();
  ctx.arc(cx,cy,orbitR,0,Math.PI*2);
  ctx.strokeStyle = "rgba(255,255,255,0.10)";
  ctx.lineWidth = 2;
  ctx.stroke();

  // orbs
  const a = state.baseAngle;
  const x1 = cx + Math.cos(a)*orbitR;
  const y1 = cy + Math.sin(a)*orbitR;
  const x2 = cx + Math.cos(a+Math.PI)*orbitR;
  const y2 = cy + Math.sin(a+Math.PI)*orbitR;

  ctx.beginPath();
  ctx.moveTo(x1,y1); ctx.lineTo(x2,y2);
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 3;
  ctx.stroke();

  drawOrb(x1,y1,orbR,"rgba(255,120,90,0.95)");
  drawOrb(x2,y2,orbR,"rgba(120,210,255,0.95)");

  // HUD
  ctx.globalAlpha = 1;
  ctx.fillStyle = "rgba(233,238,252,0.92)";
  ctx.font = "16px system-ui";
  ctx.fillText(`Combo: ${state.combo}   Best: ${state.best}`, 18, 78);

  // countdown overlay
  const tNow = getTime();
  const cd = (state.running) ? countdownText(tNow) : null;
  if(cd){
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = "rgba(233,238,252,0.95)";
    ctx.font = "800 64px system-ui";
    const m = ctx.measureText(cd);
    ctx.fillText(cd, cx - m.width/2, cy - orbitR - 40);
    ctx.globalAlpha = 1;
  }

  // pop texts
  for(let i=state.texts.length-1;i>=0;i--){
    const it = state.texts[i];
    it.t -= dt;
    const alpha = clamp(it.t/0.7, 0, 1);
    ctx.globalAlpha = alpha;

    let col = "rgba(233,238,252,0.95)";
    if(it.s==="PERFECT") col = "rgba(123,215,255,0.95)";
    if(it.s==="MISS") col = "rgba(255,107,107,0.95)";
    if(it.s==="READY") col = "rgba(154,167,197,0.95)";

    ctx.fillStyle = col;
    ctx.font = "800 28px system-ui";
    ctx.fillText(it.s, cx - 60, cy - orbitR - 12);

    if(it.t<=0) state.texts.splice(i,1);
  }
  ctx.globalAlpha = 1;

  // fail overlay
  if(state.failed){
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(0,0,W,H);
    ctx.fillStyle = "rgba(255,255,255,0.95)";
    ctx.font = "900 40px system-ui";
    ctx.fillText("FAIL", cx - 46, cy - 12);
    ctx.fillStyle = "rgba(233,238,252,0.85)";
    ctx.font = "16px system-ui";
    ctx.fillText("R 눌러서 리셋", cx - 54, cy + 18);
  }

  ctx.restore();
  requestAnimationFrame(loop);
}

// init
resetGame();
loop();