"use strict";
/* ============================================================
   Fly · fly.js — 无人机模拟器主逻辑
   机型：无人机(N/S 自动增稳·限高500m) / 穿越机(N/S/M·M手动acro·不限高)
   系统：电量 · 一键返航 RTH · GPS HUD · 碰撞炸机损伤
   ============================================================ */
(function () {

  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------- 全局状态 ---------- */
  const container = $('game');
  let renderer = null, scene = null, camera = null;
  let mapData = null, mapId = 'cs', machine = 'drone';
  let running = false, paused = false, destroyed = false;
  let t = 0;                            // 游戏内时间
  const clock = new THREE.Clock();

  // 机体状态
  const pos = new THREE.Vector3();
  const vel = new THREE.Vector3();
  let yaw = 0, pitch = 0, roll = 0;     // M挡姿态
  let camPitch = 0;                     // N/S 挡的相机俯仰（自由视角）
  let throttle = 0;                     // M挡油门 0~1
  let mode = 'N';                       // 当前挡位
  let battery = 100, damage = 0, drainEst = 0;
  let flightTime = 0, maxSpeed = 0, distTotal = 0;
  let rth = false, rthPhase = '';
  let altWarned = false, batt20 = false, batt10 = false;
  let motorDead = false;
  let camMode = 'fpv';                  // fpv | chase
  let landed = false, landT = 0;        // 无人机贴地自动降落
  let sats = 0, gpsLocked = false;      // GPS 搜星
  const SATS_TARGET = { cs: 14, hrai: 9, ghost: 6, windy: 13, nothing: 16, bird: 15 };
  // 拍照 / 轨迹 / 回放 / 图传 / 姿态球
  let photos = [];
  let pathRec = [], pathTimer = 0;              // 飞行记录仪（0.5s 一个点）
  let replayBuf = [], replayTimer = 0;          // 录像回放环形缓冲（0.25s 一帧 ≈ 30s）
  let replayMode = false, replayIdx = 0;
  let sigLevel = 4, sig01 = 1, fsTimer = 0;     // 图传信号 / 失联保护
  let showAtt = false, bankCos = 0;             // 姿态球 / 横滚余弦
  let noiseIvl = null;

  // 机型参数
  const CFG = {
    drone: { name: '无人机', altLimit: 500, fragile: 1.0, drainMul: 1.0, modes: ['N', 'S'] },
    fpv:   { name: '穿越机', altLimit: Infinity, fragile: 1.25, drainMul: 1.15, modes: ['N', 'S', 'M'] }
  };
  const SPEED = { N: 60 / 3.6, S: 120 / 3.6 };   // m/s

  // 输入
  const keys = {};
  let mouseDX = 0, mouseDY = 0;

  // 声音
  let AC = null, motorOsc = null, motorOsc2 = null, motorGain = null, motorFilter = null;

  /* ---------- 音频（全合成，无外部资源） ---------- */
  function initAudio() {
    if (AC) return;
    try {
      AC = new (window.AudioContext || window.webkitAudioContext)();
      motorFilter = AC.createBiquadFilter(); motorFilter.type = 'lowpass'; motorFilter.frequency.value = 900;
      motorGain = AC.createGain(); motorGain.gain.value = 0;
      motorOsc = AC.createOscillator(); motorOsc.type = 'sawtooth'; motorOsc.frequency.value = 80;
      motorOsc2 = AC.createOscillator(); motorOsc2.type = 'sawtooth'; motorOsc2.frequency.value = 83;
      motorOsc.connect(motorFilter); motorOsc2.connect(motorFilter);
      motorFilter.connect(motorGain); motorGain.connect(AC.destination);
      motorOsc.start(); motorOsc2.start();
    } catch (e) { AC = null; }
  }
  function motorSound(thr, dead) {
    if (!AC) return;
    if (dead) { motorGain.gain.setTargetAtTime(0, AC.currentTime, 0.15); return; }
    let f = 65 + thr * 110;
    let g = 0.015 + thr * 0.05;
    // 音效分层：机体损伤>55% → 单桨失衡，转速抖动 + 音量忽大忽小
    if (damage > 55) {
      f += (Math.random() - 0.5) * (damage - 40);
      g *= 0.75 + Math.random() * 0.5;
    }
    motorOsc.frequency.setTargetAtTime(f, AC.currentTime, 0.06);
    motorOsc2.frequency.setTargetAtTime(f * 1.04, AC.currentTime, 0.06);
    motorGain.gain.setTargetAtTime(g, AC.currentTime, 0.1);
  }
  function noiseBurst(dur, vol, freq) {
    if (!AC) return;
    const n = AC.sampleRate * dur, buf = AC.createBuffer(1, n, AC.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2);
    const src = AC.createBufferSource(); src.buffer = buf;
    const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq || 600;
    const g = AC.createGain(); g.gain.value = vol;
    src.connect(f); f.connect(g); g.connect(AC.destination);
    src.start();
  }
  function beep(freq, dur) {
    if (!AC) return;
    const o = AC.createOscillator(), g = AC.createGain();
    o.type = 'square'; o.frequency.value = freq;
    g.gain.value = 0.06;
    o.connect(g); g.connect(AC.destination);
    o.start();
    g.gain.setTargetAtTime(0, AC.currentTime + dur, 0.02);
    o.stop(AC.currentTime + dur + 0.15);
  }

  /* ---------- UI 小件 ---------- */
  let toastTimer = null;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg; el.style.opacity = 1;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.style.opacity = 0; }, 2200);
  }
  let centerTimer = null;
  function centerMsg(msg, dur) {
    const el = $('centerMsg');
    el.textContent = msg; el.style.display = 'block';
    clearTimeout(centerTimer);
    centerTimer = setTimeout(() => { el.style.display = 'none'; }, dur || 1800);
  }

  /* ---------- 菜单交互 ---------- */
  function bindOpts(wrapId, cb) {
    const wrap = $(wrapId);
    wrap.querySelectorAll('.opt').forEach(o => {
      o.addEventListener('click', () => {
        wrap.querySelectorAll('.opt').forEach(x => x.classList.remove('sel'));
        o.classList.add('sel');
        cb(o.dataset.v);
      });
    });
  }
  bindOpts('machineOpts', v => { machine = v; });
  bindOpts('mapOpts', v => { mapId = v; });
  $('startBtn').addEventListener('click', () => { initAudio(); startGame(); });

  /* ---------- 开始一局 ---------- */
  function startGame() {
    // 清旧场景
    if (scene) {
      scene.traverse(o => { if (o.geometry) o.geometry.dispose(); });
      scene = null;
    }
    scene = new THREE.Scene();
    if (!renderer) {
      renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });  // preserveDrawingBuffer：拍照 toDataURL 需要
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
      renderer.setSize(window.innerWidth, window.innerHeight);
      container.appendChild(renderer.domElement);
    }

    // 建地图（黄昏模式只给 bird 图）
    FL.DUSK = $('duskChk').checked && mapId === 'bird';
    const def = FL.MAPS[mapId];
    mapData = def.build(scene);
    scene.background = new THREE.Color(mapData.sky);
    if (mapData.fog) scene.fog = new THREE.Fog(mapData.fog.color, mapData.fog.near, mapData.fog.far);
    scene.add(new THREE.AmbientLight(0xffffff, mapData.ambient));
    const dl = new THREE.DirectionalLight(mapData.dirColor || 0xffffff, mapData.dir);
    const dp = mapData.dirPos || [30, 60, 20];
    dl.position.set(dp[0], dp[1], dp[2]); scene.add(dl);

    camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 2000);
    window.__FLDBG = { scene, camera, pos, vel };   // 调试出口（控制台可查）

    // 机体模型
    droneMesh = makeDroneMesh(machine);
    scene.add(droneMesh.group);

    // 重置状态
    pos.set(mapData.spawn.x, mapData.spawn.y, mapData.spawn.z);
    vel.set(0, 0, 0);
    yaw = def.spawnYaw || 0; pitch = 0; roll = 0; camPitch = 0;   // spawnYaw 挂在地图定义上，不在 build 返回值里
    throttle = 0; mode = 'N';
    battery = 100; damage = 0; destroyed = false; motorDead = false;
    flightTime = 0; maxSpeed = 0; distTotal = 0;
    rth = false; rthPhase = '';
    batt20 = batt10 = false; altWarned = false;
    landed = false; landT = 0;
    sats = 0; gpsLocked = false;
    pathRec = []; pathTimer = 0;
    replayBuf = []; replayTimer = 0; replayMode = false;
    fsTimer = 0; sigLevel = 4; sig01 = 1; showAtt = false;
    $('replayOverlay').style.display = 'none';
    camMode = 'fpv';
    $('viewBtn').textContent = 'FPS';
    t = 0;

    // HUD
    $('menu').style.display = 'none';
    $('hud').style.display = 'block';
    $('over').style.display = 'none';
    $('pause').style.display = 'none';
    updateModeTag();
    $('machineTag').textContent = CFG[machine].name;
    running = true; paused = false;
    centerMsg(CFG[machine].name + ' · ' + def.name + ' · 起飞喵！', 2000);
    if (!IS_TOUCH) requestPointerLock();

    if (!loopStarted) { loopStarted = true; animate(); }
  }

  /* ---------- 机体模型 ---------- */
  let droneMesh = null;
  function makeDroneMesh(kind) {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshLambertMaterial({ color: kind === 'drone' ? 0xe8eef4 : 0x2a2f38 });
    const accMat = new THREE.MeshLambertMaterial({ color: kind === 'drone' ? 0x2f8fe0 : 0xe04a3a });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.7), bodyMat);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.06, 0.2), accMat);
    stripe.position.set(0, 0.02, 0.25);
    g.add(body, stripe);
    const props = [];
    [[-0.32, -0.3], [0.32, -0.3], [-0.32, 0.3], [0.32, 0.3]].forEach(([x, z]) => {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.05, 0.07), bodyMat);
      arm.position.set(x * 0.55, 0, z * 0.55);
      arm.rotation.y = Math.atan2(z, x);
      g.add(arm);
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.02, 10),
        new THREE.MeshLambertMaterial({ color: 0x30363e, transparent: true, opacity: 0.55 }));
      p.position.set(x, 0.08, z);
      g.add(p); props.push(p);
    });
    // 状态灯
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0x4ade80 }));
    led.position.set(0, -0.06, 0.36);
    g.add(led);
    return { group: g, props, led };
  }

  /* ---------- 输入 ---------- */
  function requestPointerLock() {
    const cv = renderer.domElement;
    if (cv.requestPointerLock) cv.requestPointerLock();
  }
  document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement && !IS_TOUCH && running && !paused && !destroyed) {
      setPause(true);
    }
  });
  document.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement && running && !paused) {
      mouseDX += e.movementX; mouseDY += e.movementY;
    }
  });
  document.addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (e.code === 'ArrowUp' || e.code === 'ArrowDown') e.preventDefault();
    if (!running) return;
    if (replayMode) {
      if (e.code === 'Escape') endReplay();
      return;
    }
    if (e.code === 'Escape') { setPause(!paused); return; }
    if (paused || destroyed) return;
    if (e.code === 'KeyR') { toggleRTH(); return; }
    if (e.code === 'KeyV') { toggleCam(); return; }
    if (e.code === 'KeyN') { cycleMode(1); return; }   // 换挡
    if (e.code === 'KeyF') { photo(); return; }        // 拍照
    if (e.code === 'KeyP') { toggleGallery(); return; }// 相册
    if (e.code === 'Space') e.preventDefault();
  });
  document.addEventListener('keyup', (e) => { keys[e.code] = false; });
  window.addEventListener('resize', () => {
    if (!renderer) return;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  function setPause(p) {
    paused = p;
    $('pause').style.display = p ? 'flex' : 'none';
    if (p && document.pointerLockElement) document.exitPointerLock();
    if (!p) requestPointerLock();
  }
  $('resumeBtn').addEventListener('click', () => setPause(false));
  $('quitBtn').addEventListener('click', backToMenu);
  $('menuBtn').addEventListener('click', backToMenu);
  $('retryBtn').addEventListener('click', () => startGame());
  $('backBtn').addEventListener('click', backToMenu);
  $('pauseBtn').addEventListener('click', () => setPause(true));
  $('viewBtn').addEventListener('click', toggleCam);
  $('rthBtn').addEventListener('click', toggleRTH);
  $('modeBtn').addEventListener('click', () => cycleMode(1));
  $('photoBtn').addEventListener('click', photo);
  $('galleryBtn').addEventListener('click', toggleGallery);
  $('galleryClose').addEventListener('click', toggleGallery);
  $('trackBtn').addEventListener('click', openTrack);
  $('trackBtn2').addEventListener('click', openTrack);
  $('trackClose').addEventListener('click', () => { $('trackModal').style.display = 'none'; });
  $('replayBtn').addEventListener('click', startReplay);
  $('replayExit').addEventListener('click', endReplay);
  $('mapCard').addEventListener('click', () => {
    showAtt = !showAtt;
    toast(showAtt ? '姿态球（点一下切回地图）' : '地图');
  });
  $('gViewer').addEventListener('click', () => { $('gViewer').style.display = 'none'; });
  // 图传噪点动画（常驻低频重绘，便宜）
  {
    const nc = $('interfereCv').getContext('2d');
    noiseIvl = setInterval(() => {
      if ($('interfere').style.opacity === '0' || !$('interfere').style.opacity) return;
      const img = nc.createImageData(160, 90);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = Math.random() * 255;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
        img.data[i + 3] = 255;
      }
      nc.putImageData(img, 0, 0);
    }, 90);
  }

  /* ---------- 触屏检测 ---------- */
  const IS_TOUCH = ('ontouchstart' in window) || navigator.maxTouchPoints > 0 && /Mobi|Android|iPad|iPhone/.test(navigator.userAgent);
  if (IS_TOUCH) document.body.classList.add('touch');

  /* ---------- 虚拟摇杆（双摇杆 Mode 2） ---------- */
  const joy = { L: { x: 0, y: 0, id: null }, R: { x: 0, y: 0, id: null } };
  function bindJoy(root, st) {
    const knob = root.querySelector('.knob');
    function upd(e) {
      const r = root.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      const Rm = r.width / 2;
      let nx = dx / Rm, ny = dy / Rm;
      const l = Math.hypot(nx, ny);
      if (l > 1) { nx /= l; ny /= l; }
      st.x = nx; st.y = -ny;               // 屏幕y向下 → 统一为"上=+1"
      knob.style.transform = `translate(calc(-50% + ${nx * Rm * 0.58}px), calc(-50% + ${ny * Rm * 0.58}px))`;
    }
    root.addEventListener('pointerdown', (e) => {
      st.id = e.pointerId;
      try { root.setPointerCapture(e.pointerId); } catch (_) {}
      upd(e); e.preventDefault();
    });
    root.addEventListener('pointermove', (e) => { if (e.pointerId === st.id) upd(e); });
    const end = (e) => {
      if (e.pointerId !== st.id) return;
      st.id = null; st.x = 0; st.y = 0;
      knob.style.transform = 'translate(-50%,-50%)';
    };
    root.addEventListener('pointerup', end);
    root.addEventListener('pointercancel', end);
  }
  bindJoy($('joyL'), joy.L);
  bindJoy($('joyR'), joy.R);

  /* ---------- 手柄（Xbox / 大疆遥控器等标准 gamepad） ----------
     标准映射：左摇杆=油门(升降)/偏航 · 右摇杆=前后/横移(俯仰/横滚)
     按键：Y=RTH · X=切视角 · LB/RB=换挡 · Start=暂停 */
  let gpPauseLatch = false;
  function getGamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) if (p && p.connected) return p;
    return null;
  }
  function dz(v) { return Math.abs(v) < 0.12 ? 0 : (v - Math.sign(v) * 0.12) / 0.88; }
  function handleGpButtons(gp) {
    const b = (i) => !!(gp.buttons[i] && gp.buttons[i].pressed);
    const edge = (i) => { const now = b(i); const was = gpBtn[i]; gpBtn[i] = now; return now && !was; };
    if (edge(3)) toggleRTH();                  // Y
    if (edge(2)) toggleCam();                  // X
    if (edge(4)) cycleMode(-1);                // LB
    if (edge(5)) cycleMode(1);                 // RB
    const start = b(9);
    if (start && !gpPauseLatch && running) setPause(!paused);
    gpPauseLatch = start;
  }
  const gpBtn = {};
  window.addEventListener('gamepadconnected', (e) => toast('🎮 手柄已连接：' + (e.gamepad.id || '').slice(0, 40)));

  // 统一摇杆输入：触屏摇杆优先，其次手柄
  function getSticks() {
    const out = { L: { x: 0, y: 0 }, R: { x: 0, y: 0 } };
    if (joy.L.id !== null) { out.L.x = joy.L.x; out.L.y = joy.L.y; }
    if (joy.R.id !== null) { out.R.x = joy.R.x; out.R.y = joy.R.y; }
    const gp = getGamepad();
    if (gp) {
      if (joy.L.id === null) { out.L.x = dz(gp.axes[0] || 0); out.L.y = -dz(gp.axes[1] || 0); }
      if (joy.R.id === null) { out.R.x = dz(gp.axes[2] || 0); out.R.y = -dz(gp.axes[3] || 0); }
      handleGpButtons(gp);
    }
    return out;
  }

  function toggleCam() {
    if (!running) return;
    camMode = camMode === 'fpv' ? 'chase' : 'fpv';
    $('viewBtn').textContent = camMode === 'fpv' ? 'FPS' : '3RD';
    toast(camMode === 'fpv' ? '第一人称 FPV' : '第三人称 追踪视角');
  }

  function backToMenu() {
    running = false; paused = false;
    motorSound(0, true);
    $('pause').style.display = 'none';
    $('over').style.display = 'none';
    $('hud').style.display = 'none';
    $('menu').style.display = 'flex';
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /* ---------- 挡位 ---------- */
  function cycleMode(dir) {
    const list = CFG[machine].modes;
    let i = list.indexOf(mode);
    i = (i + dir + list.length) % list.length;
    mode = list[i];
    updateModeTag();
    toast('切换到 ' + mode + ' 挡' + (mode === 'M' ? '（手动 · 好运喵）' : mode === 'S' ? '（速度挡 120km/h）' : '（普通挡 60km/h）'));
  }
  function updateModeTag() {
    $('modeTag').textContent = mode + ' Mode';
    // 摇杆标签随挡位变化（M挡=FPV 手感）
    const manual = machine === 'fpv' && mode === 'M';
    $('jtagL').textContent = manual ? '油门 · 偏航' : '升降 · 偏航';
    $('jtagR').textContent = manual ? '俯仰 · 横滚' : '前后 · 横移';
    $('thrWrap').style.display = manual ? 'flex' : 'none';
  }

  /* ---------- 返航 RTH ---------- */
  function toggleRTH() {
    if (destroyed) return;
    if (!gpsLocked) { toast('GPS 搜星中 · 返航点未锁定'); beep(320, 0.2); return; }
    rth = !rth;
    $('rthBtn').classList.toggle('active', rth);
    if (rth) {
      if (motorDead) {
        rth = false; $('rthBtn').classList.remove('active');
        toast('电机停了，返航不了了喵…'); return;
      }
      rthPhase = 'climb';
      toast('RTH 已启动 · 飞向返航点 (' + mapData.home.x.toFixed(0) + ', ' + mapData.home.z.toFixed(0) + ')');
      centerMsg('🛫 RTH 返航中', 1500);
      beep(660, 0.12); setTimeout(() => beep(880, 0.12), 150);
    } else {
      toast('RTH 已取消，交还控制权');
    }
  }
  function rthUpdate(dt) {
    const home = mapData.home;
    const gy = mapData.groundAt(home.x, home.z);
    const safeAlt = mapId === 'ghost' ? 1.5 : gy + 30;
    const dx = home.x - pos.x, dz = home.z - pos.z;
    const dist = Math.hypot(dx, dz);
    const spd = SPEED.S * 0.75;   // 巡航 90km/h
    const k = 3;

    if (rthPhase === 'climb') {
      vel.x *= 0.9; vel.z *= 0.9;
      vel.y += ((safeAlt - pos.y) * k / 3) * dt * 6; vel.y = clamp(vel.y, -3, 6);
      if (pos.y >= safeAlt - 1 || (mapId === 'ghost' && pos.y >= 1.4)) rthPhase = 'cruise';
    } else if (rthPhase === 'cruise') {
      const nx = dx / (dist || 1), nz = dz / (dist || 1);
      vel.x += (nx * spd - vel.x) * k * dt;
      vel.z += (nz * spd - vel.z) * k * dt;
      const cruiseAlt = mapId === 'ghost' ? 1.4 : safeAlt + 2;   // 室内别顶天花板
      vel.y += ((cruiseAlt - pos.y) * k / 3) * dt * 6; vel.y = clamp(vel.y, -4, 5);
      yaw = Math.atan2(-nx, -nz);   // 机头朝向返航点
      if (dist < 4) rthPhase = 'descend';
    } else if (rthPhase === 'descend') {
      vel.x *= 0.85; vel.z *= 0.85;
      vel.y = -1.6;
      if (pos.y <= mapData.groundAt(pos.x, pos.z) + 0.45) {
        doLand();
      }
    }
  }

  /* ---------- 无人机贴地自动降落（FPV 不适用） ---------- */
  function doLand() {
    if (landed || destroyed) return;
    landed = true;
    vel.set(0, 0, 0);
    rth = false; $('rthBtn').classList.remove('active');
    motorSound(0, true);
    noiseBurst(0.18, 0.35, 180);          // 触地闷响
    shake = 0.3;                          // 触地小震动
    centerMsg('已降落 · 空格 / 左杆上推再起飞', 2200);
    beep(600, 0.12); setTimeout(() => beep(800, 0.12), 140);
  }

  /* ---------- 碰撞 & 炸机 ---------- */
  const R = 0.38;   // 机体碰撞半径
  function collide() {
    let hitInfo = null;
    const cp = new THREE.Vector3();
    const n = new THREE.Vector3();

    // 地形
    const gy = mapData.groundAt(pos.x, pos.z);
    if (pos.y - R < gy) {
      n.set(0, 1, 0);
      const impact = -vel.y;
      pos.y = gy + R;
      // 无人机垂直下降贴地 → 自动降落（不算炸机）；FPV 照常判定
      if (machine === 'drone' && impact > 0.3 && impact < 8) {
        doLand();
        return hitInfo;
      }
      if (impact > 0.5) hitInfo = applyImpact(n, impact);
      else vel.y = Math.max(vel.y, 0);
    }

    // 碰撞盒
    for (let i = 0; i < mapData.colliders.length; i++) {
      const c = mapData.colliders[i];
      if (pos.x < c.x1 - 2 || pos.x > c.x2 + 2 || pos.y < c.y1 - 2 || pos.y > c.y2 + 2 || pos.z < c.z1 - 2 || pos.z > c.z2 + 2) continue;
      cp.set(clamp(pos.x, c.x1, c.x2), clamp(pos.y, c.y1, c.y2), clamp(pos.z, c.z1, c.z2));
      n.copy(pos).sub(cp);
      const d = n.length();
      if (d < R) {
        if (d < 1e-6) n.set(0, 1, 0); else n.divideScalar(d);
        const impact = -vel.dot(n);
        pos.copy(cp).addScaledVector(n, R);
        const info = applyImpact(n, impact);
        if (info) hitInfo = info;
      }
    }

    // 地图边界
    const half = FL.MAPS[mapId].half;
    if (half) {
      [[pos.x > half, [-1, 0, 0]], [pos.x < -half, [1, 0, 0]], [pos.z > half, [0, 0, -1]], [pos.z < -half, [0, 0, 1]]]
        .forEach(([over, nn]) => {
          if (!over) return;
          n.set(nn[0], nn[1], nn[2]);
          const impact = -vel.dot(n);
          if (pos.x > half) pos.x = half; if (pos.x < -half) pos.x = -half;
          if (pos.z > half) pos.z = half; if (pos.z < -half) pos.z = -half;
          if (impact > 0.5) { const info = applyImpact(n, impact); if (info) hitInfo = info; }
        });
    }
    return hitInfo;
  }

  function applyImpact(n, impact) {
    if (impact < 1.5) {   // 轻蹭：只弹开
      vel.addScaledVector(n, impact * 1.3);
      return null;
    }
    // 炸机判定：撞击速度越大损伤越大
    const dmgAdd = Math.pow(impact - 1.5, 1.4) * 7 * CFG[machine].fragile;
    damage = Math.min(100, damage + dmgAdd);
    vel.reflect(n).multiplyScalar(0.25);
    noiseBurst(0.25 + Math.min(0.4, impact / 30), Math.min(0.5, 0.1 + impact / 40), 500);
    shake = Math.min(1, impact / 25);
    if (damage >= 100) { destroyDrone(); return { fatal: true }; }
    if (dmgAdd > 8) toast('💥 撞击！机体损伤 ' + damage.toFixed(0) + '%');
    else if (dmgAdd > 2) toast('剐蹭 · 损伤 ' + damage.toFixed(0) + '%');
    return { dmg: dmgAdd };
  }

  function destroyDrone() {
    destroyed = true; motorDead = true;
    motorSound(0, true);
    noiseBurst(1.2, 0.7, 300);
    droneMesh.led.material.color.set(0xff3030);
    const ov = $('over');
    $('overTitle').textContent = '💥 炸机了喵！';
    $('overDesc').textContent =
      '机体损毁率 100% · 电机冒烟，桨叶飞了一地。\n' +
      '本次飞行 ' + fmtTime(flightTime) + ' · 最高速度 ' + (maxSpeed * 3.6).toFixed(1) + ' km/h · 总航程 ' + distTotal.toFixed(0) + ' m\n' +
      '剩余电量 ' + battery.toFixed(0) + '%\n\n（离地 ' + (pos.y - mapData.groundAt(pos.x, pos.z)).toFixed(1) + 'm 处自由落体，杂鱼手感实锤了喵❤）';
    ov.style.display = 'flex';
    if (document.pointerLockElement) document.exitPointerLock();
  }
  function fmtTime(s) {
    const m = Math.floor(s / 60), ss = Math.floor(s % 60);
    return m + '分' + (ss < 10 ? '0' : '') + ss + '秒';
  }

  /* ---------- 电池没电 → 自由落体 ---------- */
  function batteryDeadUpdate(dt) {
    vel.y -= (mapData.gravity || 9.8) * dt;
    vel.x *= 1 - 0.4 * dt; vel.z *= 1 - 0.4 * dt;
    // 尾旋
    yaw += dt * 3; roll += dt * 1.5;
  }

  /* ---------- 物理主步 ---------- */
  const fwd = new THREE.Vector3(), rightV = new THREE.Vector3(), upV = new THREE.Vector3();
  const tmpE = new THREE.Euler(), tmpQ = new THREE.Quaternion();

  function physics(dt) {
    const cfg = CFG[machine];
    // 视角/姿态输入
    const mdx = clamp(mouseDX, -60, 60), mdy = clamp(mouseDY, -60, 60);
    mouseDX = 0; mouseDY = 0;

    const st = getSticks();   // 统一摇杆输入（触屏摇杆 > 手柄 > 0），停桨/降落也要读手柄按键

    if (motorDead) {
      batteryDeadUpdate(dt);
    } else if (landed) {
      // 无人机已降落：静置，油门/左杆上推再起飞
      vel.set(0, 0, 0);
      if (keys['Space'] || keys['KeyW'] || st.L.y > 0.5) {
        landed = false;
        vel.y = 2.2;
        centerMsg('起飞', 800);
        beep(700, 0.1);
      }
    } else if (rth) {
      rthUpdate(dt);
    } else {
      const manual = machine === 'fpv' && mode === 'M';
      if (manual) {
        /* --- M 手动挡（acro）：左杆=油门/偏航 右杆=俯仰/横滚 --- */
        pitch += mdy * 0.0032 - st.R.y * 2.4 * dt;
        roll  -= mdx * 0.0032 + st.R.x * 2.8 * dt;
        pitch = clamp(pitch, -Math.PI * 1.5, Math.PI * 1.5);
        roll = clamp(roll, -Math.PI * 1.5, Math.PI * 1.5);
        // 油门：W/S 键 + 左杆竖直
        throttle += ((keys['KeyW'] ? 0.9 : 0) - (keys['KeyS'] ? 0.9 : 0) + st.L.y * 0.9) * dt;
        throttle = clamp(throttle, 0, 1);
        yaw += ((keys['KeyA'] ? 1 : 0) - (keys['KeyD'] ? 1 : 0)) * 2.6 * dt - st.L.x * 2.6 * dt;
        // 推力沿机体上方
        tmpE.set(pitch, yaw, roll, 'YXZ');
        tmpQ.setFromEuler(tmpE);
        upV.set(0, 1, 0).applyQuaternion(tmpQ);
      const thrust = throttle * 17;
      vel.addScaledVector(upV, thrust * dt);
      vel.y -= (mapData.gravity || 9.8) * dt;   // 火星 3.9：低重力飘手感
        // 阻力（水平多、垂直少 → 掉高度时加速感）
        vel.x *= 1 - 0.55 * dt; vel.z *= 1 - 0.55 * dt;
        vel.y *= 1 - 0.12 * dt;
        // M挡限速软顶 ~ 150km/h
        const sp = vel.length();
        if (sp > 42) vel.multiplyScalar(42 / sp);
      } else {
        /* --- N/S 自动挡（无人机 & 穿越机N/S）：左杆=升降/偏航 右杆=前后/横移 --- */
        yaw -= mdx * 0.0024 + st.L.x * 2.4 * dt;
        camPitch = clamp(camPitch - mdy * 0.0024, -1.5, 0.8);
        // 云台俯仰：↑/↓ 键 + 手柄 LT/RT
        if (keys['ArrowUp']) camPitch = clamp(camPitch + 1.4 * dt, -1.5, 0.8);
        if (keys['ArrowDown']) camPitch = clamp(camPitch - 1.4 * dt, -1.5, 0.8);
        const gp = getGamepad();
        if (gp) {
          const lt = gp.buttons[6], rt = gp.buttons[7];
          if (lt && lt.pressed) camPitch = clamp(camPitch - 1.4 * dt, -1.5, 0.8);
          if (rt && rt.pressed) camPitch = clamp(camPitch + 1.4 * dt, -1.5, 0.8);
        }
        fwd.set(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
        rightV.set(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);

        const vmax = SPEED[mode] || SPEED.N;
        const fwdAmt = clamp((keys['KeyW'] ? 1 : 0) + (keys['KeyS'] ? -0.7 : 0) + st.R.y, -1, 1);
        const strAmt = clamp((keys['KeyD'] ? 1 : 0) + (keys['KeyA'] ? -1 : 0) + st.R.x, -1, 1);
        const tv = new THREE.Vector3()
          .addScaledVector(fwd, vmax * fwdAmt)
          .addScaledVector(rightV, vmax * 0.8 * strAmt);
        // 斜向不超速：向量限幅
        if (tv.length() > vmax) tv.setLength(vmax);
        const climb = machine === 'fpv' ? 9 : 6;
        const vty = clamp((keys['Space'] ? 1 : 0) + (keys['ShiftLeft'] || keys['ShiftRight'] ? -1 : 0) + st.L.y, -1, 1) * climb;

        const k = 3.2;
        vel.x += (tv.x - vel.x) * k * dt;
        vel.z += (tv.z - vel.z) * k * dt;
        vel.y += (vty - vel.y) * k * dt;
      }
    }

    // 风场（windy 山谷）—— RTH/没电时不吹（舵面救不了命运）
    if (mapData.windAt && !rth && !motorDead) {
      const w = mapData.windAt(t, pos);
      const k = machine === 'fpv' ? 1.1 : 0.8;
      vel.x += w.x * k * dt; vel.z += w.z * k * dt;
      windNow = w;
    } else windNow = null;

    // 积分（所有分支共用）
    pos.addScaledVector(vel, dt);

    // 限高（无人机 500m；nothing/bird 也生效）
    if (cfg.altLimit !== Infinity && pos.y > cfg.altLimit) {
      pos.y = cfg.altLimit;
      vel.y = Math.min(vel.y, 0);
      if (!altWarned) { altWarned = true; toast('⚠ 已到达无人机限高 500m'); beep(520, 0.15); }
    } else if (pos.y < cfg.altLimit - 5) altWarned = false;

    collide();

    // 统计
    const sp = Math.hypot(vel.x, vel.y, vel.z);
    if (sp > maxSpeed) maxSpeed = sp;
    distTotal += sp * dt;
    flightTime += dt;
  }
  let windNow = null, shake = 0;

  /* ---------- 电量 ---------- */
  function batteryUpdate(dt) {
    if (destroyed) return;
    const cfg = CFG[machine];
    const sp = Math.hypot(vel.x, vel.z, vel.y);
    const vmax = SPEED[mode] || SPEED.N;
    let drain = 0.10 + (sp / vmax) * 0.16;   // 基础 + 速度分量
    if (mode === 'S') drain *= 1.45;
    if (mode === 'M') drain *= 1.8;
    drain *= cfg.drainMul;
    if (motorDead) drain = 0;
    if (landed && !motorDead) drain = 0.04;   // 降落静置：只有待机功耗
    drainEst = drain;
    battery = Math.max(0, battery - drain * dt);
    if (!motorDead && battery <= 0) {
      motorDead = true; rth = false; $('rthBtn').classList.remove('active');
      motorSound(0, true);
      centerMsg('⚠ 电量耗尽 · 电机停转', 2500);
      beep(300, 0.5);
    }
    if (!batt20 && battery <= 20 && !motorDead) {
      batt20 = true;
      toast('⚠ 电量 20% · 按 R 返航喵！');
      beep(740, 0.18); setTimeout(() => beep(740, 0.18), 250);
    }
    if (!batt10 && battery <= 10 && !motorDead) {
      batt10 = true;
      centerMsg('⚠⚠ 电量危急 10% · 立刻返航！', 2500);
      beep(900, 0.12); setTimeout(() => beep(900, 0.12), 180); setTimeout(() => beep(900, 0.12), 360);
    }
  }

  /* ---------- 拍照 ---------- */
  function photo() {
    if (!running || paused || destroyed || replayMode) return;
    renderer.render(scene, camera);   // 保证帧缓冲是最新的
    const url = renderer.domElement.toDataURL('image/jpeg', 0.86);
    photos.unshift({
      url,
      time: fmtMS(flightTime),
      alt: (pos.y - mapData.groundAt(pos.x, pos.z)).toFixed(1),
      no: photos.length + 1
    });
    const fl = $('flash');
    fl.style.transition = 'none'; fl.style.opacity = 0.9;
    requestAnimationFrame(() => { fl.style.transition = 'opacity .25s'; fl.style.opacity = 0; });
    noiseBurst(0.06, 0.3, 1600);
    toast('已拍摄 · 相册共 ' + photos.length + ' 张（P 打开）');
  }

  function toggleGallery() {
    if (replayMode) return;
    const g = $('gallery');
    if (g.style.display === 'flex') { g.style.display = 'none'; return; }
    const grid = $('gGrid');
    if (!photos.length) {
      grid.innerHTML = '<div class="gEmpty">还没有照片 · 按 F 或点「拍照」拍一张喵</div>';
    } else {
      grid.innerHTML = photos.map((p, i) =>
        `<div class="gItem" data-i="${i}"><img src="${p.url}">` +
        `<div class="cap"><span>#${p.no} · H ${p.alt}m · ${p.time}</span><a download="fly-${p.no}.jpg" href="${p.url}">下载</a></div></div>`
      ).join('');
      grid.querySelectorAll('.gItem').forEach(el => {
        el.addEventListener('click', (e) => {
          if (e.target.tagName === 'A') return;
          $('gViewerImg').src = photos[+el.dataset.i].url;
          $('gViewer').style.display = 'flex';
        });
      });
    }
    g.style.display = 'flex';
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /* ---------- 飞行记录仪：轨迹图 ---------- */
  function openTrack() {
    if (replayMode) return;
    const cv = $('trackCanvas'), c = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    c.fillStyle = '#14181d'; c.fillRect(0, 0, W, H);
    if (pathRec.length < 2) {
      c.fillStyle = '#8fa2b2'; c.font = '14px sans-serif'; c.textAlign = 'center';
      c.fillText('轨迹太短了，先飞一圈喵', W / 2, H / 2);
    } else {
      let x1 = Infinity, x2 = -Infinity, z1 = Infinity, z2 = -Infinity, yMax = 1;
      for (const [x, y, z] of pathRec) {
        x1 = Math.min(x1, x); x2 = Math.max(x2, x);
        z1 = Math.min(z1, z); z2 = Math.max(z2, z);
        yMax = Math.max(yMax, y);
      }
      const pad = 30;
      const sx = Math.max((x2 - x1), 10), sz = Math.max((z2 - z1), 10);
      const sc = Math.min((W - pad * 2) / sx, (H - pad * 2) / sz);
      const px = (x) => W / 2 + (x - (x1 + x2) / 2) * sc;
      const pz = (z) => H / 2 + (z - (z1 + z2) / 2) * sc;
      // 轨迹：颜色随高度（青→橙）
      for (let i = 1; i < pathRec.length; i++) {
        const t = clamp(pathRec[i][1] / yMax, 0, 1);
        c.strokeStyle = `rgb(${Math.round(69 + t * 200)},${Math.round(200 - t * 60)},${Math.round(255 - t * 165)})`;
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(px(pathRec[i - 1][0]), pz(pathRec[i - 1][2]));
        c.lineTo(px(pathRec[i][0]), pz(pathRec[i][2]));
        c.stroke();
      }
      // 返航点
      c.fillStyle = '#34c759';
      c.beginPath(); c.arc(px(mapData.home.x), pz(mapData.home.z), 5, 0, 7); c.fill();
      c.fillStyle = '#0a0f14'; c.font = 'bold 8px sans-serif'; c.textAlign = 'center';
      c.fillText('H', px(mapData.home.x), pz(mapData.home.z) + 3);
      // 起点/终点
      const s0 = pathRec[0], s1 = pathRec[pathRec.length - 1];
      c.fillStyle = '#fff';
      c.beginPath(); c.arc(px(s0[0]), pz(s0[2]), 4, 0, 7); c.fill();
      c.fillStyle = '#ff453a';
      c.beginPath(); c.arc(px(s1[0]), pz(s1[2]), 4, 0, 7); c.fill();
      c.fillStyle = '#8fa2b2'; c.font = '11px sans-serif'; c.textAlign = 'left';
      c.fillText('航程 ' + distTotal.toFixed(0) + ' m · 最高 ' + (maxSpeed * 3.6).toFixed(0) + ' km/h · ' + pathRec.length + ' 个记录点', pad, H - 10);
    }
    $('trackModal').style.display = 'flex';
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /* ---------- 录像回放（最后 30 秒） ---------- */
  function startReplay() {
    if (replayBuf.length < 4) { toast('记录太短，回放不了喵'); return; }
    replayMode = true; replayIdx = 0;
    $('over').style.display = 'none';
    $('pause').style.display = 'none';
    $('replayOverlay').style.display = 'block';
    droneMesh.group.visible = true;
    motorSound(0, true);
  }
  function endReplay() {
    replayMode = false;
    $('replayOverlay').style.display = 'none';
    if (destroyed) $('over').style.display = 'flex';
    else if (paused) $('pause').style.display = 'flex';
  }
  function replayStep(dt) {
    replayIdx += dt * 4;   // 4Hz 采样 ×1 速
    if (replayIdx >= replayBuf.length - 1) { endReplay(); return; }
    const i = Math.floor(replayIdx);
    const s = replayBuf[i];
    camera.position.set(s.x, s.y, s.z);
    if (s.md) {
      tmpE.set(s.pitch, s.yaw, s.roll, 'YXZ');
      camera.quaternion.setFromEuler(tmpE);
    } else {
      camera.rotation.set(s.camPitch, s.yaw, 0, 'YXZ');
    }
    droneMesh.group.position.set(s.x, s.y, s.z);
    droneMesh.group.rotation.set(s.md ? s.pitch : 0, s.yaw, s.md ? s.roll : 0, 'YXZ');
    $('replayProg').style.width = (replayIdx / replayBuf.length * 100) + '%';
  }

  /* ---------- 图传信号 / 失联保护 ---------- */
  function signalUpdate(dt) {
    const maxR = (FL.MAPS[mapId].half || 1500) * 2.2;
    const d = Math.hypot(pos.x - mapData.home.x, pos.z - mapData.home.z);
    sig01 = clamp(1 - d / maxR, 0, 1);
    sigLevel = sig01 > 0.75 ? 4 : sig01 > 0.5 ? 3 : sig01 > 0.25 ? 2 : sig01 > 0.02 ? 1 : 0;
    document.querySelectorAll('#sigBars i').forEach((el, i) => { el.style.opacity = i < sigLevel ? 1 : 0.15; });
    $('interfere').style.opacity = sig01 < 0.5 ? ((1 - sig01 * 2) * 0.85).toFixed(2) : 0;
    if (sigLevel === 0 && !motorDead && !destroyed && !landed) {
      fsTimer += dt;
      if (fsTimer > 2.5) {
        if (gpsLocked && !rth) {
          rth = true; $('rthBtn').classList.add('active');
          rthPhase = 'climb';
          centerMsg('图传失联 · 触发失控保护返航', 2600);
          beep(440, 0.3);
        } else if (!gpsLocked) {
          motorDead = true;
          centerMsg('图传失联 · 未锁星，信号丢失坠落', 2600);
          noiseBurst(0.5, 0.3, 400);
        }
        fsTimer = -9999;   // 一次性，别反复触发
      }
    } else if (sigLevel > 0) fsTimer = 0;
  }

  /* ---------- HUD（DJI Fly 风：状态胶囊 / 电量环 / H-D 遥测） ---------- */
  const mmCtx = $('minimap').getContext('2d');
  let hudTimer = 0;
  function updateHUD(dt) {
    hudTimer -= dt;
    const gy = mapData.groundAt(pos.x, pos.z);
    const dxh = mapData.home.x - pos.x, dzh = mapData.home.z - pos.z;

    if (hudTimer <= 0) {
      hudTimer = 0.1;
      // 电量环（周长 75.4）
      const C = 75.4;
      const fg = $('battRingFg');
      fg.style.strokeDashoffset = C * (1 - battery / 100);
      fg.classList.toggle('warn', battery <= 40 && battery > 20);
      fg.classList.toggle('bad', battery <= 20);
      $('battPct').textContent = Math.round(battery);
      // 剩余可飞行时间（DJI 同款）
      const rem = drainEst > 0.005 ? battery / drainEst : 0;
      $('battTime').textContent = rem > 0 ? fmtMS(rem) : '--:--';
      // 损伤
      const dp = $('dmgPct');
      dp.textContent = damage.toFixed(0) + '%';
      dp.className = damage >= 60 ? 'bad' : damage >= 30 ? 'warn' : '';
      $('dmgFill').style.width = damage + '%';
      // 遥测（DJI 布局：H 垂直 / D 水平，HS 水平速度 / VS 垂直速度）
      $('alt').textContent = (pos.y - gy).toFixed(1);
      $('distH').textContent = Math.hypot(dxh, dzh).toFixed(0);
      $('gspd').textContent = Math.hypot(vel.x, vel.z).toFixed(1);
      $('vspd').textContent = vel.y.toFixed(1);
      // M挡油门条
      if (machine === 'fpv' && mode === 'M') {
        $('thrPct').textContent = Math.round(throttle * 100) + '%';
        $('thrFill').style.width = throttle * 100 + '%';
      }
      // 风
      const wt = $('windTag');
      if (windNow) {
        const s = Math.hypot(windNow.x, windNow.z);
        wt.textContent = (windNow.inGust ? '阵风 ' : '风 ') + s.toFixed(1) + 'm/s';
        wt.className = windNow.inGust ? 'warn' : '';
      } else wt.textContent = '';
      // GPS 搜星状态
      const gt = $('gpsTag');
      gt.classList.toggle('searching', !gpsLocked);
      gt.textContent = gpsLocked ? 'GPS · ' + Math.floor(sats) : 'GPS · 搜星 ' + Math.floor(sats);
      // 云台角度
      $('gimbalVal').textContent = Math.round(camPitch * 180 / Math.PI) + '°';
      // 状态胶囊
      const pill = $('statusPill');
      const mapName = FL.MAPS[mapId].name;
      if (destroyed) { pill.textContent = '机体损毁 · CF Mode'; pill.className = 'bad'; }
      else if (motorDead) { pill.textContent = '电量耗尽 · 电机停转'; pill.className = 'bad'; }
      else if (rth) { pill.textContent = 'RTH 返航中 · ' + mapName; pill.className = 'good'; }
      else if (sigLevel === 0) { pill.textContent = '图传失联 · 失控保护中'; pill.className = 'bad'; }
      else if (battery <= 20) { pill.textContent = '电量低 · 请立即返航'; pill.className = 'warn'; }
      else if (sigLevel <= 1 || (windNow && windNow.inGust)) { pill.textContent = sigLevel <= 1 ? '图传信号弱 · 注意返航' : '强风警告 · 注意姿态'; pill.className = 'warn'; }
      else { pill.textContent = '飞行正常 · ' + mapName; pill.className = ''; }
    }
    drawMinimap();
  }
  function fmtMS(s) {
    const m = Math.floor(s / 60), ss = Math.floor(s % 60);
    return (m < 10 ? '0' : '') + m + ':' + (ss < 10 ? '0' : '') + ss;
  }

  function drawMinimap() {
    const c = mmCtx, W = 76, H = 48;
    if (showAtt) { drawAttitude(c, W, H); return; }
    const def = FL.MAPS[mapId];
    const scale = def.minimapScale * 0.5;   // 卡片小，缩小视野
    c.clearRect(0, 0, W, H);
    c.fillStyle = 'rgba(28,38,48,.9)';
    c.fillRect(0, 0, W, H);

    const wx = (x) => W / 2 + (x - pos.x) * scale;
    const wz = (z) => H / 2 + (z - pos.z) * scale;

    if (def.half) {
      c.strokeStyle = 'rgba(160,200,235,.5)';
      c.strokeRect(wx(-def.half), wz(-def.half), def.half * 2 * scale, def.half * 2 * scale);
    }
    // 返航点
    const hx = clamp(wx(mapData.home.x), 4, W - 4), hz = clamp(wz(mapData.home.z), 4, H - 4);
    c.fillStyle = '#34c759';
    c.beginPath(); c.arc(hx, hz, 3, 0, 7); c.fill();
    // 机体（白点+机头短线）
    c.save();
    c.translate(W / 2, H / 2);
    c.rotate(-yaw);
    c.fillStyle = '#ffffff';
    c.beginPath(); c.moveTo(0, -4); c.lineTo(3, 3.5); c.lineTo(-3, 3.5); c.closePath(); c.fill();
    c.restore();
  }

  /* ---------- 姿态球（人工地平仪） ---------- */
  function drawAttitude(c, W, H) {
    c.clearRect(0, 0, W, H);
    c.fillStyle = 'rgba(28,38,48,.9)';
    c.fillRect(0, 0, W, H);
    const pitchA = (machine === 'fpv' && mode === 'M') ? pitch : camPitch;
    const rollA = (machine === 'fpv' && mode === 'M') ? roll : bankCos;
    const cx = W / 2, cy = H / 2;
    c.save();
    c.beginPath(); c.arc(cx, cy, 20, 0, 7); c.clip();
    c.translate(cx, cy);
    c.rotate(-rollA);
    const off = pitchA * 26;   // 上仰 → 地平线下移
    c.fillStyle = '#3a78c0'; c.fillRect(-60, -60 + off, 120, 60);      // 天
    c.fillStyle = '#7a5a34'; c.fillRect(-60, off, 120, 60);            // 地
    c.strokeStyle = '#fff'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(-60, off); c.lineTo(60, off); c.stroke();  // 地平线
    // 俯仰刻度线
    c.lineWidth = 1;
    for (let p = -30; p <= 30; p += 15) {
      if (p === 0) continue;
      const y = off - p / 90 * 26 * 3;
      c.globalAlpha = 0.6;
      c.beginPath(); c.moveTo(-8, y); c.lineTo(8, y); c.stroke();
      c.globalAlpha = 1;
    }
    c.restore();
    // 固定机体符号
    c.strokeStyle = '#ff9500'; c.lineWidth = 2;
    c.beginPath();
    c.moveTo(cx - 10, cy); c.lineTo(cx - 3, cy);
    c.moveTo(cx + 3, cy); c.lineTo(cx + 10, cy);
    c.stroke();
    c.fillStyle = '#ff9500';
    c.beginPath(); c.arc(cx, cy, 1.8, 0, 7); c.fill();
    // 航向
    let hdg = Math.round((-yaw * 180 / Math.PI) % 360);
    if (hdg < 0) hdg += 360;
    c.fillStyle = '#c8dcea'; c.font = '8px monospace'; c.textAlign = 'center';
    c.fillText('HDG ' + hdg + '°', cx, H - 4);
  }

  /* ---------- 相机 ---------- */
  function updateCamera(dt) {
    const manual = machine === 'fpv' && mode === 'M';
    if (camMode === 'fpv') {
      if (manual) {
        tmpE.set(pitch, yaw, roll, 'YXZ');
        camera.quaternion.setFromEuler(tmpE);
      } else {
        camera.rotation.set(camPitch, yaw, 0, 'YXZ');
      }
      camera.position.copy(pos);
    } else {
      // 第三人称：机尾后上方
      fwd.set(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      const target = pos.clone().addScaledVector(fwd, -8).add(new THREE.Vector3(0, 3.5, 0));
      camera.position.lerp(target, 1 - Math.pow(0.0001, dt));
      camera.lookAt(pos.clone().addScaledVector(fwd, 2));
      camera.rotation.z = 0;
    }
    // 炸机震屏
    if (shake > 0.01) {
      camera.position.x += (Math.random() - 0.5) * shake * 0.8;
      camera.position.y += (Math.random() - 0.5) * shake * 0.8;
      shake *= Math.pow(0.02, dt);
    }
  }

  /* ---------- 主循环 ---------- */
  let loopStarted = false;
  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    if (!running) { if (renderer && scene) renderer.render(scene, camera); return; }
    if (replayMode) { replayStep(dt); renderer.render(scene, camera); return; }

    if (!paused && !destroyed) {
      t += dt;
      physics(dt);
      batteryUpdate(dt);
      // 飞行记录仪 + 回放缓冲
      pathTimer += dt;
      if (pathTimer >= 0.5) {
        pathTimer = 0;
        pathRec.push([pos.x, pos.y, pos.z]);
        if (pathRec.length > 4000) pathRec.shift();
      }
      replayTimer += dt;
      if (replayTimer >= 0.25) {
        replayTimer = 0;
        replayBuf.push({ x: pos.x, y: pos.y, z: pos.z, yaw, pitch, roll, camPitch, md: machine === 'fpv' && mode === 'M' });
        if (replayBuf.length > 120) replayBuf.shift();   // 4Hz × 120 = 30s
      }
      signalUpdate(dt);
      // GPS 搜星：室内/遮挡图搜得慢，锁星后 RTH 才可用（返航点=起飞点）
      if (!gpsLocked) {
        const tgt = SATS_TARGET[mapId] || 12;
        const lockTime = mapId === 'ghost' ? 14 : 6;
        sats = Math.min(tgt, sats + (tgt / lockTime) * dt);
        if (sats >= 5) {
          gpsLocked = true;
          centerMsg('GPS 已定位 · 返航点已记录（起飞点）', 2200);
          beep(880, 0.1); setTimeout(() => beep(1170, 0.12), 130);
        }
      }
      motorSound(machine === 'fpv' && mode === 'M' ? throttle : (landed ? 0 : clamp(Math.hypot(vel.x, vel.z, vel.y) / (SPEED[mode] || SPEED.N) * 0.7 + (keys['Space'] ? 0.4 : 0), 0, 1)), motorDead);
    } else if (paused) {
      motorSound(0, true);
    }
    if (destroyed && !paused) {
      // 炸机后：残骸坠落
      batteryDeadUpdate(dt);
      pos.addScaledVector(vel, dt);
      collide();
    }

    // 机体模型
    droneMesh.group.position.copy(pos);
    if (machine === 'fpv' && mode === 'M') {
      droneMesh.group.rotation.set(pitch, yaw, roll, 'YXZ');
    } else {
      bankCos = clamp(-vel.dot(rightV) * 0.02, -0.4, 0.4);   // 姿态球用
      droneMesh.group.rotation.set(0, yaw, bankCos, 'YXZ');
    }
    const thr = machine === 'fpv' && mode === 'M' ? throttle : 0.5;
    droneMesh.props.forEach(p => { p.rotation.y += (2 + thr * 45) * dt; });
    droneMesh.led.material.color.set(motorDead ? 0xff3030 : battery <= 20 ? 0xffa030 : 0x4ade80);
    droneMesh.group.visible = (camMode === 'chase') || destroyed;

    // nothing 图：地面跟随
    if (mapData.follow) mapData.follow(pos.x, pos.z);
    // 地图自带更新（鸟群/钥匙）
    if (mapData.update && !paused && !destroyed) mapData.update(t, dt, pos);

    updateCamera(dt);
    updateHUD(dt);
    renderer.render(scene, camera);
  }

})();
