/* ============================================================
   凶宅试睡员 · game.js
   主逻辑：状态机 / 第一人称控制 / 时间条 / 任务 / 灵异事件 / UI
   ============================================================ */
(function () {
  'use strict';

  var XZ = window.XZ, sfx = XZ.sfx;
  var $ = function (id) { return document.getElementById(id); };
  var clamp = function (v, a, b) { return v < a ? a : (v > b ? b : v); };
  var rnd = function (a, b) { return a + Math.random() * (b - a); };
  var pick = function (arr) { return arr[Math.floor(Math.random() * arr.length)]; };

  /* ---------------- 常量 ---------------- */
  var CFG = {
    DAYS: 2, BARS: 3, MIN_PER_BAR: 30, SEC_PER_MIN: 3,
    WALK: 2.05, RUN: 3.45, EYE: 1.62, RADIUS: 0.32,
    FEAR_DARK: 0.30, FEAR_LIT: 0.05,
    MAXLIGHT: 4,
    START_CLOCK: 21 * 60,          // 21:00 进屋
    /* 难度系数：timeScale 时间流速(越快一天越短越轻松) / fearMul 恐惧增速 /
       hauntMul 灵异间隔倍率(越大越稀) / ghostMul 鬼速倍率 */
    DIFF: {
      intern: { name: '实习', timeScale: 1.4, fearMul: 0.72, hauntMul: 1.35, ghostMul: 0.85 },
      normal: { name: '正式', timeScale: 1.0, fearMul: 1.0, hauntMul: 1.0, ghostMul: 1.0 },
      senior: { name: '资深', timeScale: 0.85, fearMul: 1.3, hauntMul: 0.72, ghostMul: 1.18 }
    },
    NIGHTMARE_TIME: 22             // 噩梦追逐存活秒数
  };

  /* ---------------- 状态 ---------------- */
  var S = {
    run: false, over: false, paused: false, started: false,
    map: null, grid: null, bg: null, house: null,
    day: 1, t: 0, bonus: 0,
    fear: 0, immune: 0, safe: 0, freeze: 0, possess: 0, possessKind: '',
    torch: true, camMode: false, phoneOpen: false,
    tasks: {}, today: [], doneToday: 0, totalTasks: 0,
    shotToday: {}, photos: [], cameras: {}, cooked: false,
    power: false, tvOn: false, pcOn: false,
    toiletAcc: 0, phoneAcc: 0,
    yaw: 0, pitch: 0, pos: new THREE.Vector3(),
    keys: {}, sens: 1,
    room: null, roomTagT: 0,
    evT: 6, hauntT: 22, lastEv: '',
    ghost: null, ghostT: 0,
    nightStart: 0, deadReason: '',
    hasTV: false, hasPC: false,
    /* 扩展系统状态 */
    diff: 'normal', daily: false, dream: null, pendingFake: false,
    nightmare: false, nmT: 0,
    nightVision: false, fearMax: 0, review: null, pay: 2000,
    ghostCool: {}                   // 各鬼模式的出场冷却
  };

  /* ---------------- 主播模式 ---------------- */
  var STREAM_EMO = ['❤', '💥', '🔴'];
  // 按长度从长到短替换，长词优先命中
  var SENS_WORDS = ['自杀', '他杀', '凶杀', '上吊', '灭门', '横死', '凶手', '尸体', '遗体',
    '遇害', '殒命', '猝死', '死亡', '火灾', '死人', '死过', '死了', '死', '杀', '尸', '血'];

  function maskWords(txt) {
    if (!txt || !S.streamer) return txt;
    var out = String(txt);
    SENS_WORDS.forEach(function (w) {
      out = out.replace(new RegExp(w, 'g'), function () {
        return STREAM_EMO[Math.floor(Math.random() * STREAM_EMO.length)];
      });
    });
    return out;
  }

  function setStreamer(on) {
    S.streamer = !!on;
    try { localStorage.setItem('xz_streamer', on ? '1' : '0'); } catch (e) { }
    ['strIntro', 'strPause', 'phStream'].forEach(function (id) {
      var el = $(id);
      if (el) el.checked = S.streamer;
    });
    // 还在简报页时立即重渲染，勾上就能看到效果
    if (!S.started && S.map && S.grid) renderIntro();
    toast(on ? '主播模式：开 · 敏感词已替换为 ❤💥🔴，观众已就位' : '主播模式：关', on ? 'good' : '');
    if (on) {
      setTimeout(function () { dm('hello', '观众们晚上好，欢迎来到深夜试睡直播间'); }, 800);
    }
  }

  /* ---------------- 模拟直播间弹幕（主播模式） ---------------- */
  var DM_POOL = {
    hello: ['来了来了', '前排', '又是通宵局？', '主播注意安全', '蹲一个突脸', '这单多少钱'],
    light: ['？？？', '房子里有人吧', '主播回头', '天花板？？', '它只是路过', '毛骨悚然', '这音效谁配的'],
    mid: ['跳闸了哈哈哈', '电视自己开了？？', '主播快跑', '后！面！', '不敢关灯了', '床底那下我头也麻了'],
    high: ['前面有东西', '别过去', '空气变冷了……', '快拍照取证', '它融进墙里了', '我勒个豆'],
    chase: ['跑啊啊啊啊', '它看见你了', '别回头', '六个？？', '退退退退退', '好家伙，团灭预警'],
    hunt: ['它抓住你了？？', '这是什么礼貌鬼', '它走了？', '没事了没事了', '它只是想让你睡一觉'],
    jump: ['啊啊啊啊啊', '猝不及防', '耳机党报销了', '主播节哀', '吓得我手机掉了', '提前下班'],
    possess: ['主播被夺舍了', '这不是你！', '电子木鱼救一下', '快离开那个房间', '回魂了回魂了'],
    power: ['跳闸名场面', '黑暗里有什么', '这电费谁交', '配电箱在哪里'],
    tv: ['MV 自动播放', '灵异点歌台', '这歌听过', '鬼才看得完'],
    touch: ['撞上了！', '它有伤害的！', '它闻到你了', '这味道不对'],
    police: ['报警了报警了', '正义执行', '它等这通电话等了四年', '泪目', '结局要来了'],
    caught: ['晕了 3 秒', '礼貌鬼', '它走的时候还带上门吗', '有素质的鬼'],
    nightmare: ['梦魇来了', '跑跑跑', '往门口跑', '这梦有点真', '心跳声好大'],
    nmdead: ['突脸杀', '梦醒了没', '下一秒尖叫', '吓死'],
    good: ['好梦？难得啊', '回 san 了', '今晚能睡了', '大家都睡吧', '醒了记得关浏览器'],
    fake: ['假醒！！', '梦中梦', '头皮发麻', '这谁分得清', '庄周梦蝶']
  };

  function dm(kind, txt) {
    if (!S.streamer) return;
    var box = $('danmaku');
    if (!box) return;
    if (box.children.length > 7) return;   // 控制密度，别把画面刷没了
    var pool = DM_POOL[kind] || DM_POOL.light;
    var el = document.createElement('span');
    el.className = 'dm';
    el.textContent = maskWords(txt || pick(pool));
    el.style.top = (6 + Math.random() * 56) + '%';
    el.style.fontSize = (12 + Math.random() * 4).toFixed(0) + 'px';
    box.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 8200);
  }

  /* ---------------- 相机夜视 ---------------- */
  function toggleNightVision(force) {
    var on = (force === undefined) ? !S.nightVision : !!force;
    S.nightVision = on;
    document.body.classList.toggle('nightvision', on);
    sfx.buzz(0.15);
    if (S.camMode) {
      $('vfInfo').textContent = on ? '夜视中 · 它更容易注意到你 · N 键关闭' : '取景中 · N 键夜视 · 左键快门';
    }
    toast(on ? '夜视开启 · 黑暗里看得清了，但它也看得清你' : '夜视关闭', on ? 'bad' : '');
    dm('nv', on ? '主播开夜视了' : '夜视关了');
  }

  /* ---------------- 引擎 ---------------- */
  var renderer, scene, camera, torch, fill, ambLight;
  var clock = null;
  var quality = (typeof isTouch === 'function' && isTouch()) ? 0.72 : 0.85;

  function initEngine() {
    renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1) * (isTouch() ? 0.72 : 0.85));
    renderer.setSize(window.innerWidth, window.innerHeight);
    $('app').appendChild(renderer.domElement);

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x03040a);
    scene.fog = new THREE.FogExp2(0x05070c, 0.055);

    camera = new THREE.PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.04, 70);

    var amb = new THREE.AmbientLight(0x3d5068, 1.0);
    scene.add(amb);
    ambLight = amb;

    torch = new THREE.SpotLight(0xfff0cc, 1.55, 20, Math.PI / 7.2, 0.62, 1.35);
    torch.position.set(0, 0, 0.05);
    torch.target.position.set(0, 0, -1);
    camera.add(torch);
    camera.add(torch.target);

    // 近身补光，避免手电照不到的地方纯黑
    fill = new THREE.PointLight(0x93aecd, 0.26, 5.5, 1.2);
    fill.position.set(0, -0.05, 0.1);
    camera.add(fill);

    scene.add(camera);

    window.addEventListener('resize', onResize);
    clock = { last: performance.now() };
  }

  function onResize() {
    if (!renderer) return;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  }

  /* ---------------- 抽签 ---------------- */
  /* seeded 随机（每日挑战用） */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function dailySeed() {
    var d = new Date();
    return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
  }
  function dailyTag() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  function rollRun() {
    // 支持 ?map=m3&bg=b4 固定本局（调试 / 自选），?debug=1 显示输入状态，?daily=1 今日委托
    var q = new URLSearchParams(location.search);
    S.debug = q.has('debug');
    S.daily = q.get('daily') === '1';
    var wantMap = q.get('map'), wantBg = q.get('bg');
    // 每日挑战：无 ?bg/ ?map 时用日期种子固定本局
    var rng = (S.daily && !wantBg && !wantMap) ? mulberry32(dailySeed()) : null;
    var _pick = function (arr) { return rng ? arr[Math.floor(rng() * arr.length)] : pick(arr); };
    // 先定背景，再从「这个故事允许的户型池」里抽（不同故事不共用户型）
    S.bg = XZ.BGS.filter(function (b) { return b.id === wantBg; })[0] || _pick(XZ.BGS);
    var pool = XZ.MAPS.filter(function (m) {
      return !S.bg.maps || S.bg.maps.indexOf(m.id) >= 0;
    });
    if (!pool.length) pool = XZ.MAPS;
    S.map = XZ.MAPS.filter(function (m) { return m.id === wantMap; })[0] || _pick(pool);
    S.grid = XZ.makeGrid(S.map);
    window.__xz = S;   // 调试用：简报页也能读到状态
    try { S.diff = localStorage.getItem('xz_diff') || 'normal'; } catch (e) { S.diff = 'normal'; }
    if (!CFG.DIFF[S.diff]) S.diff = 'normal';
    S.day = 1; S.t = 0; S.bonus = 0; S.fear = 0;
    try { S.streamer = localStorage.getItem('xz_streamer') === '1'; } catch (e) { S.streamer = false; }
    S.totalTasks = 0; S.photos = []; S.cameras = {}; S.cooked = false;
    S.power = false; S.tvOn = false; S.pcOn = false;
    S.over = false; S.deadReason = '';
    S.policeCalled = false; S.policeAcc = 0; S.helpT = 0; S.dying = 0;
    S.encStage = 0; S.encT = 20;
    S.debugMode = false; S.fly = false;
    if (S.bg.special === 'debug') S.debugMode = true;
    rollDayTasks();
  }

  function rollDayTasks() {
    var pool = XZ.TASKS.filter(function (t) { return t.per === 'day'; }).map(function (t) { return t.id; });
    // 洗牌取 4 个
    for (var i = pool.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
    }
    S.today = pool.slice(0, 4);
    S.tasks = {};
    S.shotToday = {};
    S.doneToday = 0;
    S.toiletAcc = 0; S.phoneAcc = 0;
    S.cooked = false;
  }

  /* ---------------- 简报 ---------------- */
  function renderIntro() {
    var m = S.map, bg = S.bg, g = S.grid;
    var areas = XZ.areasOf(m);

    $('caseNo').textContent = ('0000' + Math.floor(Math.random() * 9999)).slice(-4);
    $('planArea').textContent = m.w + ' × ' + m.h + ' 格 · ' + areas.length + ' 个区域';
    $('planWrap').innerHTML = XZ.planSVG(m, g, { triggers: bg.triggers });
    $('bgLevel').textContent = '难度 ' + bg.level + ' · ' + bg.levelTag;

    // 图例
    var leg = [['#5c4634', '走廊'], ['#7a5a3c', '客厅'], ['#6a4c34', '主卧'], ['#5e4430', '次卧'],
    ['#6c6c70', '厨房'], ['#767680', '厕所'], ['#4f4a44', '储物'], ['#62452e', '书房'],
    ['#4a4552', '电竞'], ['#56565c', '阳台']];
    $('planLegend').innerHTML = leg.map(function (x) {
      return '<span><i style="background:' + x[0] + '"></i>' + x[1] + '</span>';
    }).join('');

    $('houseCard').innerHTML =
      '<div class="hc-name">' + m.name + '</div>' +
      '<div class="hc-addr">' + m.addr + ' · 建成年份 ' + m.year + ' · 约 ' + m.area + ' ㎡</div>' +
      '<div class="hc-desc">' + maskWords(m.desc) + '</div>';

    var NAME_RE = /张冯|王艳芳|郑德尘|周家六口|周氏逢|周夏富|周戴皋|周富贵|周腊莺|周凯丹|李桂芝|孙野|陈默|老周|何小军|苏晚晴|罗春梅|沈青山|方玉茹|顾兰/g;
    var story = bg.story.map(function (p, i) {
      return '<p>' + maskWords(p).replace(NAME_RE, function (k) {
        return '<span class="ghost-name">' + k + '</span>';
      }) + '</p>';
    }).join('');
    story += '<p class="warn">' + maskWords('死亡时间：' + bg.died + '　死因：' + bg.cause +
      (bg.triggers.length ? '　灵异触发点：' + bg.triggers.map(function (r) {
        var rm = m.rooms.filter(function (q) { return q.id === r; })[0];
        return rm ? (XZ.ROOM[rm.type] || {}).name : r;
      }).join(' / ') : '　灵异触发点：无记录')) + '</p>';
    story += '<p style="color:#d9b676">' + bg.title + '</p>';
    $('bgStory').innerHTML = story;

    $('introTasks').innerHTML = XZ.TASKS.map(function (t) {
      return '<li><b>' + t.icon + '</b><span>' + t.name + ' — <span style="color:#7d8792">' + t.desc + '</span></span></li>';
    }).join('');

    $('introItems').innerHTML = XZ.ITEMS.map(function (it) {
      return '<li><b>' + (it.key || '·') + '</b><span>' + it.name + ' — <span>' + it.desc + '</span></span></li>';
    }).join('');
  }

  /* ---------------- 开局 ---------------- */
  function startRun() {
    sfx.init();
    sfx.drone(true, 0.05);

    $('app').innerHTML = '';
    initEngine();

    var house = XZ.buildHouse(scene, S.map, S.grid, { maxLight: CFG.MAXLIGHT });
    S.house = house;
    clearNPCs();

    S.hasTV = house.interact.some(function (i) { return i.kind === 'tv'; });
    S.hasPC = house.interact.some(function (i) { return i.kind === 'pc'; });
    dexMark('bgs', S.bg.id);
    // 音效/环境音量与底噪
    try {
      var v0 = parseFloat(localStorage.getItem('xz_vol') || '1');
      var a0 = parseFloat(localStorage.getItem('xz_amb') || '0.55');
      if (!isNaN(v0)) sfx.setVol(v0);
      if (!isNaN(a0)) sfx.setAmbVol(a0);
      var vr = $('volRange'), ar = $('ambRange');
      if (vr && !isNaN(v0)) vr.value = v0;
      if (ar && !isNaN(a0)) ar.value = a0;
    } catch (e) { }
    sfx.amb(true);

    // 限流点光源：只保留面积最大的 N 个
    limitLights(house);

    // 出生点
    var off = house.off;
    S.pos.set(S.map.spawn.x + 0.5 + off.x, CFG.EYE, S.map.spawn.y + 0.5 + off.z);
    S.yaw = 0; S.pitch = 0;                 // 朝 -Z（走廊深处）
    S.room = roomIdAt(S.pos.x, S.pos.z);

    // 厨房刀（b3 的死亡陷阱）——挂在灶台旁边
    var kit = S.map.rooms.filter(function (r) { return r.type === 'kitchen'; })[0];
    if (kit) {
      var R = kit;
      var kx = R.x + R.w * 0.5 + off.x, kz = R.y + 0.25 + off.z;
      var kmat = new THREE.MeshBasicMaterial({ color: 0x9aa0a6 });
      var knife = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.05, 0.07), kmat);
      knife.position.set(kx, 0.92, kz);
      knife.rotation.y = 0.6;
      scene.add(knife);
      house.interact.push({ kind: 'knife', room: kit, pos: new THREE.Vector3(kx, 0.92, kz), mesh: knife });
    }

    $('intro').classList.add('hidden');
    $('hud').classList.remove('hidden');
    $('loading').classList.add('hidden');

    S.run = true; S.started = true; S.nightStart = performance.now();
    window.__xz = S;   // 调试用：控制台可看状态
    renderHotbar();
    renderTasks();
    updateHUD();
    bindControls();
    if (isTouch()) $('touchUI').classList.remove('hidden');

    subtitle('屋子里比外面冷。你打开手电筒，光柱里的灰尘几乎不动。', 6);
    requestLock();
    loop();
  }

  var LIGHT_PRIORITY = ['hall', 'living', 'kitchen', 'master', 'second', 'study', 'esports', 'toilet', 'storage', 'balcony'];

  function limitLights(house) {
    var list = house.lights;
    if (list.length <= CFG.MAXLIGHT) { list.forEach(function (l) { l.hasLight = true; }); return; }
    var sorted = list.slice().sort(function (a, b) {
      return LIGHT_PRIORITY.indexOf(a.room.type) - LIGHT_PRIORITY.indexOf(b.room.type);
    });
    var keep = {};
    sorted.slice(0, CFG.MAXLIGHT).forEach(function (l) { keep[l.room.id] = 1; });
    list.forEach(function (l) {
      l.hasLight = !!keep[l.room.id];
      if (!l.hasLight) scene.remove(l.light);
    });
  }

  /* ---------------- 碰撞 ---------------- */
  function cellBlocked(x, z) {
    var off = S.house.off, g = S.grid;
    var gx = Math.floor(x - off.x), gz = Math.floor(z - off.z);
    if (gx < 0 || gz < 0 || gx >= g.W || gz >= g.H) return true;
    var idx = gz * g.W + gx;
    if (!g.cells[idx]) return true;
    return !!S.house.blockers[idx];
  }
  function canStand(x, z) {
    var r = CFG.RADIUS;
    if (cellBlocked(x, z)) {
      // 已被卡住 → 允许移动脱困
      return !cellBlocked(S.pos.x, S.pos.z) ? false : true;
    }
    return !cellBlocked(x - r, z - r) && !cellBlocked(x + r, z - r) &&
      !cellBlocked(x - r, z + r) && !cellBlocked(x + r, z + r);
  }
  function roomIdAt(x, z) {
    if (!S.house) return null;
    var off = S.house.off;
    return S.grid.roomIdAt(x - off.x, z - off.z);
  }
  function roomOf(id) {
    return S.map.rooms.filter(function (r) { return r.id === id; })[0] || null;
  }
  function roomName(id) {
    var r = roomOf(id);
    if (!r) return '走廊';
    return r.name || (XZ.ROOM[r.type] || {}).name || '房间';
  }
  function roomCenter(id) {
    var r = roomOf(id); if (!r) return null;
    var off = S.house.off;
    return new THREE.Vector3(r.x + r.w / 2 + off.x, 0, r.y + r.h / 2 + off.z);
  }

  /* ---------------- 鬼影寻路：走门，不穿墙 ---------------- */
  var _bfsPrev = null;

  // 把任意坐标吸附到最近的可站立格（玩家可能站在家具里、鬼可能刷在床上）
  function snapCell(x, z, g, off) {
    var cx0 = Math.floor(x - off.x), cz0 = Math.floor(z - off.z);
    function ok(cx, cz) {
      if (cx < 0 || cz < 0 || cx >= g.W || cz >= g.H) return false;
      var i = cz * g.W + cx;
      return !!g.cells[i] && !S.house.blockers[i];
    }
    if (ok(cx0, cz0)) return { x: cx0, z: cz0 };
    for (var r = 1; r <= 3; r++) {
      for (var dz = -r; dz <= r; dz++) {
        for (var dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          if (ok(cx0 + dx, cz0 + dz)) return { x: cx0 + dx, z: cz0 + dz };
        }
      }
    }
    return null;
  }

  function bfsPath(fromX, fromZ, toX, toZ) {
    if (!S.grid || !S.house) return null;
    var g = S.grid, off = S.house.off, W = g.W, H = g.H, N = W * H;
    var a = snapCell(fromX, fromZ, g, off), b = snapCell(toX, toZ, g, off);
    if (!a || !b) return null;
    var sx = a.x, sz = a.z, tx = b.x, tz = b.z;
    var si = sz * W + sx, ti = tz * W + tx;
    if (si === ti) return null;
    if (!_bfsPrev || _bfsPrev.length !== N) _bfsPrev = new Int32Array(N);
    var prev = _bfsPrev;
    prev.fill(-1);
    var q = [si];
    prev[si] = si;
    for (var head = 0; head < q.length; head++) {
      var cur = q[head];
      if (cur === ti) break;
      var cxx = cur % W, czz = (cur - cxx) / W;
      for (var d = 0; d < 4; d++) {
        var nx = cxx + (d === 0 ? 1 : d === 1 ? -1 : 0);
        var nz = czz + (d === 2 ? 1 : d === 3 ? -1 : 0);
        if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue;
        var ni = nz * W + nx;
        if (prev[ni] !== -1) continue;
        if (!g.cells[ni]) continue;                 // 实墙
        if (S.house.blockers[ni]) continue;         // 家具
        prev[ni] = cur;
        q.push(ni);
      }
    }
    if (prev[ti] === -1) return null;
    var path = [], pp = ti, guard = 0;
    while (pp !== si && guard++ < 4000) { path.push(pp); pp = prev[pp]; }
    path.reverse();
    return path;
  }

  /* ---------------- 控制 ---------------- */
  var locked = false, dragging = false, touchMode = false;

  // 只有真的收到 touchstart 才认作触屏（Windows 一体机常报 maxTouchPoints>0，但人是拿鼠标玩的）
  function isTouch() { return touchMode; }

  function requestLock(tries) {
    if (touchMode) return;                    // 触屏模式不要指针锁定
    if (S.dbgOpen) return;                    // 外挂菜单开着时不抢锁（不然 520ms 重试链把锁偷回去）
    tries = tries || 0;
    try {
      if (document.pointerLockElement === renderer.domElement) { locked = true; return; }
      var p = renderer.domElement.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(function () { });
    } catch (e) { }
    // Chrome 在 exitPointerLock 之后约 1 秒内会静默拒绝，隔一会儿补一次
    if (tries < 2) {
      setTimeout(function () {
        if (!locked && S.run && !S.paused && !S.over) requestLock(tries + 1);
      }, 520);
    }
  }

  function lockHint(show) {
    if (show && touchMode) return;            // 触屏不需要鼠标锁定提示
    var h = $('lockHint');
    if (h) h.classList.toggle('hidden', !show);
  }

  function bindControls() {
    document.addEventListener('pointerlockchange', function () {
      locked = document.pointerLockElement === renderer.domElement;
      if (locked) lockHint(false);
      else if (S.run && !S.over && !S.paused) lockHint(true);
    });
    document.addEventListener('pointerlockerror', function () {
      locked = false;
      if (S.run && !S.over && !S.paused) lockHint(true);
    });

    document.addEventListener('mousemove', function (e) {
      if (!S.run || S.over || S.paused) return;
      if (!locked && !dragging) return;
      var mx = e.movementX || 0, my = e.movementY || 0;
      // 刚锁上指针时 movement 偶尔会蹦出几百上千，直接夹住，免得视角被甩飞
      if (mx > 160) mx = 160; else if (mx < -160) mx = -160;
      if (my > 160) my = 160; else if (my < -160) my = -160;
      var k = 0.0022 * S.sens;
      S.yaw -= mx * k;
      S.pitch = clamp(S.pitch - my * k, -1.35, 1.35);
    });

    renderer.domElement.addEventListener('mousedown', function (e) {
      if (!S.run || S.over || S.paused) return;
      if (e.button === 2) { if (S.camMode) toggleCam(false); return; }
      if (e.button !== 0) return;
      dragging = true;                       // 拿不到指针锁定时，按住左键拖动照样能转视角
      if (!locked) requestLock();
      if (S.camMode) takePhoto();
    });
    document.addEventListener('mouseup', function () { dragging = false; });
    renderer.domElement.addEventListener('mouseleave', function () { dragging = false; });
    document.addEventListener('contextmenu', function (e) {
      if (S.run) e.preventDefault();
    });

    document.addEventListener('keydown', function (e) {
      if (!S.run) return;
      var k = e.key.toLowerCase();
      S.keys[k] = true;
      if (k === 'escape') {
        e.preventDefault();
        if (!$('panel').classList.contains('hidden')) { closePanel(); return; }
        if (S.over || S.nightEnding) return;
        setPause(!S.paused);
        return;
      }
      if (e.shiftKey && k === 'c') { e.preventDefault(); toggleDebug(); return; }
      if (S.over || S.paused) return;
      if (S.debugMode) {
        if (k === 'g') { e.preventDefault(); debugSummon(); return; }
        if (k === 'v') { e.preventDefault(); S.fly = !S.fly; toast(S.fly ? '飞天：开（W/S 上下，穿墙）' : '飞天：关'); return; }
        if (k === 't') {
          e.preventDefault();
          S.today.slice().forEach(function (id) { if (!S.tasks[id]) complete(id); });
          return;
        }
        if (k === 'n') { e.preventDefault(); S.bonus += 1; toast('时间条 +1'); return; }
        if (k === 'b') { e.preventDefault(); S.fear = 0; toast('恐惧清零'); return; }
        if (k === 'm') { e.preventDefault(); endNight(true); return; }
      }
      if (k === 'e') { e.preventDefault(); doInteract(); }
      else if (k === 'f') { e.preventDefault(); toggleTorch(); }
      else if (k === 'c') { e.preventDefault(); toggleCam(); }
      else if (k === 'n' && S.camMode) { e.preventDefault(); toggleNightVision(); }
      else if (k === 'h') { e.preventDefault(); openManual(); }
      else if (k === 'q') { e.preventDefault(); openPhone(); }
      else if (k === 'p') { e.preventDefault(); openAlbum(); }
      else if (k === '1') useAmulet();
      else if (k === '2') useSalt();
      else if (k === '3') useMedkit();
    });
    document.addEventListener('keyup', function (e) { S.keys[e.key.toLowerCase()] = false; });
    window.addEventListener('blur', function () { S.keys = {}; dragging = false; });

    // 摇杆监听常驻（对鼠标用户不触发），第一次真触屏只负责切模式 + 亮界面
    bindTouch();
    window.addEventListener('touchstart', function onFirstTouch() {
      window.removeEventListener('touchstart', onFirstTouch);
      touchMode = true;
      lockHint(false);
      if (document.exitPointerLock) document.exitPointerLock();
      if (S.run) {
        $('touchUI').classList.remove('hidden');
        document.body.classList.add('touchmode');
        lockHint(false);
      }
    }, { passive: true });

    // 按钮
    $('muteBtn').addEventListener('click', function () {
      var m = !sfx.isMuted(); sfx.mute(m);
      $('muteBtn').textContent = m ? '✕' : '♪';
      $('muteBtn').style.color = m ? '#5b656f' : '';
    });
    $('resumeBtn').addEventListener('click', function () { setPause(false); requestLock(); });
    $('manualBtn2').addEventListener('click', function () { setPause(false); openManual(); });
    $('dexBtn2').addEventListener('click', function () { openDex(); });
    $('quitBtn').addEventListener('click', function () { endRun('quit'); });
    $('panelClose').addEventListener('click', closePanel);
    $('againBtn').addEventListener('click', function () { location.reload(); });
    $('sleepNext').addEventListener('click', onSleepNext);
    $('shareBtn').addEventListener('click', drawShareCard);
    $('sensRange').addEventListener('input', function (e) { S.sens = parseFloat(e.target.value) || 1; });
    $('volRange').addEventListener('input', function (e) {
      var v = parseFloat(e.target.value) || 1;
      sfx.setVol(v);
      try { localStorage.setItem('xz_vol', String(v)); } catch (er) { }
    });
    $('ambRange').addEventListener('input', function (e) {
      var v = parseFloat(e.target.value) || 0.55;
      sfx.setAmbVol(v);
      try { localStorage.setItem('xz_amb', String(v)); } catch (er) { }
    });

    // 手机 UI（App 网格 / 报警长按 / 收起条）
    bindPhoneUI();
    // 音量滑条初始值
    var vr0 = $('volRange'), ar0 = $('ambRange');
    try {
      var v0 = parseFloat(localStorage.getItem('xz_vol') || '1');
      var a0 = parseFloat(localStorage.getItem('xz_amb') || '0.55');
      if (!isNaN(v0) && vr0) vr0.value = v0;
      if (!isNaN(a0) && ar0) ar0.value = a0;
    } catch (e) { }
  }

  /* ---------------- 触控：左摇杆移动 / 右摇杆视角 ---------------- */
  function bindTouch() {
    if (S.touchBound) return;
    S.touchBound = true;

    var elL = $('stickL'), elR = $('stickR');
    var knobL = elL.querySelector('.knob'), knobR = elR.querySelector('.knob');
    var CAP = 46;                       // 摇杆最大位移（px）
    var mv = { x: 0, y: 0 };            // 左摇杆 → 移动
    var lk = { x: 0, y: 0 };            // 右摇杆 → 视角
    var idL = null, idR = null;
    var baseL = null, baseR = null;

    function center(el) {
      var r = el.getBoundingClientRect();
      if (r.width > 2) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      // 还没亮界面时 rect 全是 0：按 CSS 常量推算（底边 86 + 126 见方的圆盘）
      var w = 126, b = 86;
      return {
        x: el.id === 'stickL' ? 20 + w / 2 : window.innerWidth - 20 - w / 2,
        y: window.innerHeight - b - w / 2
      };
    }
    function setKnob(el, knob, dx, dy) {
      var d = Math.hypot(dx, dy);
      var k = d > CAP ? CAP / d : 1;
      knob.style.transform = 'translate(' + (dx * k) + 'px,' + (dy * k) + 'px)';
    }
    function norm(dx, dy) {
      var x = clamp(dx / CAP, -1, 1), y = clamp(dy / CAP, -1, 1);
      // 小死区，防手指抖动
      if (Math.hypot(x, y) < 0.16) return { x: 0, y: 0 };
      return { x: x, y: y };
    }

    function onStart(e) {
      for (var i = 0; i < e.changedTouches.length; i++) {
        var t = e.changedTouches[i];
        // 落到按钮上的触摸不归摇杆管
        if (t.target && t.target.closest && t.target.closest('#touchBtns')) continue;
        if (t.clientX < window.innerWidth * 0.5) {
          if (idL !== null) continue;
          idL = t.identifier;
          baseL = center(elL);
          elL.classList.add('active');
          var a = norm(t.clientX - baseL.x, t.clientY - baseL.y);
          mv.x = a.x; mv.y = a.y;
          setKnob(elL, knobL, t.clientX - baseL.x, t.clientY - baseL.y);
        } else {
          if (idR !== null) continue;
          idR = t.identifier;
          baseR = center(elR);
          elR.classList.add('active');
          var b = norm(t.clientX - baseR.x, t.clientY - baseR.y);
          lk.x = b.x; lk.y = b.y;
          setKnob(elR, knobR, t.clientX - baseR.x, t.clientY - baseR.y);
        }
      }
      e.preventDefault();
    }

    function onMove(e) {
      for (var i = 0; i < e.changedTouches.length; i++) {
        var t = e.changedTouches[i];
        if (t.identifier === idL && baseL) {
          var dx = t.clientX - baseL.x, dy = t.clientY - baseL.y;
          var a = norm(dx, dy);
          mv.x = a.x; mv.y = a.y;
          setKnob(elL, knobL, dx, dy);
        } else if (t.identifier === idR && baseR) {
          var dx2 = t.clientX - baseR.x, dy2 = t.clientY - baseR.y;
          var b = norm(dx2, dy2);
          lk.x = b.x; lk.y = b.y;
          setKnob(elR, knobR, dx2, dy2);
        }
      }
      e.preventDefault();
    }

    function onEnd(e) {
      for (var i = 0; i < e.changedTouches.length; i++) {
        var t = e.changedTouches[i];
        if (t.identifier === idL) {
          idL = null; mv.x = 0; mv.y = 0;
          knobL.style.transform = ''; elL.classList.remove('active');
        }
        if (t.identifier === idR) {
          idR = null; lk.x = 0; lk.y = 0;
          knobR.style.transform = ''; elR.classList.remove('active');
        }
      }
    }

    var cv = renderer.domElement;
    cv.addEventListener('touchstart', onStart, { passive: false });
    cv.addEventListener('touchmove', onMove, { passive: false });
    cv.addEventListener('touchend', onEnd);
    cv.addEventListener('touchcancel', onEnd);
    S.touchMove = mv;
    S.touchLook = lk;

    $('touchBtns').addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b || !S.run || S.over || S.paused) return;
      var a = b.getAttribute('data-act');
      if (a === 'E') doInteract();
      else if (a === 'F') toggleTorch();
      else if (a === 'C') toggleCam();
      else if (a === 'H') openManual();
      else if (a === 'Q') openPhone();
    });
  }

  /* ---------------- 主循环 ---------------- */
  function loop() {
    if (!S.run) return;
    requestAnimationFrame(loop);
    var now = performance.now();
    var dt = Math.min(0.05, (now - clock.last) / 1000);
    clock.last = now;

    if (S.paused || S.over) { render(); return; }

    // 死亡镜头：镜头被强行转向它，抖一下，再进结算
    if (S.dying > 0) {
      S.dying -= dt;
      var gp = S.ghost && S.ghost.group.visible ? S.ghost.group.position : null;
      if (gp) {
        var want = Math.atan2(-(gp.x - S.pos.x), -(gp.z - S.pos.z));
        var d = want - S.yaw;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        S.yaw += d * Math.min(1, dt * 7);
        S.pitch += (-0.02 - S.pitch) * Math.min(1, dt * 5);
      }
      S.roll = Math.sin(performance.now() / 45) * 0.05 * Math.min(1, S.dying / 0.5);
      S.fear = Math.min(100, S.fear + dt * 70);
      render();
      if (S.dying <= 0) { S.roll = 0; endRun('dead'); }
      return;
    }

    // 梦魇追逐：时间/任务/普通事件全部冻结，只有你、鬼、和一扇门
    if (S.nightmare) {
      updatePlayer(dt);
      updateFear(dt * 0.5);
      updateGhost(dt);
      S.nmT -= dt;
      var spc = S.map.spawn;
      var doorX = spc.x + S.house.off.x, doorZ = spc.y + S.house.off.z;
      var dDoor = Math.hypot(S.pos.x - doorX, S.pos.z - doorZ);
      // 开场 1.6 秒内不判门口（鬼还没现身，站在门边不该秒醒）
      if ((S.nmT <= 0 || dDoor < 2.4) && S.nmT < CFG.NIGHTMARE_TIME - 1.6) {
        if (S.ghost) S.ghost.group.visible = false;
        S.paused = true;
        wakeFromNightmare(false);
        return;
      }
      render();
      S.uiT = (S.uiT || 0) + dt;
      if (S.uiT > 0.16) { S.uiT = 0; updateHUD(); }
      return;
    }

    updatePlayer(dt);
    updateTime(dt);
    updateFear(dt);
    updateEvents(dt);
    updateGhost(dt);
    updateNPCs(dt);
    updatePrompt();
    updateRoomTag(dt);
    adaptive(dt);

    updateDawn(dt);

    render();
    S.uiT = (S.uiT || 0) + dt;
    if (S.uiT > 0.16) { S.uiT = 0; updateHUD(); }
  }

  function render() {
    if (!renderer) return;
    camera.position.copy(S.pos);
    camera.rotation.set(0, 0, 0);
    camera.rotateY(S.yaw);
    camera.rotateX(S.pitch);
    if (S.roll) camera.rotateZ(S.roll);
    renderer.render(scene, camera);
  }

  function adaptive(dt) {
    S.fpsAcc = (S.fpsAcc || 0) + dt;
    S.fpsN = (S.fpsN || 0) + 1;
    if (S.fpsAcc > 3) {
      var fps = S.fpsN / S.fpsAcc;
      S.fpsAcc = 0; S.fpsN = 0;
      var base = Math.min(window.devicePixelRatio || 1, 1);
      S.fpsShown = fps.toFixed(0);
      if (fps < 38 && quality > 0.48) { quality = Math.max(0.48, quality - 0.14); renderer.setPixelRatio(base * quality); }
      else if (fps > 58 && quality < 1) { quality = Math.min(1, quality + 0.05); renderer.setPixelRatio(base * quality); }
    }
  }

  /* ---------------- 清晨渐变：第二天后半段，天开始亮 ---------------- */
  var DAWN_SKY = null, DAWN_FOG = null, NIGHT_SKY = null, NIGHT_FOG = null;
  function updateDawn(dt) {
    if (!scene || S.day < CFG.DAYS || S.debugMode || S.nightmare) return;
    if (!DAWN_SKY) {
      DAWN_SKY = new THREE.Color(0x9fb4d8); DAWN_FOG = new THREE.Color(0x8fa3c4);
      NIGHT_SKY = new THREE.Color(0x03040a); NIGHT_FOG = new THREE.Color(0x05070c);
    }
    var progress = barsUsed() / CFG.BARS;
    var t = clamp((progress - 0.45) / 0.5, 0, 1);   // 最后一个时间条过半后开始亮
    if (t <= 0 && !S.dawnT) return;
    S.dawnT = t;
    S.dawnAcc = (S.dawnAcc || 0) + dt;
    if (S.dawnAcc < 0.3 && t < 1) return;
    S.dawnAcc = 0;
    scene.background.copy(NIGHT_SKY).lerp(DAWN_SKY, t * 0.82);
    scene.fog.color.copy(NIGHT_FOG).lerp(DAWN_FOG, t * 0.85);
    scene.fog.density = 0.055 - t * 0.02;
    if (ambLight) {
      ambLight.intensity = 1.0 + t * 1.5;
      ambLight.color.setHex(0x3d5068).lerp(new THREE.Color(0xd8c9a8), t);
    }
    // 晨光下灯光存在感变弱
    S.house.lights.forEach(function (L) {
      if (L.hasLight && L.on) L.light.intensity = 0.85 * (1 - t * 0.45);
    });
  }

  /* ---------------- 玩家 ---------------- */
  function updatePlayer(dt) {
    if (S.freeze > 0) { S.freeze -= dt; return; }

    var fwd = 0, side = 0;
    if (S.keys['w'] || S.keys['arrowup']) fwd += 1;
    if (S.keys['s'] || S.keys['arrowdown']) fwd -= 1;
    if (S.keys['a']) side -= 1;
    if (S.keys['d']) side += 1;

    if (S.touchMove) { fwd += -S.touchMove.y; side += S.touchMove.x; }
    // 右摇杆：偏多少转多少（rad/s），和鼠标是两套互不干扰的输入
    if (S.touchLook && (S.touchLook.x || S.touchLook.y)) {
      var lr = 2.0 * S.sens * dt;
      S.yaw -= S.touchLook.x * lr;
      S.pitch = clamp(S.pitch - S.touchLook.y * lr, -1.35, 1.35);
    }
    // 方向键兜底：鼠标彻底失灵也能转身
    if (S.keys['arrowleft']) S.yaw += 2.2 * dt;
    if (S.keys['arrowright']) S.yaw -= 2.2 * dt;

    var run = (S.keys['shift'] || S.keys['shiftleft']) ? 1 : 0;
    var sp = (run ? CFG.RUN : CFG.WALK) * dt;

    // 调试飞天：沿视线自由移动，不做碰撞
    if (S.fly) {
      var cy2 = Math.cos(S.yaw), sy2 = Math.sin(S.yaw);
      var cp2 = Math.cos(S.pitch), sp2 = Math.sin(S.pitch);
      var spd = (run ? CFG.RUN : CFG.WALK) * 2.0 * dt;
      var vy = 0;
      if (S.keys[' ']) vy += 1;              // 空格上升
      if (S.keys['control']) vy -= 1;        // Ctrl 下降
      S.pos.x += (-sy2 * cp2 * fwd + cy2 * side) * spd;
      S.pos.y += (sp2 * fwd + vy) * spd;
      S.pos.z += (-cy2 * cp2 * fwd - sy2 * side) * spd;
      S.pos.y = clamp(S.pos.y, 0.35, 9);
      return;
    }

    if (fwd || side) {
      var L = Math.hypot(fwd, side) || 1;
      fwd /= L; side /= L;
      var sinY = Math.sin(S.yaw), cosY = Math.cos(S.yaw);
      // 相机朝 -Z；yaw 顺时针为正
      var dx = (-sinY * fwd + cosY * side) * sp;
      var dz = (-cosY * fwd - sinY * side) * sp;

      var nx = S.pos.x + dx, nz = S.pos.z + dz;
      if (canStand(nx, S.pos.z)) S.pos.x = nx;
      if (canStand(S.pos.x, nz)) S.pos.z = nz;

      // 头部轻微晃动
      S.bob = (S.bob || 0) + dt * (run ? 13 : 9);
      S.pos.y = CFG.EYE + Math.sin(S.bob) * 0.022;
      if (Math.sin(S.bob) > 0.985) sfx.step();
    } else {
      S.pos.y += (CFG.EYE - S.pos.y) * Math.min(1, dt * 6);
    }
  }

  /* ---------------- 时间 ---------------- */
  function barsUsed() {
    return Math.floor(S.t / (CFG.MIN_PER_BAR * CFG.SEC_PER_MIN)) + S.bonus;
  }
  function gameMin() { return CFG.START_CLOCK + S.t / CFG.SEC_PER_MIN; }
  function clockText() {
    var m = Math.floor(gameMin()) % 1440;
    var h = Math.floor(m / 60), mm = m % 60;
    return (h < 10 ? '0' : '') + h + ':' + (mm < 10 ? '0' : '') + mm;
  }

  function updateTime(dt) {
    var tsc = (CFG.DIFF[S.diff] || CFG.DIFF.normal).timeScale;
    S.t += dt * tsc;

    // 厕所任务计时（游戏分钟）
    var rid = roomIdAt(S.pos.x, S.pos.z);
    if (rid && roomOf(rid) && roomOf(rid).type === 'toilet' && hasTask('toilet')) {
      S.toiletAcc += dt / CFG.SEC_PER_MIN;
    }
    // 客厅玩手机
    if (S.phoneOpen && rid && roomOf(rid) && roomOf(rid).type === 'living' && hasTask('phone')) {
      S.phoneAcc += dt / CFG.SEC_PER_MIN;
    }

    specialTick(dt);
    checkTasks();

    if (barsUsed() >= CFG.BARS && !S.debugMode) endNight(false);
  }

  /* ---------------- 恐惧 ---------------- */
  function updateFear(dt) {
    if (S.immune > 0) S.immune -= dt;
    if (S.safe > 0) S.safe -= dt;

    var lit = S.power;
    var gain = lit ? CFG.FEAR_LIT : CFG.FEAR_DARK;
    if (S.torch) gain *= 0.72;
    gain *= (CFG.DIFF[S.diff] || CFG.DIFF.normal).fearMul;
    S.fear = clamp(S.fear + gain * dt, 0, 100);
    if (S.fear > S.fearMax) S.fearMax = S.fear;
    // 环境底噪随恐惧渗入
    sfx.ambLevel(S.fear / 100);

    if (S.fear >= 100 && !S.over) {
      S.fear = 45;
      S.bonus += 1;
      toast('你眼前一黑 —— 损失一个时间条', 'bad');
      sfx.thump(2);
      flashScreen(0.9);
    }

    // 心跳
    S.hb = (S.hb || 0) - dt;
    if (S.fear > 55 && S.hb <= 0) {
      sfx.heart(S.fear / 100);
      S.hb = 1.5 - S.fear / 130;
    }

    // 滤镜（按整数变化才写 DOM）
    var fi = Math.round(S.fear);
    if (fi !== S.fearDraw) {
      S.fearDraw = fi;
      var v = $('vignette');
      if (v) v.style.opacity = (0.55 + fi / 100 * 0.45).toFixed(3);
      $('fearBar').style.width = fi + '%';
      $('fearTxt').textContent = fi;
    }
  }

  /* ---------------- 附身 ---------------- */
  function possess(kind) {
    if (S.possess > 0) return;
    S.possess = 3.6;
    S.possessKind = kind;
    S.freeze = 3.6;
    S.camMode = false;
    $('viewfinder').classList.add('hidden');
    $('crosshair').classList.remove('hidden');
    sfx.sting();
    sfx.tinnitus(2.4);
    flashScreen(0.5);
    subtitle(kind === 'pc'
      ? '……你的手自己动了。屏幕上在跑跳伞动画，键盘声不是你的节奏。'
      : '刀柄上有别人的手印。你的手正握着它。', 3.4);
  }

  /* ---------------- 灵异事件 ---------------- */
  function updateEvents(dt) {
    if (S.possess > 0) {
      S.possess -= dt;
      S.roll = Math.sin(performance.now() / 50) * 0.05 * Math.min(1, S.possess / 1.2);
      if (S.possess <= 0) {
        S.roll = 0;
        S.fear = clamp(S.fear + 26, 0, 100);
        subtitle(S.possessKind === 'pc'
          ? '……你什么时候打开的这个游戏？屏幕上还剩一局没打完。'
          : '你回过神，手已经在半空了。刀不见了。', 4.5);
        flashScreen(0.5);
        S.possessKind = '';
      }
      return;
    }
    S.roll = 0;

    if (S.freeze > 0) return;

    // 环境音
    S.evT -= dt;
    if (S.evT <= 0) {
      S.evT = rnd(9, 20);
      ambientSFX();
    }

    //  haunt 事件（难度系数 + 夜视惩罚：开着夜视它来得更勤）
    S.hauntT -= dt;
    if (S.hauntT <= 0) {
      var gapR = {
        '轻': [55, 80], '轻中': [46, 66], '中': [38, 56], '中高': [34, 48],
        '高': [34, 50], '噩梦': [30, 44], '复仇': [26, 38], '特殊': [50, 74], 'DEBUG': [1e9, 1e9]
      }[S.bg.level] || [50, 70];
      var hm = (CFG.DIFF[S.diff] || CFG.DIFF.normal).hauntMul * (S.nightVision ? 0.72 : 1);
      S.hauntT = rnd(gapR[0], gapR[1]) * hm;
      haunt();
    }
  }

  function ambientSFX() {
    var r = Math.random();
    if (r < 0.3) sfx.creak();
    else if (r < 0.5) sfx.drip();
    else if (r < 0.7) sfx.step();
    else if (r < 0.86) sfx.thump(0.5);
    else sfx.whisper(1.4);
  }

  function haunt() {
    var bg = S.bg;
    var fams = bg.families || [];
    if (!fams.length) return;
    // 报警之后，复仇线的鬼不再追人
    var pool = fams.filter(function (f) { return !(S.policeCalled && f === 'chase'); });
    if (!pool.length) return;
    var fam = pick(pool);
    var here = roomIdAt(S.pos.x, S.pos.z);
    var inTrig = here && bg.triggers.indexOf(here) >= 0;
    var gt = bg.ghostType || '';
    // 突脸鬼有出场冷却，别连环跳脸
    if (gt && (S.ghostCool[gt] || 0) > performance.now()) { S.hauntT = 14; return; }

    if (fam === 'light') {
      if (gt === 'spad') {
        // 攀爬鬼：不伤人，只是它在
        spawnSpectre(bg, { mode: 'crawl', dur: 16 });
        sfx.creak();
        subtitle(pick([
          '天花板上有东西在缓慢爬行。它在避开你手电的光。',
          '有人贴着墙往高处爬。很慢，很安静，没有敌意。',
          '它趴在天花板角落里。你看它，它就把头转开。'
        ]), 4.5);
        S.fear += 5;
        dm('light');
      } else if (here === bg.deathRoom) {
        sfx.creak();
        spawnSpectre(bg, { mode: 'stare', dur: 6 });
        subtitle('主卧门口站着一个人。他没有动，也没有看你。', 4.5);
        S.fear += 9;
        dm('light');
      } else {
        sfx.thump(0.7);
        var defLines = [
          '收音机的旋钮自己转了半格，然后又转回去。',
          '有人在隔壁慢慢走动，脚步很轻，像怕吵醒谁。',
          '墙里传来一声很长的叹息。',
          '走廊尽头有个影子——你把手电转过去，那儿只有一块掉下来的墙皮。',
          '有人在你身后清了清嗓子。你回头，没有人。'
        ];
        subtitle(pick(defLines.concat(bg.whispers || [])), 4);
        S.fear += 5;
        dm('light');
      }
      return;
    }

    if (fam === 'mid') {
      // 摇晃鬼（外界因素离世）：偶尔现身，摇摇晃晃走过来
      if (gt === 'mead' && Math.random() < 0.42) {
        spawnSpectre(bg, { mode: 'shamble', dur: 1e9 });
        sfx.whisper(1.8);
        subtitle(pick([
          '有个人影在走廊里晃。走得很慢，很歪，像随时会倒。',
          '它拖着脚在走。你数不清它是往这边来，还是只是停不下来。',
          '一个影子靠着墙，慢慢挪。它好像看不见你，又好像只看得见你。'
        ]), 4.5);
        S.fear += 11;
        dm('mid');
        return;
      }
      var roll = Math.random();
      if (!S.safe && roll < 0.28) {
        sfx.thump(1.6); flashScreen(0.28);
        subtitle('有什么东西从床底下抓住了你的脚踝。冰的。', 4);
        S.fear += 17;
        dm('mid');
      } else if (roll < 0.5 && S.power) {
        setPower(false); sfx.breaker();
        toast('配电箱跳闸了', 'bad');
        subtitle('屋子一下子黑了。跳闸的声音是从你身后传来的。', 4);
        S.fear += 11;
        dm('power');
      } else if (roll < 0.7 && S.hasTV) {
        setTV(true, true);
        subtitle('电视自己亮了。画面上是那首歌的 MV，音量开到了最大。', 5);
        S.fear += 13;
        dm('tv');
      } else {
        spawnSpectre(bg, { mode: 'walk', dur: 7 });
        subtitle('浅睡一样的感觉压下来。有个人形从走廊这头走到那头。', 4.5);
        S.fear += 10;
        dm('mid');
      }
      return;
    }

    if (fam === 'high') {
      // 突脸鬼：半透明，蹲点等你踩过去
      if (gt === 'jps' && Math.random() < 0.5) {
        spawnSpectre(bg, { mode: 'lurk', dur: 24 });
        sfx.whisper(1.5);
        subtitle(pick([
          '空气变冷了。有个半透明的影子站在房间深处，几乎融进墙里。',
          '它就在那儿，一动不动，像一层没擦干净的水渍。',
          '有什么东西蹲在房间里。你总觉得它刚才不在那个位置。'
        ]), 4.5);
        S.fear += 10;
        dm('high');
        return;
      }
      if (inTrig && here === 'kitchen') {
        sfx.thump(1.2);
        subtitle('刀架上的刀自己动了一下，刀尖朝着你。', 4);
        S.fear += 12;
        dm('high');
      } else if (inTrig && here === 'esports') {
        if (!S.immune) possess('pc');
        subtitle('电脑屏幕自己亮起来，登录界面在等你。', 4);
        S.fear += 9;
        dm('possess');
      } else {
        spawnSpectre(bg, { mode: 'walk', dur: 6 });
        sfx.creak();
        S.fear += 8;
        dm('high');
      }
      return;
    }

    // chase：噩梦 / 复仇
    // 从「离玩家最近的触发房间」里挑（不在玩家所在房间刷），够压迫又不至于半路就超时
    var cand = bg.triggers.filter(function (r) { return r !== here; })
      .map(function (r) {
        var c = roomCenter(r);
        return { id: r, d: c ? Math.hypot(c.x - S.pos.x, c.z - S.pos.z) : 999 };
      })
      .sort(function (a, b) { return a.d - b.d; });
    var room = cand.length ? cand[Math.random() < 0.6 ? 0 : Math.min(1, cand.length - 1)].id : bg.triggers[0];
    // surprise（复仇鬼）：抓到不杀——晕 3 秒，它自己走开
    var spMode = (gt === 'surprise') ? 'hunt' : 'chase';
    spawnSpectre(bg, { mode: spMode, dur: bg.special === 'revenge' ? 15 : 13, room: room });
    sfx.sting();
    subtitle(bg.special === 'revenge'
      ? '有人在走廊尽头站着。他没有脸，但你能确定他在看你。'
      : '走廊里有六个影子。它们同时转过头来。', 4.5);
    S.fear += bg.special === 'revenge' ? 11 : 9;
    dm(spMode === 'hunt' ? 'hunt' : 'chase');
  }

  /* ---------------- 鬼影 ---------------- */
  function spawnSpectre(bg, opt) {
    if (!S.ghost) {
      var g = new THREE.Group();
      var body = new THREE.Mesh(
        new THREE.CylinderGeometry(0.24, 0.36, 1.42, 9),
        new THREE.MeshBasicMaterial({ color: 0x04050a, transparent: true, opacity: 1 })
      );
      body.position.y = 0.72;
      g.add(body);
      var head = new THREE.Mesh(
        new THREE.SphereGeometry(0.165, 9, 7),
        new THREE.MeshBasicMaterial({ color: 0x04050a, transparent: true, opacity: 1 })
      );
      head.position.y = 1.58;
      g.add(head);
      var eyeMat = new THREE.MeshBasicMaterial({ color: bg.color });
      [-0.062, 0.062].forEach(function (x) {
        var e = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 5), eyeMat);
        e.position.set(x, 1.60, -0.145);
        g.add(e);
      });
      g.visible = false;
      scene.add(g);
      S.ghost = {
        group: g, body: body, head: head, eyeMat: eyeMat, t: 0, mode: '', speed: 0,
        mats: [body.material, head.material], hideT: 0, wobble: Math.random() * 9,
        drift: new THREE.Vector3(1, 0, 0), caught: false
      };
    }

    var G = S.ghost;
    var target = null;
    if (opt.room) target = roomCenter(opt.room);
    if (!target) {
      var c = roomCenter(bg.deathRoom) || roomCenter(S.map.rooms[0].id);
      target = c;
    }
    // 站位稍微偏一点
    G.group.position.set(target.x + rnd(-0.9, 0.9), 0, target.z + rnd(-0.9, 0.9));
    G.mode = opt.mode || 'stare';
    G.t = opt.dur || 6;
    var gm = (CFG.DIFF[S.diff] || CFG.DIFF.normal).ghostMul;
    var base = G.mode === 'chase' ? (bg.ghostSpeed || 1.6)
      : G.mode === 'hunt' ? (bg.ghostSpeed || 1.6)
      : G.mode === 'shamble' ? 0.72
      : G.mode === 'lurk' ? 0.22
      : G.mode === 'crawl' ? 0.3
      : G.mode === 'friend' ? 1.1 : 0.9;
    G.speed = base * gm;
    G.tell = (G.mode === 'chase' || G.mode === 'hunt') ? 1.2 : 0;   // 出场僵直：先亮个相，别贴脸秒杀
    G.path = null;
    G.repath = 0;
    G.caught = false;
    G.hideT = 0;
    G.mats.forEach(function (m) { m.opacity = G.mode === 'lurk' ? 0.42 : 1; m.transparent = G.mode === 'lurk'; });
    G.drift.set(rnd(-1, 1), 0, rnd(-1, 1)).normalize();
    G.eyeMat.color.setHex(bg.color);
    G.group.visible = true;
    G.group.scale.set(1, 1, 1);
    G.group.rotation.y = Math.atan2(-(S.pos.x - G.group.position.x), -(S.pos.z - G.group.position.z));
  }

  /* ---------------- NPC（人类皮肤）：相遇线专用，独立于鬼影槽 ----------------
     关键区别：人是 Lambert 材质，要靠灯光/手电才看得清；鬼是 Basic 黑块+发光眼，黑暗里也在。
     于是「分不清谁是鬼谁是人」变成真的要开手电确认喵。 */
  var NPC_SKINS = {
    azhe: { body: 0x3d6e9e, head: 0xd9b18c, eye: 0x14161a, extra: 'bag' },
    prev: { body: 0x3a4048, head: 0xd9b18c, eye: 0x14161a, extra: 'badge' }
  };
  function spawnNPC(kind, roomId) {
    var sk = NPC_SKINS[kind] || NPC_SKINS.azhe;
    var g = new THREE.Group();
    var body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.34, 1.42, 9),
      new THREE.MeshLambertMaterial({ color: sk.body })
    );
    body.position.y = 0.72;
    g.add(body);
    var head = new THREE.Mesh(
      new THREE.SphereGeometry(0.165, 9, 7),
      new THREE.MeshLambertMaterial({ color: sk.head })
    );
    head.position.y = 1.58;
    g.add(head);
    [-0.062, 0.062].forEach(function (x) {
      var e = new THREE.Mesh(new THREE.SphereGeometry(0.02, 6, 5),
        new THREE.MeshBasicMaterial({ color: sk.eye }));
      e.position.set(x, 1.60, -0.145);
      g.add(e);
    });
    if (sk.extra === 'bag') {          // 阿哲：双肩包（背面 +z）
      var bag = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.44, 0.16),
        new THREE.MeshLambertMaterial({ color: 0x2a4d78 }));
      bag.position.set(0, 1.02, 0.28);
      g.add(bag);
    } else if (sk.extra === 'badge') { // 上一任：胸前工牌
      var bd = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, 0.03),
        new THREE.MeshLambertMaterial({ color: 0xe8e4d8 }));
      bd.position.set(0.09, 1.12, -0.24);
      g.add(bd);
    }
    var c = roomCenter(roomId) || roomCenter('living');
    g.position.set(c.x + rnd(-0.8, 0.8), 0, c.z + rnd(-0.8, 0.8));
    g.rotation.y = Math.atan2(-(S.pos.x - g.position.x), -(S.pos.z - g.position.z));
    scene.add(g);
    if (!S.npcs) S.npcs = [];
    S.npcs.push({ group: g, kind: kind, t: 0 });
    return g;
  }
  function updateNPCs(dt) {
    if (!S.npcs || !S.npcs.length) return;
    for (var i = 0; i < S.npcs.length; i++) {
      var N = S.npcs[i];
      N.t += dt;
      var dx = S.pos.x - N.group.position.x;
      var dz = S.pos.z - N.group.position.z;
      // 人会转头看你（慢），稳稳站着——飘来飘去的是鬼
      var want = Math.atan2(-dx, -dz);
      N.group.rotation.y += (want - N.group.rotation.y) * Math.min(1, dt * 1.4);
      N.group.position.y = Math.sin(N.t * 2.1) * 0.012;
    }
  }
  function clearNPCs() {
    if (!S.npcs) return;
    S.npcs.forEach(function (N) { scene.remove(N.group); });
    S.npcs = [];
  }

  /* 突脸杀：鬼怼到面前，恐惧暴涨，然后消失（不死，恐惧顶了自然昏厥） */
  function jumpscare(reason) {
    var G = S.ghost;
    if (G) {
      // 怼脸：贴到玩家眼前 0.65m，脸对着你
      var dir = new THREE.Vector3(-Math.sin(S.yaw), 0, -Math.cos(S.yaw));
      G.group.position.set(S.pos.x + dir.x * 0.65, 0, S.pos.z + dir.z * 0.65);
      G.group.rotation.y = Math.atan2(-(S.pos.x - G.group.position.x), -(S.pos.z - G.group.position.z));
      G.mats.forEach(function (m) { m.opacity = 1; m.transparent = false; });
      G.group.scale.set(1.25, 1.18, 1.25);
      var gt2 = S.bg.ghostType;
      if (gt2) S.ghostCool[gt2] = performance.now() + (reason === 'nightmare' ? 0 : 14000);
      setTimeout(function () { if (G) G.group.visible = false; }, 850);
    }
    S.fear = clamp(S.fear + (reason === 'nightmare' ? 30 : 42), 0, 100);
    sfx.sting();
    sfx.thump(2);
    sfx.tinnitus(1.6);
    flashScreen(0.95);
    S.freeze = 0.9;
    subtitle(reason === 'nightmare'
      ? '一张脸撞进你的视野——\n你在自己的尖叫声里醒来了。'
      : '它一直都在那儿。你踩进了它等了很久的地方。', 3.6);
    dm('jump');
    if (typeof gtag === 'function') gtag('event', 'xzssy_jump', { bg: S.bg.id });
  }

  /* surprise 抓捕：抓住你——然后松开。你晕过去 3 秒，它走开 */
  function catchSurprise() {
    var G = S.ghost;
    S.caught = (S.caught || 0) + 1;
    if (G) {
      G.caught = true;
      G.group.visible = false;
    }
    S.freeze = 3.0;
    S.camMode = false;
    $('viewfinder').classList.add('hidden');
    $('crosshair').classList.remove('hidden');
    fadeTo(0.95);
    sfx.heart(1);
    sfx.tinnitus(2.8);
    subtitle('它抓住了你。\n很冷。但你没有听到任何声音——它松开了。\n你倒下去的时候，它已经往别的房间走了。', 4);
    setTimeout(function () {
      fadeTo(0);
      S.fear = clamp(S.fear + 22, 0, 100);
      toast('你醒了。屋子里换了个方向的风。', 'bad');
      dm('caught');
    }, 3000);
    if (typeof gtag === 'function') gtag('event', 'xzssy_caught', { bg: S.bg.id });
  }

  function updateGhost(dt) {
    var G = S.ghost;
    if (!G || !G.group.visible) return;
    G.t -= dt;
    G.wobble += dt;
    // 先判「它该走了」：到期这一帧直接退场，不再判伤
    // （以前判伤在到期之前，导致它在消失的瞬间顺手把你带走）
    if (G.t <= 0 && (G.mode === 'chase' || G.mode === 'hunt')) {
      G.group.visible = false;
      toast('它退回了黑暗里');
      S.fear = Math.min(100, S.fear + 2);
      return;
    }

    var dx = S.pos.x - G.group.position.x, dz = S.pos.z - G.group.position.z;
    var dist = Math.hypot(dx, dz);
    // 漂浮感（爬墙的 crawl 自己控制高度）
    if (G.mode !== 'crawl' && G.mode !== 'lurk') {
      G.group.position.y = Math.sin(performance.now() / 520) * 0.045;
    }

    if (G.mode === 'chase') {
      ghostChaseStep(G, dt, dx, dz, dist, function () {
        // 梦魇追逐里被抓 = 突脸梦醒，不是真死
        if (S.nightmare) {
          if (S.safe || S.immune) return;
          jumpscare('nightmare');
          S.paused = true;
          wakeFromNightmare(true);
          return;
        }
        S.deadReason = 'chase';
        S.dying = 1.25;              // 死亡镜头：镜头被拽向它，然后才结算
        S.paused = false;
        sfx.sting();
        sfx.heart(1);
      });
      if (dist < 3 && !S.safe) S.fear += dt * 4;
    } else if (G.mode === 'hunt') {
      // surprise：追，但抓到=晕 3 秒，不杀
      ghostChaseStep(G, dt, dx, dz, dist, function () {
        if (S.safe || S.immune) return;
        catchSurprise();
      });
      if (dist < 3 && !S.safe) S.fear += dt * 4;
    } else if (G.mode === 'lurk') {
      // jps 突脸鬼：半透明，几乎不动，缓慢漂移。踩到=突脸
      var op = 0.3 + Math.sin(performance.now() / 700) * 0.14;
      G.mats.forEach(function (m) { m.opacity = op; });
      G.group.position.x += G.drift.x * G.speed * dt;
      G.group.position.z += G.drift.z * G.speed * dt;
      // 漂出房间边缘就换方向
      var gx = G.group.position.x - S.house.off.x, gz = G.group.position.z - S.house.off.z;
      if (!S.grid.walk(Math.floor(gx), Math.floor(gz)) || Math.random() < dt * 0.25) {
        G.drift.set(rnd(-1, 1), 0, rnd(-1, 1)).normalize();
      }
      G.group.rotation.y = Math.atan2(-dx, -dz);
      if (dist < 3) S.fear += dt * 2.2;
      if (dist < 0.92 && !S.safe && !S.immune && !S.over) jumpscare();
    } else if (G.mode === 'shamble') {
      // mead 摇晃鬼：慢、歪、大部分时间躲着看不见，但碰到有伤害
      if (G.hideT > 0) {
        G.hideT -= dt;
        G.group.visible = false;
        return;
      }
      G.group.visible = true;
      // 现身 9~14 秒后躲起来 16~30 秒
      if (G.t <= 0) {
        G.t = rnd(9, 14);
        G._hidden = rnd(16, 30);
        return;
      }
      if (G._hidden && G._hidden > 0) {
        G._hidden -= dt;
        if (G._hidden <= 0) {
          // 换个离玩家不远的房间重新出现
          var tr = S.bg.triggers.filter(function (r) { return r !== roomIdAt(S.pos.x, S.pos.z); });
          var rc = roomCenter(tr.length ? pick(tr) : S.bg.deathRoom);
          if (rc) G.group.position.set(rc.x + rnd(-1, 1), 0, rc.z + rnd(-1, 1));
          G.group.visible = true;
          G.t = rnd(9, 14);
        } else {
          G.group.visible = false;
          return;
        }
      }
      // 摇摇晃晃地朝玩家方向挪
      G.repath -= dt;
      if (G.repath <= 0 || !G.path) {
        G.path = bfsPath(G.group.position.x, G.group.position.z, S.pos.x, S.pos.z);
        G.repath = 0.5;
      }
      var mvx2 = dx / (dist || 1), mvz2 = dz / (dist || 1);
      if (G.path && G.path.length) {
        var gW2 = S.grid.W, gOff2 = S.house.off;
        var cell2 = G.path[0];
        var wx2 = (cell2 % gW2) + 0.5 + gOff2.x;
        var wz2 = Math.floor(cell2 / gW2) + 0.5 + gOff2.z;
        var vx2 = wx2 - G.group.position.x, vz2 = wz2 - G.group.position.z;
        var vd2 = Math.hypot(vx2, vz2) || 1;
        mvx2 = vx2 / vd2; mvz2 = vz2 / vd2;
        if (vd2 < 0.3) G.path.shift();
      }
      var wob = Math.sin(G.wobble * 2.6) * 0.55;   // 左右画龙
      var sp2 = G.speed * dt;
      G.group.position.x += (mvx2 - mvz2 * wob * 0.6) * sp2;
      G.group.position.z += (mvz2 + mvx2 * wob * 0.6) * sp2;
      G.group.rotation.y = Math.atan2(-dx, -dz);
      G.group.rotation.z = Math.sin(G.wobble * 2.6) * 0.12;   // 身体歪
      if (dist < 2.6) S.fear += dt * 3;
      // 碰到有伤害（带冷却，别连环扣）
      S.ghostTouchT = (S.ghostTouchT || 0) - dt;
      if (dist < 1.0 && !S.safe && !S.immune && S.ghostTouchT <= 0) {
        S.ghostTouchT = 5;
        S.fear = clamp(S.fear + 14, 0, 100);
        sfx.thump(1.4);
        flashScreen(0.4);
        subtitle('它撞到了你。像穿堂而过的冷风，带着一股烧过的味道。', 3.6);
        dm('touch');
      }
    } else if (G.mode === 'crawl') {
      // spad 攀爬鬼：不攻击。贴墙爬高处，玩家靠近反而爬走
      G.group.position.y = 1.35 + Math.sin(G.wobble * 0.8) * 0.55;
      G.group.rotation.x = Math.sin(G.wobble * 1.7) * 0.35;   // 爬行的起伏
      G.group.rotation.y = Math.atan2(-dx, -dz);
      // 靠近就往反方向爬
      if (dist < 2.4) {
        G.group.position.x -= (dx / (dist || 1)) * G.speed * 2.2 * dt;
        G.group.position.z -= (dz / (dist || 1)) * G.speed * 2.2 * dt;
        S.fear += dt * 2.2;
      } else {
        G.group.position.x += G.drift.x * G.speed * 0.6 * dt;
        G.group.position.z += G.drift.z * G.speed * 0.6 * dt;
        if (Math.random() < dt * 0.2) G.drift.set(rnd(-1, 1), 0, rnd(-1, 1)).normalize();
      }
      var gx2 = G.group.position.x - S.house.off.x, gz2 = G.group.position.z - S.house.off.z;
      if (!S.grid.walk(Math.floor(gx2), Math.floor(gz2))) {
        G.group.position.x -= G.drift.x * 0.4;
        G.group.position.z -= G.drift.z * 0.4;
        G.drift.set(rnd(-1, 1), 0, rnd(-1, 1)).normalize();
      }
      // 光照下若隐若现
      var op2 = 0.55 + Math.sin(performance.now() / 900) * 0.2;
      G.mats.forEach(function (m) { m.opacity = op2; m.transparent = true; });
    } else if (G.mode === 'friend') {
      // 温和状态：飘在玩家身边 1.6m 处，不掉恐惧不杀人
      var ax = S.pos.x - dx / (dist || 1) * 1.6;
      var az = S.pos.z - dz / (dist || 1) * 1.6;
      G.group.position.x += (ax - G.group.position.x) * Math.min(1, dt * 0.9);
      G.group.position.z += (az - G.group.position.z) * Math.min(1, dt * 0.9);
      G.group.rotation.y = Math.atan2(-dx, -dz);
      if (G.t < 3) G.t = 3;           // friend 不自己消失
    } else if (G.mode === 'walk') {
      G.group.position.x += Math.sin(G.t * 1.4) * 0.18 * dt * 6;
      G.group.position.z += G.speed * dt * 0.55;
    } else {
      // stare：慢慢转向玩家
      G.group.rotation.y += (Math.atan2(-dx, -dz) - G.group.rotation.y) * Math.min(1, dt * 0.9);
      if (dist < 4) S.fear += dt * 2.4;
    }

    if (G.t <= 0 && G.mode !== 'friend' && G.mode !== 'shamble') {
      G.group.visible = false;
    }
  }

  /* chase/hunt 共用的寻路移动 + 碰撞判定（onHit 由调用者决定后果） */
  function ghostChaseStep(G, dt, dx, dz, dist, onHit) {
    if (G.tell > 0) G.tell -= dt;
    G.repath -= dt;
    if (G.repath <= 0 || !G.path) {
      G.path = bfsPath(G.group.position.x, G.group.position.z, S.pos.x, S.pos.z);
      G.repath = 0.32;
    }

    var mvx, mvz;
    if (G.path && G.path.length) {
      var gW = S.grid.W, gOff = S.house.off;
      var cell = G.path[0];
      var wxp = (cell % gW) + 0.5 + gOff.x;
      var wzp = Math.floor(cell / gW) + 0.5 + gOff.z;
      var vx = wxp - G.group.position.x, vz = wzp - G.group.position.z;
      var vd = Math.hypot(vx, vz) || 1;
      mvx = vx / vd; mvz = vz / vd;
      if (vd < 0.3) G.path.shift();
    } else {
      // 走不通（被家具堵住之类）才退回直线，正常情况不会穿墙
      mvx = dx / (dist || 1);
      mvz = dz / (dist || 1);
    }

    if (!S.safe && G.tell <= 0) {
      var sp = G.speed * dt;
      G.group.position.x += mvx * sp;
      G.group.position.z += mvz * sp;
    }
    G.group.rotation.y = Math.atan2(-dx, -dz);
    if (dist < 1.05 && !S.safe && !S.immune && !S.over && !(S.dying > 0) && !G.caught) {
      onHit();
    }
  }

  /* ---------------- 电力 / 设备 ---------------- */
  function setPower(on) {
    S.power = on;
    S.house.lights.forEach(function (L) {
      L.on = on;
      if (L.hasLight) {
        L.light.visible = on;
        L.light.intensity = on ? 0.85 : 0;
        L.bulb.material.color.setHex(on ? 0xffe0ac : 0x22201c);
      }
    });
    sfx.buzz(0.4);
    if (!on) {
      setTV(false);
      setPC(false);
    }
  }
  function setTV(on, ghost) {
    if (!S.hasTV) return;
    S.tvOn = !!on;
    S.house.dyn.forEach(function (it) {
      if (it.kind === 'tv') it.mat.color.setHex(on ? (ghost ? 0x4a6fa8 : 0x3a4c66) : 0x0a0a0c);
    });
    if (on) sfx.tvStatic(1.2, 0.05);
  }
  function setPC(on) {
    if (!S.hasPC) return;
    S.pcOn = !!on;
    S.house.dyn.forEach(function (it) {
      if (it.kind === 'pc') it.mat.color.setHex(on ? 0x2f5f8f : 0x0a0a0c);
    });
    if (on) sfx.buzz(0.2);
  }

  /* ---------------- 交互 ---------------- */
  var _dir = new THREE.Vector3();
  function nearInteract() {
    var best = null, bestD = 2.3;
    var dir = _dir.set(-Math.sin(S.yaw), 0, -Math.cos(S.yaw));
    S.house.interact.forEach(function (it) {
      var dx = it.pos.x - S.pos.x, dz = it.pos.z - S.pos.z;
      var d = Math.hypot(dx, dz);
      if (d > bestD) return;
      // 视线夹角
      var dot = (dx / (d || 1)) * dir.x + (dz / (d || 1)) * dir.z;
      if (dot < 0.35) return;
      bestD = d; best = it;
    });
    return best;
  }

  var INTERACT_NAME = {
    bed: '躺下 · 睡一晚', stove: '开火做饭', tv: '打开电视', pc: '打开电脑',
    breaker: '合上配电箱电闸', mirror: '照镜子', knife: '拿起菜刀'
  };

  function updatePrompt() {
    if (S.over || S.paused) { $('prompt').classList.add('hidden'); return; }
    var it = nearInteract();
    var p = $('prompt');
    if (it) {
      p.classList.remove('hidden');
      p.querySelector('span').textContent = INTERACT_NAME[it.kind] || '查看';
    } else if (hasTask('cameras') && cameraRoomFree()) {
      p.classList.remove('hidden');
      p.querySelector('span').textContent = '在此处架设记录相机';
    } else {
      p.classList.add('hidden');
    }
  }

  function cameraRoomFree() {
    var rid = roomIdAt(S.pos.x, S.pos.z);
    if (!rid || rid === 'door') return false;
    var r = roomOf(rid);
    if (!r || r.type === 'hall') return false;
    return !S.cameras[rid];
  }

  function doInteract() {
    if (S.over || S.paused || S.freeze > 0 || S.possess > 0) return;
    var it = nearInteract();
    if (!it) {
      // 无目标：架设相机
      if (hasTask('cameras') && cameraRoomFree()) {
        var rid = roomIdAt(S.pos.x, S.pos.z);
        S.cameras[rid] = 1;
        placeCameraMesh(S.pos, S.yaw);
        sfx.shutter();
        toast('记录相机已架设 · ' + roomName(rid) + '（' + Object.keys(S.cameras).length + '/3）', 'good');
        checkTasks();
      }
      return;
    }

    switch (it.kind) {
      case 'bed': {
        var r = roomOf(it.room.id);
        S.sleepRoom = it.room.id;
        if (S.bg.deathRoom === it.room.id) S.sleepOnDeathBed = true;
        endNight(true);
        break;
      }
      case 'stove':
        if (!S.power) { toast('灶是电磁炉，没电'); sfx.buzz(0.2); return; }
        S.cooked = true;
        sfx.buzz(0.6);
        toast('饭做好了（虽然只有一包泡面）', 'good');
        subtitle('热气腾起来的时候，你听见客厅有人在挪椅子。', 3.5);
        checkTasks();
        break;
      case 'tv':
        if (!S.power) { toast('没电。先去合电闸'); return; }
        setTV(!S.tvOn);
        break;
      case 'pc':
        if (!S.power) { toast('没电。先去合电闸'); return; }
        if (S.bg.id === 'b3' && it.room.type === 'esports' && !S.immune) {
          setPC(true);
          possess('pc');
          break;
        }
        setPC(!S.pcOn);
        break;
      case 'breaker':
        setPower(!S.power);
        toast(S.power ? '全屋通电' : '你拉下了电闸', S.power ? 'good' : '');
        checkTasks();
        break;
      case 'mirror':
        sfx.whisper(1.6);
        S.fear += 6;
        subtitle(pick([
          '镜子里的人比你慢了半拍才抬头。',
          '你在镜子里数了一遍房间的灯，数出来六盏。这里只有五盏。',
          '镜子很干净。干净得不像有人住过。'
        ]), 4);
        break;
      case 'knife':
        if (S.bg.id === 'b3') {
          S.deadReason = 'knife';
          subtitle('手不是你的了。', 2);
          setTimeout(function () { endRun('dead'); }, 1200);
        } else {
          toast('你拿起刀看了看，又放回去了。');
        }
        break;
    }
  }

  function placeCameraMesh(pos, yaw) {
    var m = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.14, 0.24),
      new THREE.MeshBasicMaterial({ color: 0x1a1d22 })
    );
    m.position.set(pos.x, 1.0, pos.z);
    m.rotation.y = yaw;
    scene.add(m);
    var led = new THREE.Mesh(new THREE.SphereGeometry(0.015, 6, 5), new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
    led.position.set(pos.x - Math.sin(yaw) * 0.12, 1.0, pos.z - Math.cos(yaw) * 0.12);
    scene.add(led);
  }

  /* ---------------- 物品 ---------------- */
  var used = {};
  function useAmulet() {
    if (used.amulet) { toast('护身符已经烧完了'); return; }
    used.amulet = true;
    S.immune = 30;
    S.fear = clamp(S.fear - 30, 0, 100);
    flashScreen(0.35);
    toast('护身符捏碎了 · 30 秒内它碰不到你', 'good');
    renderHotbar();
  }
  function useSalt() {
    if (used.salt) { toast('盐已经撒完了'); return; }
    used.salt = true;
    S.safe = 60;
    S.fear = clamp(S.fear - 20, 0, 100);
    sfx.salt();
    toast('你在脚边撒了一道盐 · 60 秒安全', 'good');
    renderHotbar();
  }
  function useMedkit() {
    if (used.med) { toast('药盒空了'); return; }
    used.med = true;
    S.fear = clamp(S.fear - 15, 0, 100);
    sfx.heart(0.4);
    toast('吞了一片止痛药，心跳慢下来一点', 'good');
    renderHotbar();
  }

  function toggleTorch() {
    S.torch = !S.torch;
    torch.intensity = S.torch ? 1.55 : 0;
    fill.intensity = S.torch ? 0.26 : 0.14;
    sfx.buzz(0.08);
    renderHotbar();
  }

  function toggleCam(force) {
    var on = (force === undefined) ? !S.camMode : force;
    S.camMode = on;
    $('viewfinder').classList.toggle('hidden', !on);
    $('crosshair').classList.toggle('hidden', on);
    if (on) sfx.flashCharge();
    renderHotbar();
  }

  /* ---------------- 拍照 ---------------- */
  function takePhoto() {
    var rid = roomIdAt(S.pos.x, S.pos.z);
    render();
    var c = document.createElement('canvas');
    c.width = 320; c.height = 180;
    var g2 = c.getContext('2d');
    try { g2.drawImage(renderer.domElement, 0, 0, 320, 180); } catch (e) { }
    var url = '';
    try { url = c.toDataURL('image/jpeg', 0.6); } catch (e) { }

    flashScreen(0.85);
    sfx.shutter();

    var name = (rid && rid !== 'door') ? roomName(rid) : '走廊';
    S.photos.push({ room: rid, name: name, url: url, day: S.day, clock: clockText() });
    if (S.photos.length > 40) S.photos.shift();

    if (rid && rid !== 'door') {
      var r = roomOf(rid);
      if (r && r.type !== 'hall') S.shotToday[rid] = 1;
    }
    toast('已拍摄：' + name + '（第 ' + S.day + ' 天 ' + clockText() + '）');
    checkTasks();
  }

  /* ---------------- 专属机制：复仇 / 相遇 / 调试 ---------------- */
  function specialTick(dt) {
    var sp = S.bg.special;

    // 复仇线：掏出手机按住 2 秒 = 报警
    if (sp === 'revenge' && !S.policeCalled) {
      if (S.phoneOpen) {
        S.policeAcc += dt;
        if (S.policeAcc >= 2) callPolice();
      } else if (S.policeAcc > 0) {
        S.policeAcc = Math.max(0, S.policeAcc - dt * 1.4);
      }
    }
    // 报警后：它会隔一会儿替你做掉一件活
    if (S.policeCalled) {
      S.helpT -= dt;
      if (S.helpT <= 0) { S.helpT = 9; autoHelp(); }
    }
    // 相遇线：两个 NPC 先后登场
    if (sp === 'encounter' && S.encStage < 2) {
      S.encT -= dt;
      if (S.encT <= 0) {
        S.encT = 1e9;
        S.encStage++;
        if (S.encStage === 1) {
          spawnNPC('azhe', 'living');
          subtitle('客厅沙发上坐着一个背双肩包的人。他先开口："你也是来看房的？"\n他说他叫阿哲，大四，上个月刚签的合同，中介一个字没提过这里死过人。\n（人是靠灯才看得见的。黑暗里还亮着的，你自己想想是什么。）', 10);
          toast('阿哲（大学生）加入了这栋房子', 'good');
        } else {
          spawnNPC('prev', 'hall');
          subtitle('走廊里多了一个人。提着公文包，胸牌上写着和你一样的公司名。\n"……第七天早上我锁门走了。你也是来交报告的？"', 9);
          toast('上一任试睡员找到了（他还不知道自己死了）', 'good');
        }
      }
    }
  }

  function callPolice() {
    S.policeCalled = true;
    S.fear = Math.max(0, S.fear - 40);
    S.safe = 0; S.immune = 0;
    S.hauntT = 1e9;
    S.helpT = 5;
    if (S.ghost) S.ghost.group.visible = false;
    sfx.ring();
    flashScreen(0.3);
    toast('电话接通了。你说：人还在里面', 'good');
    subtitle('电话那头安静了两秒，然后说：我们二十分钟到。\n走廊尽头那个影子停住了，慢慢转过来，第一次像是在看一个人，而不是在看猎物。', 7);
    dm('police');
    if (typeof gtag === 'function') gtag('event', 'xzssy_police', { bg: S.bg.id });
  }

  function autoHelp() {
    var pend = S.today.filter(function (id) { return !S.tasks[id]; });
    if (!pend.length || S.over) return;
    var id = pick(pend);
    var t = XZ.TASKS.filter(function (q) { return q.id === id; })[0];
    complete(id);
    subtitle('有什么东西替你动了手 —— ' + (t ? t.name : id) + '，做完了。', 4);
  }

  /* ---------------- 调试模式 ---------------- */
  function toggleDebug(force) {
    var on = (force === undefined) ? !S.debugMode : force;
    S.debugMode = on;
    S.fly = false;
    if (on) {
      S.hauntT = 1e9;
      if (S.ghost) S.ghost.group.visible = false;
      toast('DEBUG 开：G 鬼 · V 飞天(空格升/Ctrl 降) · T 任务 · N 时间条 · B 恐惧 · M 下一夜', 'good');
      subtitle('调试模式。这里的规则由你说了算。', 4);
    } else {
      S.hauntT = 25;
      toast('DEBUG 关');
    }
  }

  function debugSummon() {
    var dir = new THREE.Vector3(-Math.sin(S.yaw), 0, -Math.cos(S.yaw));
    var room = roomIdAt(S.pos.x + dir.x * 3, S.pos.z + dir.z * 3) || S.room || S.map.rooms[0].id;
    spawnSpectre(S.bg, { mode: 'chase', dur: 25, room: room });
    toast('召唤了一个（3 秒后开始追）');
  }

  /* ---------------- 任务 ---------------- */
  function hasTask(id) { return S.today.indexOf(id) >= 0 && !S.tasks[id]; }

  function checkTasks() {
    if (!S.run || S.over) return;

    var areas = XZ.areasOf(S.map);
    var shotN = areas.filter(function (r) { return S.shotToday[r.id]; }).length;

    if (hasTask('shoot') && shotN >= areas.length) complete('shoot');
    if (hasTask('toilet') && S.toiletAcc >= 5) complete('toilet');
    if (hasTask('cook') && S.cooked && shotN && S.shotToday[kitchenId()]) complete('cook');
    if (hasTask('cameras') && Object.keys(S.cameras).length >= 3) complete('cameras');
    if (hasTask('allOn') && S.power && (!S.hasTV || S.tvOn) && (!S.hasPC || S.pcOn)) complete('allOn');
    if (hasTask('phone') && S.phoneAcc >= CFG.MIN_PER_BAR) complete('phone');
  }

  function kitchenId() {
    var k = S.map.rooms.filter(function (r) { return r.type === 'kitchen'; })[0];
    return k ? k.id : '';
  }

  function complete(id) {
    if (S.tasks[id]) return;
    S.tasks[id] = 1;
    S.doneToday++;
    S.totalTasks++;
    var t = XZ.TASKS.filter(function (q) { return q.id === id; })[0];
    sfx.breaker();
    toast('任务完成：' + (t ? t.name : id), 'good');
    renderTasks();

    if (S.doneToday % 2 === 0 && !S.over) {
      S.bonus += 1;
      toast('两个任务交差 —— 时间条推进 1 格', 'good');
      sfx.thump(0.8);
      if (barsUsed() >= CFG.BARS) setTimeout(function () { endNight(false); }, 900);
    }
  }

  /* ---------------- 一天结束 ---------------- */
  function endNight(voluntary) {
    if (S.over || S.nightEnding) return;
    S.nightEnding = true;
    S.paused = true;
    document.exitPointerLock && document.exitPointerLock();

    var onDeathBed = S.sleepRoom && S.sleepRoom === S.bg.deathRoom;
    if (onDeathBed && !S.sleptDeathBed) {
      S.sleptDeathBed = true; S.totalTasks++;
      toast('任务完成：睡出事那间', 'good');
    }

    fadeTo(1);
    sfx.drone(true, 0.02);
    setTimeout(function () {
      // 梦魇 roll：好梦（仅 light/chase 系）/ 梦中梦（假醒）/ 噩梦（追逐）
      // S.dreamForce 为外部指定（调试/彩蛋），指定一次后清除
      S.dream = S.dreamForce || rollDream();
      S.dreamForce = null;
      dexMark('dream', S.dream);
      var txt = dreamText(onDeathBed) + dreamSuffix(S.dream, onDeathBed);
      $('sleep').classList.remove('hidden');
      $('sleepTitle').textContent = onDeathBed ? '第 ' + S.day + ' 夜 · 出事的房间' : '第 ' + S.day + ' 夜 · 就地昏睡';
      $('sleepText').textContent = maskWords(txt);
      $('sleepNext').textContent =
        S.dream === 'nightmare' ? '继 续（在梦里）' :
        S.dream === 'fake' ? '睁 眼' : '睡 醒';
      $('sleepNext').classList.remove('hidden');
      $('hud').classList.add('hidden');
    }, 950);
  }

  /* 梦类型判定：light/chase 系有资格做好梦；其余多为噩梦；最后一夜安稳收尾 */
  function rollDream() {
    if (S.day >= CFG.DAYS) return 'good';
    var fams = S.bg.families || [];
    var soft = fams.indexOf('light') >= 0 || fams.indexOf('chase') >= 0;
    var r = Math.random();
    if (soft) {
      if (r < 0.42) return 'good';
      if (r < 0.62) return 'fake';
      return 'nightmare';
    }
    if (r < 0.3) return 'fake';
    return 'nightmare';
  }

  function dreamSuffix(type, onDeathBed) {
    if (type === 'good') {
      var soft = (S.bg.families || []).indexOf('chase') >= 0;
      if (soft) {
        return '\n\n——\n\n这一觉出乎意料地安静。\n\n梦里你站在一个很干净的房间，什么都没有——没有走廊，没有影子，没有声音。\n\n' +
          '只有很远的地方有一扇窗，窗外晒着被子。\n\n你在梦里想：原来它们也睡着了。\n\n' +
          '醒来的时候，心跳慢了很多。\n\n' +
          '⚠ 温馨提示：如果感到不适，请立刻关闭浏览器。';
      }
      return '\n\n——\n\n这一觉居然是安稳的。\n\n梦里没有这栋房子。有一张很旧的木桌，桌上摆着温热的茶，窗外是白天。\n\n' +
        '有人在你身后说话，声音很轻：「今天不用出门，再睡一会儿吧。」\n\n' +
        '你居然真的又睡着了。\n\n醒来的时候，紧绷了一晚的那根弦，松了。';
    }
    if (type === 'fake') {
      return '\n\n——\n\n……你猛地睁开眼。\n\n天亮了。窗帘在动。';
    }
    return '\n\n——\n\n但这一次，梦里有什么东西也醒了。\n\n它知道你睡了。它知道你现在动不了。\n\n——跑。';
  }

  /* 梦效果 + 分流：好梦回 san / 假醒过场 / 噩梦追逐 */
  function onSleepNext() {
    var d = S.dream;
    if (d === 'nightmare') { startNightmare(); return; }
    if (d === 'fake') { runFakeWake(); return; }
    // 好梦：缓解紧张
    var soft = (S.bg.families || []).indexOf('chase') >= 0;
    if (soft) {
      S.fear = clamp(S.fear - 40, 0, 100);
      toast('这一觉睡得很好 · 心跳慢下来了', 'good');
    } else {
      S.fear = 0;
      toast('好梦 · 恐惧清零，紧绷松开', 'good');
    }
    S.pendingSafe = 20;   // 醒来后 20 秒灵异不触发（nextDay 会重置 safe，交给它落地）
    nextDay();
  }

  /* 梦中梦：假醒——先让你以为醒了，再收回 */
  function runFakeWake() {
    $('sleep').classList.add('hidden');
    var fw = $('fakeWake');
    fw.querySelector('.fw-text').innerHTML =
      '你醒了。窗帘在动。<br>阳光晒在地板上，闹钟显示 6:47。<br>' +
      '你甚至觉得松了一口气——今天是第 ' + (S.day + 1) + ' 天了。';
    fw.classList.remove('hidden');
    sfx.drip();
    setTimeout(function () {
      fw.classList.add('glitch');
      sfx.sting();
      sfx.thump(1.6);
    }, 1900);
    setTimeout(function () {
      fw.classList.add('hidden');
      fw.classList.remove('glitch');
      S.fear = clamp(S.fear + 15, 0, 100);
      nextDay();
      setTimeout(function () {
        subtitle('……不对。\n窗外的天是黑的。你从来没有醒过。', 5);
      }, 1200);
    }, 3050);
  }

  /* 噩梦：游戏内追逐。撑到时间尽头，或跑回进门的玄关 */
  function startNightmare() {
    S.nightmare = true;
    S.nmT = CFG.NIGHTMARE_TIME;
    $('sleep').classList.add('hidden');
    $('hud').classList.remove('hidden');
    fadeTo(0);
    S.paused = false;
    S.nightEnding = false;
    clock.last = performance.now();
    // 梦魇鬼：从最远的触发房间出发，几乎和你跑得一样快
    var far = S.bg.triggers.map(function (r) {
      var c = roomCenter(r);
      return { id: r, d: c ? Math.hypot(c.x - S.pos.x, c.z - S.pos.z) : 999 };
    }).sort(function (a, b) { return b.d - a.d; })[0];
    spawnSpectre(S.bg, { mode: 'chase', dur: 1e9, room: far ? far.id : S.bg.deathRoom });
    if (S.ghost) {
      S.ghost.speed = CFG.RUN * 0.93 * ((CFG.DIFF[S.diff] || CFG.DIFF.normal).ghostMul);
      S.ghost.tell = 2.4;
    }
    subtitle('梦里你还在这个房子里。但它也在。\n跑到你进来的那扇门 —— 或者撑住。', 6);
    dm('nightmare');
  }

  function wakeFromNightmare(caught) {
    S.nightmare = false;
    S.fear = clamp(S.fear + (caught ? 35 : 10), 0, 100);
    $('hud').classList.add('hidden');
    setTimeout(function () {
      if (S.ghost) S.ghost.group.visible = false;
      nextDay();
      if (!caught) toast('你从梦里挣脱了出来', 'good');
      else toast('你在自己的尖叫声里醒了', 'bad');
    }, caught ? 1100 : 500);
  }

  function dreamText(onDeathBed) {
    var b = S.bg.id;
    if (b === 'b1') {
      return '你睡着了。\n\n房间里很静，收音机还在响，戏曲台，一段很老的调子。\n' +
        '你睁开眼，看见一个人站在床尾。七十多岁，背有点驼，手垂在身体两侧。\n' +
        '你想动。动不了。\n\n他没有靠近，也没有说话。他只是站在那里，好像在等你说点什么。\n' +
        '你什么也说不出来。\n\n再睁眼，天亮了。床头柜上的灯亮着——睡觉前你明明关了。';
    }
    if (b === 'b2') {
      return '你睡着了。\n\n不知道过了多久，有什么东西抓住了你的小腿。\n' +
        '不是压住，是抓住。五根手指，从脚踝往上，一节一节收紧。\n\n' +
        '你猛地坐起来，房间空的。\n\n电视自己亮了一秒就灭了。那首歌只放了半句，卡在副歌前面。\n' +
        '你突然很想跟谁说一句对不起，虽然你不知道该跟谁说。';
    }
    if (b === 'b3') {
      return '你睡着了。\n\n梦里有人在打游戏，键盘声很响。屏幕的光照着一张很年轻的脸。\n' +
        '他回头看你，说了一句："别睡我的床。"\n\n' +
        '你问他为什么。\n\n他说："上次有人睡在这儿，醒来就不是他自己了。"\n\n' +
        '你醒来的时候，手放在床沿外面，像是刚才想抓住什么。';
    }
    if (b === 'b4') {
      return '你睡着了。\n\n六个影子围在床边。大的、小的、老的、年轻的。\n' +
        '他们不看你，只看房间里的门。像在等谁推门进来。\n\n' +
        '有一个很小很小的影子伸手碰了碰你的头发，然后被旁边的影子拉回去了。\n\n' +
        '你听见有人说："不是他。"\n\n你醒过来，天没亮。屋子里安静得像什么都没发生过。';
    }
    if (b === 'b6') {
      return '你睡着了。\n\n梦里是厨房的灯，很黄。有个人背对着你在倒猫粮，倒完把碗往地上推了推。\n' +
        '她没回头，只是说了一句：\n"馒头吃完了你帮我添一下，就在下面柜子里。"\n\n' +
        '你醒来的时候，客厅有猫叫声。屋子里没有猫。';
    }
    if (b === 'b7') {
      return '你睡着了。\n\n满耳朵都是键盘声，很急，很密。有人在打最后一局。\n' +
        '"你帮我打完这把，"他说，"打完我就不欠了。"\n\n' +
        '你在梦里坐下来，手放在键盘上。屏幕上是你根本没玩过的游戏。\n' +
        '醒来的时候，你的手指还在动。';
    }
    if (b === 'b8') {
      return '你睡着了。\n\n他站在床边，没有走近。你第一次看清他的脸 —— 三十岁上下，左边眉骨有道疤。\n' +
        '"我不需要你陪我，"他说，"我只需要你打个电话。"\n\n' +
        '他抬起手，比了一个数字，两根手指。\n\n' +
        '醒来时手机在你手里，屏幕亮着，拨号界面已经打开了。';
    }
    if (b === 'b9') {
      return '你睡着了。\n\n梦里客厅坐着两个人。一个背着双肩包，一个提着公文包。\n' +
        '他们没在说话，只是都看着门口 —— 好像门外还有人没进来。\n\n' +
        '你想问他们是谁，一张嘴，发现自己也坐在那儿了。\n\n' +
        '醒来时天已经亮了，客厅的灯是开着的。';
    }
    if (b === 'b10') {
      return '你睡着了。\n\n这是个空梦。没有人，没有声音，没有画面。\n' +
        '只有一行字浮在黑里，像是有人用浏览器控制台打出来的：\n\n' +
        '> 这栋房子是模板生成的。\n> 你现在想干什么都行。\n\n' +
        '醒来时你发现自己一点都不困。';
    }
    if (b === 'b11') {
      return '你睡着了。\n\n梦里你在跑单。系统一直说「已派单」，接了就到楼下，到了就消失，然后又是「已派单」。\n\n' +
        '你数不清跑了几单。只记得最后系统说了一句话，不是提示音，是人声：\n' +
        '「到家了，今天的单送完了。」\n\n' +
        '你醒来的时候，鞋摆在门口，摆得整整齐齐。你不记得自己摆过。';
    }
    if (b === 'b12') {
      return '你睡着了。\n\n梦里你戴着一副很重的耳机。有人在很远的地方说话，说的是那半句没说完的：\n' +
        '「明天……」\n\n' +
        '然后安静。像直播间忘了关，一屋子人都在等下一句话。\n\n' +
        '你听见自己说：「晚安。」\n\n' +
        '安静了一瞬之后，几万个很小的声音，一起回了你一句晚安。\n\n' +
        '你醒来的时候，天已经亮了，手电在自己兜里亮着，很轻的、一闪一闪的。';
    }
    if (b === 'b13') {
      return '你睡着了。\n\n梦里楼道很热。你扶着墙往上走，墙皮一块一块地掉。\n\n' +
        '有人在楼下的店门口喊：「梅姐！人出来了没有！」\n\n' +
        '声音很近，又隔着一层什么。你想应一声，张开嘴，只有烟。\n\n' +
        '你醒过来，屋子里是凉的。厨房的抽油烟机在转，你伸手去关——\n' +
        '它转完最后半圈，自己停了。';
    }
    if (b === 'b14') {
      return '你睡着了。\n\n两个影子一左一右坐在床沿。一个在数什么，一个在翻一个空空的钱包。\n\n' +
        '「不是这本。」一个说。\n「再找找。」另一个说。\n\n' +
        '他们翻了很久。你很想告诉他们别找了，钱不在屋里，在你看不见的地方。\n\n' +
        '你说不出话。你醒来的时候，自己的手正搭在枕头底下，像在护着什么。';
    }
    if (b === 'b15') {
      return '你睡着了。\n\n客厅里有琴声。《送别》，弹得很慢很慢，每个音都留足了空。\n\n' +
        '你坐在琴凳边上听。弹琴的人看不见你，你也没有出声——像小时候在教室后排，怕打扰了老师。\n\n' +
        '弹到最后一个音，她说：「下面一句，你们来。」\n\n' +
        '然后是很长的安静。安静里，你听见自己跟着哼了半句。\n\n' +
        '你醒来的时候，窗外天蒙蒙亮，琴盖是合着的。';
    }
    return '你睡着了。\n\n没有梦。\n\n你也说不清自己到底睡没睡着。\n' +
      '只是醒来的时候，发现自己面朝着房门的方向躺着，被子被掀开了一半。\n' +
      '门是关着的。你不记得自己关过。';
  }

  function nextDay() {
    $('sleep').classList.add('hidden');
    fadeTo(0);

    if (S.day >= CFG.DAYS) { endRun('clear'); return; }

    S.day++;
    S.t = 0; S.bonus = 0;
    S.fear = clamp(S.fear - 16, 0, 100);
    S.nightEnding = false;
    S.paused = false;
    S.immune = 0; S.safe = 0;
    S.phoneOpen = false;
    $('phone').classList.add('hidden');
    radioStop();
    if (S.camMode) toggleCam(false);
    S.dawnT = 0;   // 清晨渐变重置
    S.power = false; S.tvOn = false; S.pcOn = false;
    S.house.lights.forEach(function (L) {
      L.on = false;
      if (L.hasLight) { L.light.visible = false; L.light.intensity = 0; L.bulb.material.color.setHex(0x141414); }
    });
    S.house.dyn.forEach(function (it) {
      if (it.kind === 'tv' || it.kind === 'pc') it.mat.color.setHex(0x0a0a0c);
    });
    if (S.ghost) S.ghost.group.visible = false;
    S.sleepRoom = null;

    if (S.bg.special === 'encounter' && S.encStage < 2) S.encT = 12;
    rollDayTasks();
    S.shotToday = {};
    S.cameras = {};
    S.hauntT = rnd(25, 40);
    if (S.pendingSafe) { S.safe = S.pendingSafe; S.pendingSafe = 0; }   // 好梦的缓冲落地
    S.evT = rnd(6, 12);

    $('hud').classList.remove('hidden');
    renderTasks();
    updateHUD();
    subtitle('第 ' + S.day + ' 天。你又站在了门口，钥匙还在兜里。', 5);
    requestLock();
    clock.last = performance.now();
  }

  /* ---------------- 档案室（图鉴收集） ---------------- */
  function dexLoad() { try { return JSON.parse(localStorage.getItem('xz_dex_v1') || '{}'); } catch (e) { return {}; } }
  function dexSave(d) { try { localStorage.setItem('xz_dex_v1', JSON.stringify(d)); } catch (e) { } }
  function dexMark(kind, id) {
    if (!id) return;
    var d = dexLoad();
    d[kind] = d[kind] || {};
    d[kind][id] = 1;
    dexSave(d);
  }
  function ghostTypeName(t) {
    return { run: '追逐鬼 · run', jps: '突脸鬼 · jps', spad: '攀爬鬼 · spad', mead: '摇晃鬼 · mead', surprise: '复仇鬼 · surprise' }[t] || '';
  }

  function openDex() {
    var d = dexLoad();
    var bgs = d.bgs || {}, ends = d.endings || {}, dreams = d.dreams || {};
    var bgCards = XZ.BGS.map(function (b) {
      var got = bgs[b.id];
      return '<div class="dex-card' + (got ? ' got' : '') + '">' +
        '<div class="dc-name">' + (got ? b.ghost : '？？？') + '</div>' +
        '<div class="dc-sub">' + (got ? b.level + ' · ' + b.title : '未接触') + '</div>' +
        (got && b.ghostType ? '<div class="dc-type">' + ghostTypeName(b.ghostType) + '</div>' : '') +
        '</div>';
    }).join('');
    var endNames = { revenge: '案子破了', encounter: '四个人', clear: '交付', dead: '失联', quit: '违约', blackout: '昏迷', timeout: '超期' };
    var endCards = Object.keys(endNames).map(function (k) {
      var got = ends[k];
      return '<div class="dex-card' + (got ? ' got' : '') + '"><div class="dc-name">' + (got ? endNames[k] : '？？？') + '</div><div class="dc-sub">' + (got ? '已达成' : '未达成') + '</div></div>';
    }).join('');
    var dreamNames = { good: '好梦', fake: '梦中梦', nightmare: '梦魇追逐' };
    var dreamCards = Object.keys(dreamNames).map(function (k) {
      var got = dreams[k];
      return '<div class="dex-card' + (got ? ' got' : '') + '"><div class="dc-name">' + (got ? dreamNames[k] : '？？？') + '</div><div class="dc-sub">' + (got ? '经历过了' : '还没梦到') + '</div></div>';
    }).join('');
    var html =
      '<h3>背景档案 ' + Object.keys(bgs).length + ' / ' + XZ.BGS.length + '</h3><div class="dex-grid">' + bgCards + '</div>' +
      '<h3>结局 ' + Object.keys(ends).length + ' / 7</h3><div class="dex-grid">' + endCards + '</div>' +
      '<h3>梦境 ' + Object.keys(dreams).length + ' / 3</h3><div class="dex-grid">' + dreamCards + '</div>';
    openPanel('档案室 · 收集进度', html);
  }

  /* ---------------- 公司评价单 + 尾款 ---------------- */
  function makeReview(kind) {
    var rate = S.totalTasks;                        // 每局任务上限 6~7
    var fm = Math.round(S.fearMax);
    if (kind === 'clear') {
      if (rate >= 6 && fm < 65) return { g: 'S', t: '表现完美。每个区域都拍到了，人也清醒。你确定只是个试睡员？', pay: 2000 };
      if (rate >= 5) return { g: 'A', t: '交付质量很高。恐惧峰值有点高，注意休息。尾款足额。', pay: 2000 };
      return { g: 'B', t: '任务基本完成，但有几处取证缺失。公司表示理解——毕竟只是第一晚的活。', pay: 1600 };
    }
    if (kind === 'dead') return { g: 'X', t: '联络中断。您的记录本已由后续人员收回。工资照发——发给谁，就看您自己了。', pay: 0 };
    if (kind === 'quit') return { g: 'C', t: '中途离场。违约金从定金里扣。下次请提前说明您怕黑。', pay: 200 };
    if (kind === 'timeout') return { g: 'C', t: '委托期满，关键任务未交付。尾款扣发，另附一句：房子还是那栋房子，您可以再试试。', pay: 600 };
    return { g: 'C', t: '情况特殊。公司按合同处理，不另附言。', pay: 400 };
  }

  /* ---------------- 分享卡（canvas 档案图） ---------------- */
  function drawShareCard() {
    var e = S.lastEnding || {};
    var c = document.createElement('canvas');
    c.width = 720; c.height = 920;
    var g = c.getContext('2d');
    g.fillStyle = '#0a0d10'; g.fillRect(0, 0, 720, 920);
    g.strokeStyle = 'rgba(217,182,118,.4)'; g.lineWidth = 2; g.strokeRect(28, 28, 664, 864);
    g.fillStyle = '#8b96a1'; g.font = '16px monospace';
    g.fillText('委托编号 XZ-' + ($('caseNo') ? $('caseNo').textContent : '0000'), 56, 84);
    g.fillStyle = '#d1463c'; g.font = 'bold 40px monospace';
    g.fillText('凶宅试睡 · 委托报告', 56, 150);
    g.fillStyle = '#d9b676'; g.font = '20px monospace';
    g.fillText('标的物：' + S.map.name, 56, 210);
    g.fillStyle = '#c2ccd6'; g.font = '17px monospace';
    g.fillText('背景：' + S.bg.ghost + '（' + S.bg.level + '）' + (S.bg.ghostType ? ' · ' + ghostTypeName(S.bg.ghostType) : ''), 56, 252);
    g.fillText('结果：' + (e.title || '委托完成'), 56, 302);
    g.strokeStyle = 'rgba(180,200,220,.25)'; g.beginPath(); g.moveTo(56, 342); g.lineTo(664, 342); g.stroke();
    g.fillStyle = '#8b96a1'; g.font = '16px monospace';
    var lines = [
      '在宅天数：' + S.day + ' / ' + CFG.DAYS,
      '完成任务：' + S.totalTasks,
      '照片：' + S.photos.length + ' 张',
      '恐惧峰值：' + Math.round(S.fearMax) + ' / 100',
      '难度：' + (CFG.DIFF[S.diff] || CFG.DIFF.normal).name + (S.daily ? ' · 今日委托' : ''),
      '试睡日期：' + dailyTag()
    ];
    lines.forEach(function (t, i) { g.fillText(t, 56, 392 + i * 42); });
    g.fillStyle = '#5be1a0'; g.font = 'bold 26px monospace';
    g.fillText('尾款结算：¥' + (S.pay === undefined ? 2000 : S.pay), 56, 690);
    g.strokeStyle = '#d1463c'; g.lineWidth = 3;
    g.beginPath(); g.arc(560, 636, 62, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#d1463c'; g.font = 'bold 20px monospace';
    g.fillText('试睡', 534, 628); g.fillText('合格', 534, 656);
    g.fillStyle = '#5b656f'; g.font = '14px monospace';
    g.fillText('凶宅试睡员 · ciallo0721-cmd.top/xzssy/', 56, 856);
    var a = document.createElement('a');
    a.download = 'xzssy-report-' + dailyTag() + '.png';
    a.href = c.toDataURL('image/png');
    a.click();
    toast('分享图已保存到下载', 'good');
  }

  /* ---------------- 结算 ---------------- */
  function endRun(kind) {
    if (S.over) return;
    S.over = true; S.run = false;
    if (document.exitPointerLock) document.exitPointerLock();
    fadeTo(1);
    sfx.drone(true, 0.0);
    sfx.mute(true);

    var e = XZ.ENDINGS[kind] || XZ.ENDINGS.clear;
    if (kind === 'clear') {
      var all = S.sleptDeathBed && S.totalTasks >= 5;
      if (S.bg.special === 'revenge' && S.policeCalled) e = XZ.ENDINGS.revenge;
      else if (S.bg.special === 'encounter') e = XZ.ENDINGS.encounter;
      else if (!all) e = XZ.ENDINGS.timeout;
    }
    if (kind === 'dead') {
      if (S.deadReason === 'knife') {
        e = {
          title: '委托终止 · 现场',
          text: '警方在厨房找到你。\n刀柄上是你的指纹，刀口朝着你自己。\n\n' +
            '卷宗上写着"自杀"。\n只有一件事没人解释得清：\n' +
            '你右手是左撇子，但刀是从右侧切进去的。'
        };
      }
    }
    S.lastEnding = e;
    S.review = makeReview(kind);
    S.pay = S.review.pay;
    dexMark('endings', kind);
    // 每日挑战最佳纪录
    if (S.daily && kind === 'clear') {
      try {
        var bk = 'xz_daily_best_' + dailyTag();
        var prev = parseInt(localStorage.getItem(bk) || '0', 10);
        if (S.totalTasks > prev) localStorage.setItem(bk, String(S.totalTasks));
      } catch (err) { }
    }

    setTimeout(function () {
      $('hud').classList.add('hidden');
      $('sleep').classList.add('hidden');
      $('pause').classList.add('hidden');
      $('ending').classList.remove('hidden');
      $('endKicker').textContent = kind === 'dead' ? '委托终止 · 第 ' + S.day + ' 天' : '委托结束';
      $('endTitle').textContent = e.title;
      $('endText').textContent = maskWords(e.text) + '\n\n—— 公司评价 · ' + S.review.g + ' 级 ——\n' + maskWords(S.review.t);
      var areas = XZ.areasOf(S.map);
      $('endStats').innerHTML =
        '<span>宅子：<b>' + S.map.name + '</b></span>' +
        '<span>背景：<b>' + S.bg.ghost + ' · ' + S.bg.level + '</b></span>' +
        '<span>在宅天数：<b>' + S.day + ' / ' + CFG.DAYS + '</b></span>' +
        '<span>完成任务：<b>' + S.totalTasks + '</b></span>' +
        '<span>照片：<b>' + S.photos.length + '</b></span>' +
        '<span>恐惧峰值：<b>' + Math.round(S.fearMax) + '</b></span>' +
        '<span>尾款：<b>¥' + S.pay + '</b></span>' +
        (S.daily ? '<span>📅 今日委托 · 最佳 <b>' + (function () {
          try { return localStorage.getItem('xz_daily_best_' + dailyTag()) || S.totalTasks; } catch (er) { return S.totalTasks; }
        })() + '</b></span>' : '');
      // 公司评价短信留在手机里
      if (typeof gtag === 'function') {
        gtag('event', 'xzssy_end', { kind: kind, map: S.map.id, bg: S.bg.id, day: S.day });
      }
    }, 900);
  }

  /* ---------------- UI ---------------- */
  function updateHUD() {
    if (!S.map) return;
    if (S.nightmare) {
      $('dayLabel').textContent = '梦 魇';
      $('clockLabel').textContent = '剩余 ' + Math.max(0, Math.ceil(S.nmT)) + 's';
    } else {
      $('dayLabel').textContent = S.debugMode ? ('DEBUG · 第 ' + S.day + ' 天')
        : (S.daily ? '今日委托 · 第 ' + S.day + ' / ' + CFG.DAYS + ' 天' : ('第 ' + S.day + ' / ' + CFG.DAYS + ' 天'));
      $('clockLabel').textContent = clockText();
    }
    var used = Math.min(CFG.BARS, barsUsed());
    var bars = document.querySelectorAll('#barsBox .tbar');
    for (var i = 0; i < bars.length; i++) {
      bars[i].classList.toggle('full', i < used);
    }
    var tc = $('taskCount');
    if (tc) {
      var total = S.today.length;
      var done = S.today.filter(function (id) { return S.tasks[id]; }).length;
      tc.textContent = done + '/' + total;
    }
    // 输入诊断（?debug=1）
    if (S.debug) {
      var d = $('dbg');
      if (d) {
        d.classList.remove('hidden');
        d.textContent = [
          'lock ' + (locked ? 'Y' : 'N') + '   drag ' + (dragging ? 'Y' : 'N') +
          '   paused ' + (S.paused ? 'Y' : 'N') + '   touch ' + (touchMode ? 'Y' : 'N'),
          'yaw ' + S.yaw.toFixed(2) + '   pitch ' + S.pitch.toFixed(2) + '   fps ' + (S.fpsShown || '?'),
          'room ' + (S.room || '-')
        ].join('  |  ');
      }
    }

    // 手机小窗时间
    if (S.phoneOpen) {
      var ph = $('phTime');
      if (ph) ph.textContent = clockText();
    }

    // 任务进度文案（约每 0.5 秒比对一次，文字变了才动 DOM）
    S.tkN = (S.tkN || 0) + 1;
    if (S.tkN % 3 === 0) {
      var sig = S.today.map(function (id) {
        var t = XZ.TASKS.filter(function (q) { return q.id === id; })[0];
        return id + (S.tasks[id] ? '1' : '0') + (t ? taskSub(id, t) : '');
      }).join('|');
      if (sig !== S.taskSig) { S.taskSig = sig; renderTasks(); }
    }
  }

  function renderTasks() {
    var ul = $('taskList');
    if (!ul) return;
    ul.innerHTML = S.today.map(function (id) {
      var t = XZ.TASKS.filter(function (q) { return q.id === id; })[0];
      if (!t) return '';
      var sub = taskSub(id, t);
      return '<li class="' + (S.tasks[id] ? 'done' : '') + '">' +
        '<span class="tk">' + (S.tasks[id] ? '✓' : '□') + '</span>' +
        '<span>' + t.name + (sub ? '<span class="sub">' + sub + '</span>' : '') + '</span></li>';
    }).join('');
  }

  function taskSub(id, t) {
    var areas = XZ.areasOf(S.map);
    if (id === 'shoot') {
      var n = areas.filter(function (r) { return S.shotToday[r.id]; }).length;
      return '照片 ' + n + ' / ' + areas.length;
    }
    if (id === 'toilet') return '停留 ' + Math.min(5, S.toiletAcc).toFixed(1) + ' / 5 分钟';
    if (id === 'cook') return (S.cooked ? '已做好，去拍一张' : '还没开火');
    if (id === 'cameras') return '已架设 ' + Object.keys(S.cameras).length + ' / 3';
    if (id === 'allOn') {
      var need = ['电闸'].concat(S.hasTV ? ['电视'] : []).concat(S.hasPC ? ['电脑'] : []);
      var ok = [S.power ? '电闸' : ''].concat(S.hasTV && S.tvOn ? ['电视'] : []).concat(S.hasPC && S.pcOn ? ['电脑'] : []);
      return '已通电 ' + ok.filter(Boolean).length + ' / ' + need.length;
    }
    if (id === 'phone') return Math.min(30, S.phoneAcc).toFixed(0) + ' / 30 分钟';
    return '';
  }

  function renderHotbar() {
    var hb = $('hotbar');
    if (!hb) return;
    var map = [
      { em: '🔦', kb: 'F', name: '手电', act: S.torch ? 'on' : '', used: false },
      { em: '📷', kb: 'C', name: '相机', act: S.camMode ? 'on' : '', used: false },
      { em: '📱', kb: 'Q', name: '手机', act: '', used: false },
      { em: '📕', kb: 'H', name: '手册', act: '', used: false },
      { em: '🧿', kb: '1', name: '护符', act: '', used: !!used.amulet },
      { em: '🧂', kb: '2', name: '盐', act: '', used: !!used.salt },
      { em: '💊', kb: '3', name: '药', act: '', used: !!used.med },
      { em: '💰', kb: '', name: '现金', act: '', used: false }
    ];
    hb.innerHTML = map.map(function (s) {
      return '<div class="slot ' + (s.used ? 'used' : '') + ' ' + (s.act ? 'act' : '') + '">' +
        (s.kb ? '<span class="kb">' + s.kb + '</span>' : '') +
        '<span class="em">' + s.em + '</span><span>' + s.name + '</span></div>';
    }).join('');
  }

  function toast(txt, kind) {
    var t = $('toast');
    t.textContent = maskWords(txt);
    t.className = 'show ' + (kind || '');
    clearTimeout(S.toastT);
    S.toastT = setTimeout(function () { t.className = ''; }, 2600);
  }

  function subtitle(txt, dur) {
    var s = $('subtitle');
    s.textContent = maskWords(txt);
    s.classList.add('show');
    clearTimeout(S.subT);
    S.subT = setTimeout(function () { s.classList.remove('show'); }, (dur || 4) * 1000);
  }

  function flashScreen(a) {
    var f = $('flash');
    f.style.opacity = a;
    setTimeout(function () { f.style.opacity = 0; }, 90);
  }

  function fadeTo(a) {
    var f = $('fade');
    f.style.opacity = a;
  }

  function updateRoomTag(dt) {
    var rid = roomIdAt(S.pos.x, S.pos.z);
    if (rid && rid !== S.room) {
      S.room = rid;
      S.roomTagT = 2.0;
      var tag = $('roomTag');
      tag.textContent = roomName(rid);
      tag.classList.add('show');
    }
    if (S.roomTagT > 0) {
      S.roomTagT -= dt;
      if (S.roomTagT <= 0) $('roomTag').classList.remove('show');
    }
  }

  /* ---------------- 面板 ---------------- */
  function openPanel(title, html) {
    S.phoneOpen = false;
    $('panelTitle').textContent = title;
    $('panelBody').innerHTML = html;
    $('panel').classList.remove('hidden');
    S.paused = true;
    document.exitPointerLock && document.exitPointerLock();
  }
  function closePanel() {
    $('panel').classList.add('hidden');
    S.paused = false;
    S.phoneOpen = false;
    $('hud').classList.remove('hidden');
    clock.last = performance.now();
    requestLock();
  }

  function openManual() {
    var html = XZ.MANUAL.map(function (sec) {
      return '<h3>' + sec[0] + '</h3>' + sec[1].map(function (p) { return '<p>' + maskWords(p) + '</p>'; }).join('');
    }).join('');
    openPanel('培训手册 · 凶宅试睡操作规范', html);
  }

  function openPhone() {
    togglePhone(true);
  }

  /* ---------------- 手机 UI（可操作 · 包万物） ---------------- */
  var PH_APPS = [
    { id: 'torch',  em: '🔦', name: '手电' },
    { id: 'cam',    em: '📷', name: '相机' },
    { id: 'album',  em: '🖼️', name: '相册' },
    { id: 'manual', em: '📕', name: '手册' },
    { id: 'tasks',  em: '📋', name: '任务' },
    { id: 'msg',    em: '💬', name: '消息' },
    { id: 'radio',  em: '📻', name: '收音机' },
    { id: 'web',    em: '🌐', name: '浏览器' },
    { id: 'set',    em: '⚙️', name: '设置' }
  ];

  function togglePhone(force) {
    var open = (force === undefined) ? !S.phoneOpen : !!force;
    S.phoneOpen = open;
    $('phone').classList.toggle('hidden', !open);
    if (open) {
      // 解除指针锁定，否则鼠标事件全打在画布上，App 点不动
      if (document.pointerLockElement) document.exitPointerLock();
      sfx.buzz(0.1);
      renderPhone(S.phApp || 'msg');
      if (S.room && roomOf(S.room) && roomOf(S.room).type !== 'living' && hasTask('phone')) {
        toast('在客厅刷手机才算数');
      }
    } else {
      // 收起手机后把鼠标锁回画面
      if (S.run && !S.paused && !S.over) requestLock();
      // 手机收起时，报警按压计时清零
      S.policeAcc = 0;
    }
  }

  function renderPhone(app) {
    var apps = PH_APPS.slice();
    if (S.bg.special === 'revenge' && !S.policeCalled) {
      apps.push({ id: 'police', em: '🚨', name: '报警', danger: true });
    }
    $('phApps').innerHTML = apps.map(function (a) {
      var on = (a.id === 'torch' && S.torch) ? ' on' : '';
      return '<button class="ph-app' + on + '" data-app="' + a.id + '">' +
        '<span>' + a.em + '</span><i>' + a.name + '</i></button>';
    }).join('');

    $('phTime').textContent = clockText();
    $('phBat').textContent = '无服务 · 电量 ' + Math.max(6, 100 - S.day * 9) + '%';

    app = app || 'msg';
    S.phApp = app;
    var body = $('phBody');
    if (app === 'msg') {
      body.innerHTML =
        '<div class="ph-msg"><b>「公司」</b>记得每个区域都要拍到，尤其是厕所。<i>2 分钟前</i></div>' +
        '<div class="ph-msg"><b>「中介」</b>房子的事随时联系，尾款按合同走。<i>昨天 22:41</i></div>' +
        '<div class="ph-msg dim"><b>「系统」</b>当前无服务。你忽然想起来，这里确实收不到信号。<i>21:00</i></div>' +
        (S.review ? '<div class="ph-msg rev"><b>「公司 · 委托评价」</b>评级 ' + S.review.g + ' —— ' + maskWords(S.review.t) + '<i>尾款 ¥' + S.pay + '</i></div>' : '');
    } else if (app === 'radio') {
      // 收音机：三个台
      var chName = { ch1: 'FM 96.2 城市夜话（音乐）', ch2: 'AM 882 静电', ch3: 'FM 0.0 深夜台' };
      body.innerHTML =
        '<div class="ph-note">信号只有一格，但收音机收得到一些……别的东西。</div>' +
        ['ch1', 'ch2', 'ch3'].map(function (ch) {
          return '<button class="ph-big' + (S.radioCh === ch ? ' on' : '') + '" data-radio="' + ch + '">' +
            chName[ch] + (S.radioCh === ch ? ' · 播放中' : '') + '</button>';
        }).join('') +
        '<button class="ph-big" id="radioOff">关闭收音机</button>';
      body.querySelectorAll('[data-radio]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          radioPlay(btn.getAttribute('data-radio'));
          renderPhone('radio');
        });
      });
      $('radioOff').addEventListener('click', function () {
        radioStop();
        renderPhone('radio');
      });
    } else if (app === 'web') {
      // 断网浏览器彩蛋
      var errPool = [
        'ERR_NAME_NOT_RESOLVED —— 这个域名不存在。也可能存在，只是不在你这一侧。',
        'DNS_PROBE_FINISHED_NO_INTERNET —— 名字解析失败。这里连「名字」都收不到。',
        '检测到 6 台设备接入同一热点。你是一个人来的。',
        '连接超时。对端地址：1920.1885.0.1。',
        '证书无效。签发者：本屋。',
        '页面加载了 04:04:04 秒后中断。'
      ];
      var tries = S.webTries || 0;
      body.innerHTML =
        '<div class="ph-web-url">home.ciallo.work</div>' +
        '<div class="ph-web-404">404</div>' +
        '<div class="ph-note">' + (tries === 0 ? '无法连接到服务器。'
          : tries < 5 ? maskWords(errPool[Math.min(tries - 1, errPool.length - 1)])
          : '信号源追踪完成：1920.1885.0.1<br>——那是一台时光机的出厂编号。<br>它迟到了 36 年，还没到。<br><br>（再点也没有了。断网很彻底。）') + '</div>' +
        (tries < 5 ? '<button class="ph-big" id="webRetry">重试连接</button>' : '');
      var wr = $('webRetry');
      if (wr) wr.addEventListener('click', function () {
        S.webTries = tries + 1;
        sfx.buzz(0.2);
        renderPhone('web');
      });
    } else if (app === 'tasks') {
      body.innerHTML = '<div class="ph-tasks">' + S.today.map(function (id) {
        var t = XZ.TASKS.filter(function (q) { return q.id === id; })[0];
        if (!t) return '';
        return '<div class="ph-task' + (S.tasks[id] ? ' done' : '') + '">' +
          '<span>' + (S.tasks[id] ? '✓' : '□') + '</span>' + t.name + '</div>';
      }).join('') + '</div>';
    } else if (app === 'set') {
      body.innerHTML =
        '<div class="ph-setrow"><span>灵敏度</span>' +
        '<input id="phSens" type="range" min="0.4" max="2.4" step="0.1" value="' + S.sens + '"></div>' +
        '<label class="ph-setrow chk"><input type="checkbox" id="phStream"' + (S.streamer ? ' checked' : '') + '>' +
        '<span>主播模式（敏感词→❤💥🔴）</span></label>' +
        '<button class="ph-quit" id="phQuit">放弃委托</button>';
      $('phSens').addEventListener('input', function (e) {
        S.sens = parseFloat(e.target.value) || 1;
        var sr = $('sensRange'); if (sr) sr.value = S.sens;
      });
      $('phStream').addEventListener('change', function (e) { setStreamer(e.target.checked); });
      $('phQuit').addEventListener('click', function () {
        togglePhone(false);
        endRun('quit');
      });
    } else if (app === 'cam') {
      // 相机控制页：开取景器 / 夜视开关
      body.innerHTML =
        '<button class="ph-big" id="phCamOpen">' + (S.camMode ? '取景器已开启' : '📷 开启取景器') + '</button>' +
        '<button class="ph-big nv' + (S.nightVision ? ' on' : '') + '" id="phNvToggle">🌃 夜视' + (S.nightVision ? '（开）' : '（关）') + '</button>' +
        '<div class="ph-note">夜视：黑暗里看得清，但它也更容易注意到你（事件更频繁）。</div>';
      $('phCamOpen').addEventListener('click', function () {
        togglePhone(false);
        toggleCam(true);
        if (S.nightVision) $('vfInfo').textContent = '夜视中 · 它更容易注意到你 · N 键关闭';
      });
      $('phNvToggle').addEventListener('click', function () {
        toggleNightVision();
        renderPhone('cam');
      });
    } else if (app === 'torch') {
      body.innerHTML = '<div class="ph-note">' + (S.torch ? '手电筒开启中。' : '手电筒已关闭。') + '点上面的图标切换。</div>';
    }
  }

  function bindPhoneUI() {
    if (S.phoneUIBound) return;
    S.phoneUIBound = true;

    // App 点按（事件委托，按钮每次重绘也没关系）
    $('phApps').addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b || !S.phoneOpen) return;
      var id = b.getAttribute('data-app');
      if (id === 'torch') { toggleTorch(); renderPhone('torch'); }
      else if (id === 'cam') { togglePhone(false); toggleCam(true); }
      else if (id === 'album') { togglePhone(false); openAlbum(); }
      else if (id === 'manual') { togglePhone(false); openManual(); }
      else if (id === 'cam') { renderPhone('cam'); }
      else if (id === 'police') { /* 按住 2 秒由 pointerdown 处理 */ }
      else renderPhone(id);
    });

    // 报警：按住 2 秒才拨出（复仇线专属机制）
    var policeT = null;
    $('phApps').addEventListener('pointerdown', function (e) {
      var b = e.target.closest('button');
      if (!b || b.getAttribute('data-app') !== 'police') return;
      b.classList.add('holding');
      policeT = setTimeout(function () {
        policeT = null;
        b.classList.remove('holding');
        togglePhone(false);
        callPolice();
      }, 2000);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
      $('phApps').addEventListener(ev, function (e) {
        var b = e.target.closest('button');
        if (!b || b.getAttribute('data-app') !== 'police') return;
        if (policeT) {
          clearTimeout(policeT);
          policeT = null;
          b.classList.remove('holding');
          toast('按住 2 秒才能拨出');
        }
      });
    });

    // 收起按钮
    $('phHome').addEventListener('click', function () { togglePhone(false); });
  }

  function openAlbum() {
    var html;
    if (!S.photos.length) {
      html = '<div class="photo-grid"><div class="empty">还没有照片。举起相机（C），左键快门。</div></div>';
    } else {
      html = '<div class="photo-grid">' + S.photos.slice().reverse().map(function (p) {
        return '<figure>' +
          (p.url ? '<img src="' + p.url + '" alt="' + p.name + '">' : '<div style="height:90px;display:flex;align-items:center;justify-content:center;color:#5b656f;font-size:10px">无法读取画面</div>') +
          '<figcaption><span>' + p.name + '</span><span>D' + p.day + ' ' + p.clock + '</span></figcaption></figure>';
      }).join('') + '</div>';
    }
    openPanel('取证相册 · ' + S.photos.length + ' 张', html);
  }

  /* ---------------- 收音机 ---------------- */
  function radioPlay(ch) {
    sfx.radio(ch);
    S.radioCh = ch;
    if (ch === 'ch3') {
      // 深夜台：一次性灵异事件
      S.fear = clamp(S.fear + 6, 0, 100);
      subtitle(pick([
        '深夜台在念寻人启事：「……最后一次出现是在梧桐巷，特征：粉色的外套。」',
        '「……如有知情者，请联系——」它念到一半，换了一首很旧的歌。',
        '深夜台只有杂音。杂音里有人在数数。数到某个年龄就停了。'
      ]), 5);
      dm('radio', '深夜台别听！！');
    } else {
      toast(ch === 'ch1' ? '收音机：FM 96.2 城市夜话' : '收音机：AM 882（全是静电）');
    }
  }
  function radioStop() {
    sfx.radioOff();
    S.radioCh = null;
    toast('收音机关了');
  }

  function setPause(on) {
    S.paused = on;
    $('pause').classList.toggle('hidden', !on);
    if (!on) { clock.last = performance.now(); requestLock(); }
    else document.exitPointerLock && document.exitPointerLock();
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    $('loading').classList.add('hidden');
    // three.js 必须已加载
    if (typeof THREE === 'undefined') {
      $('loading').classList.remove('hidden');
      $('loading').textContent = 'three.js 加载失败，刷新试试';
      return;
    }
    initDebug();
    rollRun();
    renderIntro();
    // 主播模式开关（简报页 + 暂停菜单，元素一直都在，boot 时就绑）
    ['strIntro', 'strPause'].forEach(function (id) {
      var el = $(id);
      if (!el || el.__strBound) return;
      el.__strBound = 1;
      el.checked = !!S.streamer;
      el.addEventListener('change', function (e) { setStreamer(e.target.checked); });
    });
    var si = $('strIntro');
    if (si) si.checked = !!S.streamer;
    // 难度选择 + 今日委托（简报页元素开局前就要能点）
    document.querySelectorAll('#diffChips input').forEach(function (r) {
      r.checked = (r.value === S.diff);
      if (!r.__diffBound) {
        r.__diffBound = 1;
        r.addEventListener('change', function (e) {
          S.diff = e.target.value;
          try { localStorage.setItem('xz_diff', S.diff); } catch (er) { }
          toast('难度：' + (CFG.DIFF[S.diff] || CFG.DIFF.normal).name + '（下一局生效）', 'good');
        });
      }
    });
    var db = $('dailyBtn');
    if (db) {
      db.textContent = S.daily ? '📅 今日委托中' : '📅 今日委托';
      if (!db.__dailyBound) {
        db.__dailyBound = 1;
        db.addEventListener('click', function () {
          var u = new URL(location.href);
          if (S.daily) u.searchParams.delete('daily');
          else u.searchParams.set('daily', '1');
          location.href = u.toString();
        });
      }
    }
    $('startBtn').addEventListener('click', function () {
      if (S.started) return;
      startRun();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  /* 调试接口（控制台/自动化测试用） */
  /* ---------------- 外挂菜单（调试面板）----------------
     反引号 ` 或右下角 🛠 开关。全局可用（简报页也能换建筑）。 */
  var DBG_GHOSTS = { jps: 'lurk', run: 'chase', spad: 'crawl', mead: 'shamble', surprise: 'hunt' };
  function dbgNeedRun() {
    if (!S.house) { toast('先进一局再玩这个', ''); return false; }
    return true;
  }
  function dbgJump(dream) {
    if (!dbgNeedRun()) return;
    S.dreamForce = dream;
    endNight(true);
    toast('强制梦境：' + dream + '（点「睡下一晚」进入）', 'good');
  }
  function initDebug() {
    if ($('dbgMenu')) return;
    var d = document.createElement('div');
    d.id = 'dbgMenu';
    d.innerHTML =
      '<div class="dbg-title" id="dbgTitleBar"><span class="dbg-tname">⛧ 外挂控制台.exe</span>' +
      '<button class="dbg-close" id="dbgMenuClose">✕</button></div>' +
      '<div class="dbg-body">' +
      '<div class="dbg-lab">鬼（` 开关本窗口）</div><div class="dbg-grid">' +
      '<button data-act="haunt">随机刷鬼</button>' +
      '<button data-act="g-jps">jps突脸</button>' +
      '<button data-act="g-run">run追逐</button>' +
      '<button data-act="g-spad">spad攀爬</button>' +
      '<button data-act="g-mead">mead摇晃</button>' +
      '<button data-act="g-surprise">surprise</button>' +
      '<button data-act="noGhost">去掉鬼</button>' +
      '<button data-act="jump">突脸测试</button>' +
      '</div>' +
      '<div class="dbg-lab">NPC</div><div class="dbg-grid">' +
      '<button data-act="npc-azhe">阿哲</button>' +
      '<button data-act="npc-prev">上一任</button>' +
      '<button data-act="npc-clear">清除NPC</button>' +
      '</div>' +
      '<div class="dbg-lab">梦境</div><div class="dbg-grid">' +
      '<button data-act="d-good">好梦</button>' +
      '<button data-act="d-fake">假醒</button>' +
      '<button data-act="d-nightmare">噩梦</button>' +
      '<button data-act="skipNight">跳过今晚</button>' +
      '</div>' +
      '<div class="dbg-lab">状态</div><div class="dbg-grid">' +
      '<button data-act="fearUp">恐惧+30</button>' +
      '<button data-act="fear0">恐惧清零</button>' +
      '<button data-act="safe">安全+20</button>' +
      '<button data-act="timeSkip">快进1小时</button>' +
      '</div>' +
      '<div class="dbg-lab">换建筑（重载）</div>' +
      '<select id="dbgMap"></select>' +
      '<select id="dbgBg"></select>' +
      '<button data-act="rebuild" style="width:100%;margin-top:4px">⟳ 载入所选</button>' +
      '<div class="dbg-lab">杂项</div><div class="dbg-grid">' +
      '<button data-act="dm">弹幕</button>' +
      '<button data-act="radio">深夜电台</button>' +
      '<button data-act="nv">夜视</button>' +
      '<button data-act="dex">图鉴</button>' +
      '<button data-act="card">分享卡</button>' +
      '<button data-act="dawn">清晨快进</button>' +
      '</div>';
    document.body.appendChild(d);
    var btn = document.createElement('button');
    btn.id = 'dbgMenuBtn';
    btn.textContent = '🛠';
    btn.title = '外挂菜单（` 键）';
    document.body.appendChild(btn);

    // 下拉框：地图 + 背景
    var ms = $('dbgMap'), bs = $('dbgBg');
    XZ.MAPS.forEach(function (m) {
      var o = document.createElement('option');
      o.value = m.id; o.textContent = m.id + (m.name ? ' · ' + m.name : '');
      ms.appendChild(o);
    });
    XZ.BGS.forEach(function (b) {
      var o = document.createElement('option');
      o.value = b.id; o.textContent = b.id + ' · ' + (b.title || '').slice(0, 14);
      bs.appendChild(o);
    });
    ms.value = S.map ? S.map.id : ms.value;
    bs.value = S.bg ? S.bg.id : bs.value;

    function toggle() {
      var open = !d.classList.contains('open');
      d.classList.toggle('open', open);
      S.dbgOpen = open;
      if (open) {
        // 解除指针锁定，否则鼠标事件全打在画布上，按钮点不动（同手机 UI 的坑）
        if (document.pointerLockElement) document.exitPointerLock();
      } else if (S.run && !S.paused && !S.over) {
        requestLock();
      }
    }
    // 标题栏拖拽（像窗口一样拖走）
    var tb = $('dbgTitleBar');
    tb.addEventListener('pointerdown', function (e) {
      if (e.target.id === 'dbgMenuClose') return;
      var sx = e.clientX - d.offsetLeft, sy = e.clientY - d.offsetTop;
      function mv(ev) {
        d.style.left = clamp(ev.clientX - sx, 0, window.innerWidth - 80) + 'px';
        d.style.top = clamp(ev.clientY - sy, 0, window.innerHeight - 40) + 'px';
        d.style.right = 'auto';
      }
      function up() {
        document.removeEventListener('pointermove', mv);
        document.removeEventListener('pointerup', up);
      }
      document.addEventListener('pointermove', mv);
      document.addEventListener('pointerup', up);
      e.preventDefault();
    });
    btn.addEventListener('click', toggle);
    $('dbgMenuClose').addEventListener('click', toggle);
    document.addEventListener('keydown', function (e) {
      if (e.code === 'Backquote') { e.preventDefault(); toggle(); }
    });

    d.addEventListener('click', function (e) {
      var act = e.target.getAttribute && e.target.getAttribute('data-act');
      if (!act) return;
      if (act !== 'rebuild' && act !== 'dawn' && !dbgNeedRun() && act.indexOf('npc') !== 0 && act !== 'dex' && act !== 'card') return;
      switch (act) {
        case 'haunt': haunt(); break;
        case 'noGhost':
          if (S.ghost) { S.ghost.group.visible = false; S.ghost.t = 0; toast('鬼已收走', 'good'); }
          break;
        case 'jump': jumpscare('debug'); break;
        case 'npc-azhe': spawnNPC('azhe', 'living'); toast('阿哲来了', 'good'); break;
        case 'npc-prev': spawnNPC('prev', 'hall'); toast('上一任来了', 'good'); break;
        case 'npc-clear': clearNPCs(); toast('NPC 清空', 'good'); break;
        case 'd-good': dbgJump('good'); break;
        case 'd-fake': dbgJump('fake'); break;
        case 'd-nightmare': dbgJump('nightmare'); break;
        case 'skipNight':
          S.ghost && (S.ghost.group.visible = false);
          nextDay(); toast('时间跳跃：第 ' + S.day + ' 天', 'good');
          break;
        case 'fearUp': S.fear = clamp(S.fear + 30, 0, 100); break;
        case 'fear0': S.fear = 0; break;
        case 'safe': S.safe = (S.safe || 0) + 20; toast('安全时长 +20', 'good'); break;
        case 'timeSkip': S.t += 3600; break;
        case 'rebuild': {
          var u = new URL(location.href);
          u.searchParams.set('map', $('dbgMap').value);
          u.searchParams.set('bg', $('dbgBg').value);
          location.href = u.toString();
          break;
        }
        case 'dm': dm('debug'); break;
        case 'radio': radioPlay('ch3'); break;
        case 'nv': toggleNightVision(); break;
        case 'dex': openDex(); break;
        case 'card': drawShareCard(); break;
        case 'dawn': S.dawnT = 0.5; S.day = Math.max(S.day, 2); toast('清晨渐变系数 0.5', 'good'); break;
      }
    });
    // 五鬼按钮走独立 data-act 前缀
    d.addEventListener('click', function (e) {
      var act = e.target.getAttribute && e.target.getAttribute('data-act') || '';
      if (DBG_GHOSTS[act.replace('g-', '')] && act.indexOf('g-') === 0) {
        if (!dbgNeedRun()) return;
        spawnSpectre(S.bg, { mode: DBG_GHOSTS[act.slice(2)], dur: 30 });
        toast('刷出：' + act.slice(2), 'good');
      }
    });
  }

  window.__xzAPI = {
    haunt: haunt, spawnSpectre: spawnSpectre, jumpscare: jumpscare,
    startNightmare: startNightmare, wakeFromNightmare: wakeFromNightmare,
    endNight: endNight, onSleepNext: onSleepNext, runFakeWake: runFakeWake,
    setDream: function (t) { S.dreamForce = t; S.dream = t; },
    radioPlay: radioPlay, radioStop: radioStop,
    toggleNightVision: toggleNightVision, openDex: openDex,
    drawShareCard: drawShareCard, dm: dm,
    spawnNPC: spawnNPC, clearNPCs: clearNPCs,
    getDawn: function () { return S.dawnT || 0; }
  };

})();
