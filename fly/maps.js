"use strict";
/* ============================================================
   Fly · maps.js — 6 张地图构建器
   每张图返回：碰撞盒 / 地面高度函数 / 出生点 / 天空雾灯 / 每帧更新
   ============================================================ */
window.FL = window.FL || {};
(function (FL) {

  /* ---------- 小工具 ---------- */
  // 固定种子伪随机
  function rng(seed) {
    let s = seed;
    return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  }
  const lam = (c) => new THREE.MeshLambertMaterial({ color: c });
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // 简单格纹地面纹理（canvas 生成，避免外部资源）
  function gridTex(base, line, tile) {
    const c = document.createElement('canvas'); c.width = 128; c.height = 128;
    const x = c.getContext('2d');
    x.fillStyle = base; x.fillRect(0, 0, 128, 128);
    x.strokeStyle = line; x.lineWidth = 3;
    x.strokeRect(0, 0, 128, 128);
    x.beginPath(); x.moveTo(64, 0); x.lineTo(64, 128); x.moveTo(0, 64); x.lineTo(128, 64);
    x.globalAlpha = 0.35; x.stroke();
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.NearestFilter;
    t.repeat.set(tile, tile);
    return t;
  }

  /* ---------- 建筑块注册器 ----------
     每个静态网格：关掉矩阵自动更新；碰撞盒单独 push */
  function Builder(colliders) {
    this.colliders = colliders;
    this.group = new THREE.Group();
  }
  Builder.prototype.box = function (w, h, d, x, y, z, mat, solid) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.updateMatrix(); m.matrixAutoUpdate = false;
    this.group.add(m);
    if (solid !== false) this.colliders.push({ x1: x - w / 2, y1: y - h / 2, x2: x + w / 2, y2: y + h / 2, z1: z - d / 2, z2: z + d / 2 });
    return m;
  };
  Builder.prototype.cyl = function (r, h, x, y, z, mat, seg) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg || 10), mat);
    m.position.set(x, y, z);
    m.updateMatrix(); m.matrixAutoUpdate = false;
    this.group.add(m);
    this.colliders.push({ x1: x - r, y1: y - h / 2, x2: x + r, y2: y + h / 2, z1: z - r, z2: z + r });
    return m;
  };

  // 返航点光圈
  function homeMarker(scene, hx, hz, groundY) {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.3, 0.08, 8, 32),
      new THREE.MeshBasicMaterial({ color: 0x4ade80 }));
    ring.rotation.x = Math.PI / 2; ring.position.y = 0.2;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 3.2, 6),
      new THREE.MeshBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.45 }));
    pole.position.y = 1.6;
    g.add(ring, pole);
    g.position.set(hx, groundY, hz);
    g.updateMatrix(); g.matrixAutoUpdate = false;
    scene.add(g);
  }

  const MAPS = {};

  /* ============================================================
     1. CS 战场 —— 复刻 /CS/ 风格：沙色地面 + 中央大楼 + 功能楼 + 柱子
     ============================================================ */
  MAPS.cs = {
    name: 'CS 战场', half: 300, minimapScale: 0.24, spawnYaw: 0,
    build(scene) {
      const colliders = [];
      const B = new Builder(colliders);
      const HALF = 300;

      // 地面：三块分区色（学 CS 的敌区/中场/我方）
      const mkGround = (z, color) => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(600, 200), lam(color));
        m.rotation.x = -Math.PI / 2; m.position.set(0, 0, z);
        m.updateMatrix(); m.matrixAutoUpdate = false;
        scene.add(m);
      };
      mkGround(-200, 0xc9b490); mkGround(0, 0xd8c8a8); mkGround(200, 0xbecbe0);

      const wallMat = lam(0xe4e8ee);
      const boundMat = lam(0xcfd6e0);

      // 边界围墙（高到 8m，防止无人机飞出去太没边）
      [[0, -HALF, 602, 2], [0, HALF, 602, 2], [-HALF, 0, 2, 602], [HALF, 0, 2, 602]]
        .forEach(([x, z, w, d]) => B.box(w, 8, d, x, 4, z, boundMat));

      // 柱子掩体 24 根
      { const rnd = rng(42); const pts = []; let guard = 0;
        while (pts.length < 24 && guard++ < 400) {
          const x = Math.round((rnd() - 0.5) * 540), z = Math.round((rnd() - 0.5) * 540);
          if (Math.hypot(x, z) < 60) continue;
          if (pts.some(p => Math.hypot(p[0] - x, p[1] - z) < 34)) continue;
          pts.push([x, z]);
        }
        const pmats = [lam(0xd8ecff), lam(0xb8cfe0), lam(0xd0a0a0)];
        pts.forEach(([x, z], i) => B.cyl(1.8, 7, x, 3.5, z, pmats[i % 3], 12));
      }

      // 功能楼：四面墙 + 南门洞
      function house(bx, bz, w, d, h) {
        const t = 1, hw = w / 2, hd = d / 2, door = 5;
        const seg = (x, z, sw, sd) => B.box(sw, h, sd, x, h / 2, z, wallMat);
        seg(bx, bz + hd, w, t); seg(bx + hw, bz, t, d); seg(bx - hw, bz, t, d);
        const side = hw - door / 2;
        seg(bx - (hw + door / 2) / 2, bz - hd, side, t);
        seg(bx + (hw + door / 2) / 2, bz - hd, side, t);
      }
      { const rnd = rng(777); const pts = []; let guard = 0;
        while (pts.length < 16 && guard++ < 500) {
          const x = Math.round((rnd() - 0.5) * 500), z = Math.round((rnd() - 0.5) * 500);
          if (Math.hypot(x, z) < 85) continue;
          if (pts.some(p => Math.hypot(p[0] - x, p[1] - z) < 42)) continue;
          pts.push([x, z]);
        }
        pts.forEach(([x, z], i) => house(x, z, 12 + (i % 3) * 4, 12, i % 3 === 2 ? 8 : 3.6));
      }

      // 中央大楼：100×100 空心筒，4 层楼板（0/6.25/12.5/18.75/顶25）
      { const t = 1.2, hw = 50;
        const seg = (x, z, sw, sd, h, y) => B.box(sw, h, sd, x, (y || 0) + h / 2, z, wallMat);
        // 四面墙：底层留 20m 宽门洞（飞进去）
        seg(-(hw + 10) / 2, -hw, hw - 10, t, 25); seg((hw + 10) / 2, -hw, hw - 10, t, 25);
        seg(-(hw + 10) / 2, hw, hw - 10, t, 25); seg((hw + 10) / 2, hw, hw - 10, t, 25);
        seg(-hw, 0, t, 100, 25); seg(hw, 0, t, 100, 25);
        // 楼板：留 20×20 天井（中心），可从门洞飞进来螺旋上楼
        [[0, 6.25], [0, 12.5], [0, 18.75], [0, 25]].forEach(([, y]) => {
          const L = 100, a = 10; // 天井半宽 10
          // 四块拼出带天井的楼板
          B.box(L, 0.5, a, 0, y, -hw + a / 2, boundMat);
          B.box(L, 0.5, a, 0, y, hw - a / 2, boundMat);
          B.box(a, 0.5, L - 2 * a, -hw + a / 2, y, 0, boundMat);
          B.box(a, 0.5, L - 2 * a, hw - a / 2, y, 0, boundMat);
        });
      }

      scene.add(B.group);
      homeMarker(scene, 0, 0, 0);
      return {
        colliders,
        groundAt: () => 0,
        spawn: { x: 0, y: 2.5, z: 120 },
        home: { x: 0, z: 0 },
        sky: 0x9fc5e8, fog: null, ambient: 0.85, dir: 0.6,
        windAt: null
      };
    }
  };

  /* ============================================================
     2. HRAI 黑暗竞技场 —— 200×200 浓雾 + 钥匙点缀
     ============================================================ */
  MAPS.hrai = {
    name: 'HRAI 黑暗竞技场', half: 100, minimapScale: 0.66, spawnYaw: 0,
    build(scene) {
      const colliders = [];
      const B = new Builder(colliders);
      const HALF = 100;

      const g = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), lam(0x2a3038));
      g.rotation.x = -Math.PI / 2; g.updateMatrix(); g.matrixAutoUpdate = false;
      scene.add(g);

      const wallMat = lam(0x3c4654);
      // 边界 + 北墙两段留缺口（还原 HRAI 墙位）
      [[0, -HALF, 202, 1.5], [0, HALF, 202, 1.5], [-HALF, 0, 1.5, 202], [HALF, 0, 1.5, 202]]
        .forEach(([x, z, w, d]) => B.box(w, 6, d, x, 3, z, wallMat));
      B.box(26, 4, 1.5, -26, 2, -HALF, wallMat);
      B.box(26, 4, 1.5, 26, 2, -HALF, wallMat);

      // 柱子 14 根 + 板条箱 26 个 + 高墙 6 面
      { const rnd = rng(2024);
        const pm = lam(0x4a5868);
        for (let i = 0; i < 14; i++) B.cyl(1.5, 6, (rnd() - 0.5) * 170, 3, (rnd() - 0.5) * 170, pm, 10);
        const cm = lam(0x5a4a34);
        for (let i = 0; i < 26; i++) {
          const s = 1.2 + rnd() * 0.8;
          B.box(s, s, s, (rnd() - 0.5) * 170, s / 2, (rnd() - 0.5) * 170, cm);
        }
        const hm = lam(0x36414e);
        for (let i = 0; i < 6; i++) {
          const x = (rnd() - 0.5) * 150, z = (rnd() - 0.5) * 150, a = rnd() < 0.5;
          B.box(a ? 16 : 1, 8, a ? 1 : 16, x, 4, z, hm);
        }
      }

      // 发光钥匙 8 枚（纯装饰，HRAI 风味）
      const keyGroup = new THREE.Group();
      const km = new THREE.MeshBasicMaterial({ color: 0xffd45a });
      const keyPos = [];
      for (let i = 0; i < 8; i++) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.12), km);
        const p = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.09, 6, 14), km);
        p.position.x = 0.5;
        m.add(p);
        const x = (i % 4 - 1.5) * 40 + 10, z = (Math.floor(i / 4) - 0.5) * 60;
        const y = 2.5 + (i % 3) * 2;
        m.position.set(x, y, z);
        keyPos.push(m);
        keyGroup.add(m);
      }
      scene.add(keyGroup);

      scene.add(B.group);
      homeMarker(scene, 0, 40, 0);
      return {
        colliders,
        groundAt: () => 0,
        spawn: { x: 0, y: 2.5, z: 40 },
        home: { x: 0, z: 40 },
        sky: 0x10161e, fog: { color: 0x1c242e, near: 8, far: 46 },
        ambient: 0.5, dir: 0.25,
        windAt: null,
        update(t) { keyGroup.rotation.y = t * 0.6; keyPos.forEach((m, i) => { m.rotation.y = t * 2 + i; }); }
      };
    }
  };

  /* ============================================================
     3. ghost 凶宅室内 —— 直接用 /xzssy/ 的户型数据 (m1 城郊两居)
     ============================================================ */
  MAPS.ghost = {
    name: 'ghost 凶宅室内', half: null, minimapScale: 5.6, spawnYaw: 0,
    build(scene) {
      const colliders = [];
      const B = new Builder(colliders);
      const map = window.XZ.MAPS[0];          // 城郊两居 · 201 室
      const grid = window.XZ.makeGrid(map);
      const W = map.w, H = map.h;
      const WALL_H = 2.7, T = 0.22;
      // 格子坐标 → 世界坐标（格子 1m，中心对齐原点）
      const wx = (gx) => gx - W / 2 + 0.5;
      const wz = (gy) => gy - H / 2 + 0.5;

      const wallMat = lam(0xd8d2c4);
      const ceilMat = lam(0xbfb8aa);

      // 房间地板（按 xzssy 房间色）
      map.rooms.forEach(r => {
        const meta = window.XZ.roomMeta(r);
        const m = new THREE.Mesh(new THREE.PlaneGeometry(r.w, r.h), lam(meta.floor));
        m.rotation.x = -Math.PI / 2;
        m.position.set(wx(r.x + r.w / 2 - 0.5) - 0 + wx(0) * 0, 0.02, wz(r.y + r.h / 2 - 0.5));
        // 上面用 0.5 偏移的中心：直接算中心
        m.position.set((r.x + r.w / 2) - W / 2, 0.02, (r.y + r.h / 2) - H / 2);
        m.updateMatrix(); m.matrixAutoUpdate = false;
        scene.add(m);
        // 天花板（露天阳台除外）
        if (!meta.open) {
          const c = new THREE.Mesh(new THREE.PlaneGeometry(r.w, r.h), ceilMat);
          c.rotation.x = Math.PI / 2;
          c.position.set((r.x + r.w / 2) - W / 2, WALL_H, (r.y + r.h / 2) - H / 2);
          c.updateMatrix(); c.matrixAutoUpdate = false;
          scene.add(c);
          colliders.push({
            x1: r.x - W / 2, y1: WALL_H, z1: r.y - H / 2,
            x2: r.x + r.w - W / 2, y2: WALL_H + 0.4, z2: r.y + r.h - H / 2
          });
        }
      });

      // 墙体：遍历每个房间格子的四邻，邻居是实心墙(null/出界)才砌墙。
      // 邻居是房间或门格('door')都是通路 → 不砌，门洞才打得开
      const isOpen = (x, y) => {
        const v = grid.roomIdAt(x, y);
        return !!v;   // 房间 id 或 'door' 都算开放
      };
      map.rooms.forEach(r => {
        for (let y = r.y; y < r.y + r.h; y++) {
          for (let x = r.x; x < r.x + r.w; x++) {
            // 左
            if (!isOpen(x - 1, y)) B.box(T, WALL_H, 1 + T, wx(x) - 0.5, WALL_H / 2, wz(y), wallMat);
            // 右
            if (!isOpen(x + 1, y)) B.box(T, WALL_H, 1 + T, wx(x) + 0.5, WALL_H / 2, wz(y), wallMat);
            // 上(z-)
            if (!isOpen(x, y - 1)) B.box(1 + T, WALL_H, T, wx(x), WALL_H / 2, wz(y) - 0.5, wallMat);
            // 下(z+)
            if (!isOpen(x, y + 1)) B.box(1 + T, WALL_H, T, wx(x), WALL_H / 2, wz(y) + 0.5, wallMat);
          }
        }
      });

      // 门框提示条（方便看哪里能过）
      const doorMat = new THREE.MeshBasicMaterial({ color: 0x7ecbff, transparent: true, opacity: 0.55 });
      grid.doors.forEach(d => {
        const m = new THREE.Mesh(
          d.axis === 'x' ? new THREE.BoxGeometry(1, 0.08, 1) : new THREE.BoxGeometry(1, 0.08, 1),
          doorMat);
        m.position.set(wx(d.x), 0.06, wz(d.y));
        m.updateMatrix(); m.matrixAutoUpdate = false;
        scene.add(m);
      });

      scene.add(B.group);

      const sx = map.spawn.x - W / 2 + 0.5, sz = map.spawn.y - H / 2 + 0.5;
      homeMarker(scene, sx, sz, 0);
      return {
        colliders,
        groundAt: () => 0,
        spawn: { x: sx, y: 1.3, z: sz },
        home: { x: sx, z: sz },
        sky: 0x0c0c10, fog: { color: 0x3a352c, near: 5, far: 34 },
        ambient: 1.15, dir: 0.3,
        windAt: null
      };
    }
  };

  /* ============================================================
     4. windy 山谷 —— 800×800 程序化地形 + 阵风
     ============================================================ */
  function windyHeight(x, z) {
    const d = Math.abs(z);
    const t = Math.min(1, d / 360);
    const ridge = Math.pow(t, 2.2) * 150;
    let n = Math.sin(x * 0.013 + z * 0.009) * 9
          + Math.sin(x * 0.041) * Math.cos(z * 0.033) * 6
          + Math.sin(z * 0.06 + x * 0.02) * 3.5;
    n *= 0.25 + 0.75 * Math.min(1, d / 180);
    return ridge + n;
  }
  MAPS.windy = {
    name: 'windy 山谷', half: 400, minimapScale: 0.19, spawnYaw: Math.PI / 2,
    build(scene) {
      const colliders = [];
      const HALF = 400;

      // 地形网格 + 顶点色
      const SEG = 110;
      const geo = new THREE.PlaneGeometry(800, 800, SEG, SEG);
      geo.rotateX(-Math.PI / 2);
      const pos = geo.attributes.position;
      const colors = new Float32Array(pos.count * 3);
      const cGrass = [0.36, 0.55, 0.30], cRock = [0.48, 0.46, 0.42], cSnow = [0.92, 0.94, 0.96];
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), z = pos.getZ(i);
        const h = windyHeight(x, z);
        pos.setY(i, h);
        let c;
        if (h > 95) c = cSnow;
        else if (h > 45) { const t = (h - 45) / 50; c = cRock.map((v, k) => v + (cSnow[k] - v) * t * 0.6); }
        else { const t = h / 45; c = cGrass.map((v, k) => v + (cRock[k] - v) * t * 0.8); }
        colors[i * 3] = c[0]; colors[i * 3 + 1] = c[1]; colors[i * 3 + 2] = c[2];
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      const terrain = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
      terrain.updateMatrix(); terrain.matrixAutoUpdate = false;
      scene.add(terrain);

      // 山谷里的几棵松树 + 岩石
      const B = new Builder(colliders);
      { const rnd = rng(888);
        const trunk = lam(0x6a4a2e), leaf = lam(0x2e6a3a), rock = lam(0x8a8a90);
        for (let i = 0; i < 70; i++) {
          const x = (rnd() - 0.5) * 700, z = (rnd() - 0.5) * 700;
          const h = windyHeight(x, z);
          if (h > 40 || Math.hypot(x, z) < 30) continue;
          const th = 3 + rnd() * 3;
          const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.4, th, 6), trunk);
          tr.position.set(x, h + th / 2, z); tr.updateMatrix(); tr.matrixAutoUpdate = false;
          const lf = new THREE.Mesh(new THREE.ConeGeometry(1.8 + rnd(), 4 + rnd() * 3, 7), leaf);
          lf.position.set(x, h + th + 1.5, z); lf.updateMatrix(); lf.matrixAutoUpdate = false;
          B.group.add(tr, lf);
          colliders.push({ x1: x - 0.4, y1: h, x2: x + 0.4, y2: h + th + 3, z1: z - 0.4, z2: z + 0.4 });
        }
        for (let i = 0; i < 26; i++) {
          const x = (rnd() - 0.5) * 700, z = (rnd() - 0.5) * 700;
          const h = windyHeight(x, z);
          if (Math.hypot(x, z) < 25) continue;
          const s = 1.5 + rnd() * 2.5;
          B.box(s, s * 0.7, s, x, h + s * 0.35, z, rock);
        }
      }
      scene.add(B.group);

      // 风场：基础风 + 随机阵风（8~14 秒一阵）
      let gust = { t0: -10, dur: 0, dirX: 0, dirZ: 0, power: 0 };
      function windAt(t, dronePos) {
        if (t > gust.t0 + gust.dur + 6 + Math.random() * 8) {
          const a = Math.random() * Math.PI * 2;
          gust = { t0: t, dur: 1.5 + Math.random() * 2.5, dirX: Math.cos(a), dirZ: Math.sin(a), power: 7 + Math.random() * 9 };
        }
        const base = Math.sin(t * 0.25) * 2.2;
        let gx = Math.cos(t * 0.6) * base, gz = Math.sin(t * 0.5) * base;
        let inGust = false;
        if (t > gust.t0 && t < gust.t0 + gust.dur) {
          const k = Math.sin(((t - gust.t0) / gust.dur) * Math.PI);
          gx += gust.dirX * gust.power * k; gz += gust.dirZ * gust.power * k;
          inGust = true;
        }
        return { x: gx, z: gz, inGust };
      }

      homeMarker(scene, 0, 0, windyHeight(0, 0));
      return {
        colliders,
        groundAt: windyHeight,
        spawn: { x: 0, y: windyHeight(0, 0) + 3, z: 0 },
        home: { x: 0, z: 0 },
        sky: 0x8fc3ea, fog: { color: 0xa8c8e0, near: 250, far: 900 },
        ambient: 0.8, dir: 0.55,
        windAt
      };
    }
  };

  /* ============================================================
     5. nothing 空白 —— 无限平原（地面跟随玩家 + 纹理偏移）
     ============================================================ */
  MAPS.nothing = {
    name: 'nothing 空白', half: null, minimapScale: 0.5, spawnYaw: 0,
    build(scene) {
      const colliders = [];
      const TILE = 20;
      const tex = gridTex('#e8ecf0', '#c8d2dc', 4000 / TILE);
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000),
        new THREE.MeshLambertMaterial({ map: tex }));
      ground.rotation.x = -Math.PI / 2;
      scene.add(ground);
      homeMarker(scene, 0, 0, 0);
      return {
        colliders,
        groundAt: () => 0,
        spawn: { x: 0, y: 3, z: 0 },
        home: { x: 0, z: 0 },
        sky: 0xeef2f6, fog: { color: 0xeef2f6, near: 200, far: 900 },
        ambient: 0.95, dir: 0.4,
        windAt: null,
        // 地面跟随玩家：纹理 offset 补偿，格子看起来钉死在世界坐标上
        follow(px, pz) {
          ground.position.set(px, 0, pz);
          ground.updateMatrix();
          tex.offset.set(px / TILE, -pz / TILE);
        }
      };
    }
  };

  /* ============================================================
     6. bird 户外 —— 1000×1000 草地 + 树林 + 小镇 + 湖 + 鸟群
     ============================================================ */
  MAPS.bird = {
    name: 'bird 户外', half: 500, minimapScale: 0.14, spawnYaw: 0,
    build(scene) {
      const colliders = [];
      const B = new Builder(colliders);
      const HALF = 500;
      const dusk = !!FL.DUSK;   // 黄昏模式：低角度暖阳 + 金色天光

      const ground = new THREE.Mesh(new THREE.PlaneGeometry(1000, 1000), lam(dusk ? 0x9a9440 : 0x5aa04a));
      ground.rotation.x = -Math.PI / 2; ground.updateMatrix(); ground.matrixAutoUpdate = false;
      scene.add(ground);

      // 湖（黄昏时反射金光）
      const lake = new THREE.Mesh(new THREE.CircleGeometry(90, 36),
        new THREE.MeshLambertMaterial({ color: dusk ? 0xd08a50 : 0x3a7ac0 }));
      lake.rotation.x = -Math.PI / 2;
      lake.position.set(220, 0.05, -260);
      lake.updateMatrix(); lake.matrixAutoUpdate = false;
      scene.add(lake);

      // 树林 150 棵（湖边 & 随机）
      { const rnd = rng(1024);
        const trunk = lam(0x6a4a2e), leaf = lam(0x2e7a3a), leaf2 = lam(0x3a8a46);
        for (let i = 0; i < 150; i++) {
          let x, z;
          if (i < 50) { // 环湖树
            const a = rnd() * Math.PI * 2, r = 100 + rnd() * 60;
            x = 220 + Math.cos(a) * r; z = -260 + Math.sin(a) * r;
          } else { x = (rnd() - 0.5) * 960; z = (rnd() - 0.5) * 960; }
          if (Math.hypot(x, z) < 40) continue;
          const th = 2.5 + rnd() * 3;
          const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.4, th, 6), trunk);
          tr.position.set(x, th / 2, z); tr.updateMatrix(); tr.matrixAutoUpdate = false;
          const lf = new THREE.Mesh(new THREE.SphereGeometry(1.8 + rnd() * 1.4, 7, 6), rnd() < 0.5 ? leaf : leaf2);
          lf.position.set(x, th + 1.2, z); lf.scale.y = 1.25; lf.updateMatrix(); lf.matrixAutoUpdate = false;
          B.group.add(tr, lf);
          colliders.push({ x1: x - 0.4, y1: 0, x2: x + 0.4, y2: th + 2, z1: z - 0.4, z2: z + 0.4 });
        }
        // 小镇：15 栋小房子（环主街）
        const wallM = lam(0xe0d8c8), roofM = lam(0xa84a3a);
        for (let i = 0; i < 15; i++) {
          const x = -180 + (i % 5) * 34 + (rnd() - 0.5) * 8;
          const z = 160 + Math.floor(i / 5) * 30 + (rnd() - 0.5) * 8;
          const w = 8 + rnd() * 4, d = 8 + rnd() * 3, h = 4 + rnd() * 2;
          B.box(w, h, d, x, h / 2, z, wallM);
          const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.72, 3, 4), roofM);
          roof.position.set(x, h + 1.5, z); roof.rotation.y = Math.PI / 4;
          roof.updateMatrix(); roof.matrixAutoUpdate = false;
          B.group.add(roof);
          colliders.push({ x1: x - w * 0.35, y1: h, x2: x + w * 0.35, y2: h + 3, z1: z - d * 0.35, z2: z + d * 0.35 });
        }
        // 田埂/道路（视觉条）
        const roadM = lam(0xc8b890);
        const road = new THREE.Mesh(new THREE.PlaneGeometry(8, 400), roadM);
        road.rotation.x = -Math.PI / 2; road.position.set(0, 0.04, 220);
        road.updateMatrix(); road.matrixAutoUpdate = false;
        B.group.add(road);
      }

      // 鸟群 3 群（每群 7 只小三角翼，绕圈飞）
      const flocks = [];
      { const bm = new THREE.MeshBasicMaterial({ color: 0x2a3440, side: THREE.DoubleSide });
        for (let f = 0; f < 3; f++) {
          const g = new THREE.Group();
          const birds = [];
          for (let i = 0; i < 7; i++) {
            const b = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.6, 3), bm);
            b.rotation.z = Math.PI / 2;
            b.userData.off = { a: i * 0.7, r: i * 1.6, y: (i % 3) * 1.2 };
            birds.push(b); g.add(b);
          }
          g.userData = { cx: (f - 1) * 260, cz: f === 1 ? -80 : 120, r: 70 + f * 20, h: 25 + f * 14, speed: 0.25 + f * 0.06 };
          flocks.push(g); scene.add(g);
        }
      }

      scene.add(B.group);
      homeMarker(scene, 0, 0, 0);
      return {
        colliders,
        groundAt: () => 0,
        spawn: { x: 0, y: 3, z: 220 },
        home: { x: 0, z: 0 },
        sky: dusk ? 0xf2a35c : 0x9fd0f0,
        fog: dusk ? { color: 0xe0a070, near: 200, far: 900 } : { color: 0xbcd8ec, near: 300, far: 1100 },
        ambient: 0.85, dir: dusk ? 0.85 : 0.6,
        dirColor: dusk ? 0xffc890 : 0xffffff,
        dirPos: dusk ? [90, 20, 60] : [30, 60, 20],
        windAt: null,
        update(t) {
          flocks.forEach(g => {
            const u = g.userData;
            g.position.set(u.cx + Math.cos(t * u.speed) * u.r, u.h + Math.sin(t * 0.4) * 3, u.cz + Math.sin(t * u.speed) * u.r);
            g.rotation.y = -(t * u.speed) + Math.PI / 2;
            g.children.forEach(b => {
              const o = b.userData.off;
              b.position.set(Math.cos(t * u.speed * 3 + o.a) * o.r, o.y, Math.sin(t * u.speed * 3 + o.a) * o.r);
              b.rotation.x = Math.sin(t * 8 + o.a) * 0.5;
            });
          });
        }
      };
    }
  };

  /* ---------- 通用地形网格（顶点色） ---------- */
  function terrainMesh(scene, size, seg, hFn, colorFn) {
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = hFn(x, z);
      pos.setY(i, h);
      const c = colorFn(x, z, h);
      colors[i * 3] = c[0]; colors[i * 3 + 1] = c[1]; colors[i * 3 + 2] = c[2];
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
    m.updateMatrix(); m.matrixAutoUpdate = false;
    scene.add(m);
    return m;
  }
  const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

  /* ---------- 城市 / 夜城 共用构建器 ---------- */
  function windowTex(seed) {
    const c = document.createElement('canvas'); c.width = 64; c.height = 128;
    const x = c.getContext('2d');
    x.fillStyle = '#0a0d12'; x.fillRect(0, 0, 64, 128);
    const r = rng(seed);
    for (let ry = 0; ry < 16; ry++) for (let rx = 0; rx < 6; rx++) {
      if (r() < 0.42) {
        x.fillStyle = r() < 0.7 ? '#ffd98a' : '#bfe0ff';
        x.fillRect(rx * 10 + 3, ry * 8 + 2, 5, 4);
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  }
  function buildCity(scene, night) {
    const colliders = [];
    const B = new Builder(colliders);
    const rnd = rng(night ? 6661 : 6600);

    const g = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), lam(night ? 0x14181c : 0x8a8f96));
    g.rotation.x = -Math.PI / 2; g.updateMatrix(); g.matrixAutoUpdate = false;
    scene.add(g);

    const winMat = night ? new THREE.MeshBasicMaterial({ map: windowTex(night ? 31 : 30) }) : null;
    const towerCols = [0xa8b2bc, 0x98a2ac, 0xb0bac4];
    const pts = [];
    let guard = 0;
    while (pts.length < 42 && guard++ < 600) {
      const x = Math.round((rnd() - 0.5) * 360), z = Math.round((rnd() - 0.5) * 360);
      if (Math.hypot(x, z) < 50) continue;
      if (pts.some(p => Math.hypot(p[0] - x, p[1] - z) < 30)) continue;
      pts.push([x, z]);
    }
    pts.forEach(([x, z]) => {
      const w = 14 + rnd() * 10, d = 14 + rnd() * 10;
      const h = night ? 22 + rnd() * 40 : 15 + rnd() * 48;
      B.box(w, h, d, x, h / 2, z, night ? winMat : lam(towerCols[(rnd() * 3) | 0]));
      if (rnd() < 0.4) B.cyl(0.4, 8, x, h + 4, z, lam(0x50555c), 6);
    });

    // 夜城街灯
    if (night) {
      const lampM = new THREE.MeshBasicMaterial({ color: 0xffe9a8 });
      const poleM = lam(0x2a2f36);
      for (let i = 0; i < 26; i++) {
        const x = (rnd() - 0.5) * 340, z = (rnd() - 0.5) * 340;
        B.cyl(0.18, 7, x, 3.5, z, poleM, 5);
        const s = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), lampM);
        s.position.set(x, 7.3, z); s.updateMatrix(); s.matrixAutoUpdate = false;
        B.group.add(s);
      }
    }

    scene.add(B.group);
    homeMarker(scene, 0, 0, 0);
    return {
      colliders,
      groundAt: () => 0,
      spawn: { x: 0, y: 3, z: 70 },
      home: { x: 0, z: 0 },
      sky: night ? 0x05070c : 0xa8c4de,
      fog: night ? { color: 0x05070c, near: 12, far: 170 } : { color: 0xbcc8d8, near: 150, far: 800 },
      ambient: night ? 0.5 : 0.85, dir: night ? 0.15 : 0.6,
      windAt: null
    };
  }
  MAPS.city = {
    name: 'city 都市', half: 200, minimapScale: 0.34, spawnYaw: 0,
    build(scene) { return buildCity(scene, false); }
  };
  MAPS.night = {
    name: 'night 夜城', half: 200, minimapScale: 0.34, spawnYaw: 0,
    build(scene) { return buildCity(scene, true); }
  };

  /* ---------- canyon 峡谷（阶梯岩层 + 岩桥，全程可撞） ---------- */
  MAPS.canyon = {
    name: 'canyon 峡谷', half: 300, minimapScale: 0.16, spawnYaw: Math.PI / 2,
    build(scene) {
      const colliders = [];
      const B = new Builder(colliders);
      const wallA = lam(0xa86a4a), wallB = lam(0x8a5238), rock = lam(0x96604a);

      // 谷底
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(600, 26), lam(0xc8a878));
      floor.rotation.x = -Math.PI / 2; floor.updateMatrix(); floor.matrixAutoUpdate = false;
      scene.add(floor);
      // 谷底小河（视觉）
      const river = new THREE.Mesh(new THREE.PlaneGeometry(600, 7),
        new THREE.MeshLambertMaterial({ color: 0x4a8ac0 }));
      river.rotation.x = -Math.PI / 2; river.position.y = 0.06;
      river.updateMatrix(); river.matrixAutoUpdate = false;
      scene.add(river);

      // 两侧阶梯岩层：6 层，每层 6m 深、高 +22m，顶封 110m 高原
      for (const side of [1, -1]) {
        let z0 = 12, hgt = 20;
        for (let i = 0; i < 6; i++) {
          B.box(600, hgt, 6, 0, hgt / 2, side * (z0 + 3), i % 2 ? wallA : wallB);
          z0 += 6; hgt = Math.min(110, hgt + 22);
        }
        B.box(600, hgt, 252, 0, hgt / 2, side * 174, wallA);   // 顶部高原
      }
      // 三座岩桥（低空穿桥洞挑战）
      [-70, 0, 70].forEach(bx => B.box(7, 4, 46, bx, 38, 0, rock));

      scene.add(B.group);
      homeMarker(scene, -120, 0, 0);
      return {
        colliders,
        groundAt: (x, z) => {
          const a = Math.abs(z);
          if (a <= 12) return 0;
          const i = Math.min(5, Math.floor((a - 12) / 6));
          return Math.min(110, 20 + i * 22);
        },
        spawn: { x: -120, y: 5, z: 0 },
        home: { x: -120, z: 0 },
        sky: 0x9fc0dc, fog: { color: 0xc8a888, near: 100, far: 520 },
        ambient: 0.85, dir: 0.6,
        windAt: null
      };
    }
  };

  /* ---------- desert 沙丘 ---------- */
  function desertH(x, z) {
    return 7 * Math.sin(x * 0.016 + 1.3) * Math.cos(z * 0.013)
         + 4.5 * Math.sin(x * 0.037 + z * 0.029 + 0.7)
         + 2.5 * Math.sin(z * 0.052 - x * 0.021);
  }
  MAPS.desert = {
    name: 'desert 沙丘', half: 300, minimapScale: 0.16, spawnYaw: 0,
    build(scene) {
      const colliders = [];
      terrainMesh(scene, 600, 96, desertH, (x, z, h) => {
        const t = clamp((h + 12) / 24, 0, 1);
        return lerp3([0.87, 0.74, 0.52], [0.76, 0.6, 0.4], t);
      });
      // 岩石群
      const B = new Builder(colliders);
      const rnd = rng(555);
      const rockM = lam(0xa87850);
      for (let i = 0; i < 16; i++) {
        const x = (rnd() - 0.5) * 560, z = (rnd() - 0.5) * 560;
        if (Math.hypot(x, z) < 30) continue;
        const s = 2.5 + rnd() * 4;
        B.box(s, s * 0.8, s, x, desertH(x, z) + s * 0.4, z, rockM);
      }
      scene.add(B.group);
      homeMarker(scene, 0, 0, desertH(0, 0));
      return {
        colliders,
        groundAt: desertH,
        spawn: { x: 0, y: desertH(0, 0) + 3, z: 0 },
        home: { x: 0, z: 0 },
        sky: 0xe8c890, fog: { color: 0xe0bd88, near: 150, far: 700 },
        ambient: 0.9, dir: 0.65,
        windAt: null
      };
    }
  };

  /* ---------- snow 雪原（边缘山地 + 冰湖） ---------- */
  function snowH(x, z) {
    const ax = Math.max(Math.abs(x), Math.abs(z));
    const edge = Math.min(1, Math.max(0, (ax - 140) / 100));
    let h = edge * edge * 110;
    h += (Math.sin(x * 0.02) * Math.cos(z * 0.017) * 4 + Math.sin(x * 0.05 + z * 0.04) * 1.8) * (0.3 + 0.7 * edge);
    const dl = Math.hypot(x - 60, z + 40);
    if (dl < 90) h *= Math.max(0.05, dl / 90);   // 冰湖压平
    return h;
  }
  MAPS.snow = {
    name: 'snow 雪原', half: 250, minimapScale: 0.19, spawnYaw: 0,
    build(scene) {
      const colliders = [];
      terrainMesh(scene, 500, 90, snowH, (x, z, h) => {
        const t = clamp(h / 90, 0, 1);
        return lerp3([0.78, 0.82, 0.88], [0.97, 0.97, 0.99], t);
      });
      // 冰湖面
      const ice = new THREE.Mesh(new THREE.CircleGeometry(80, 32),
        new THREE.MeshLambertMaterial({ color: 0xbfe0ea }));
      ice.rotation.x = -Math.PI / 2;
      ice.position.set(60, 0.08, -40);
      ice.updateMatrix(); ice.matrixAutoUpdate = false;
      scene.add(ice);
      // 雪松
      const B = new Builder(colliders);
      const rnd = rng(7777);
      const trunk = lam(0x4a3828), leaf = lam(0x2a5a40), cap = lam(0xe8f0f4);
      for (let i = 0; i < 70; i++) {
        const x = (rnd() - 0.5) * 470, z = (rnd() - 0.5) * 470;
        const h = snowH(x, z);
        if (h > 55 || Math.hypot(x, z) < 22 || Math.hypot(x - 60, z + 40) < 92) continue;
        const th = 3 + rnd() * 3;
        const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.4, th, 6), trunk);
        tr.position.set(x, h + th / 2, z); tr.updateMatrix(); tr.matrixAutoUpdate = false;
        const lf = new THREE.Mesh(new THREE.ConeGeometry(1.8 + rnd(), 4 + rnd() * 3, 7), leaf);
        lf.position.set(x, h + th + 1.5, z); lf.updateMatrix(); lf.matrixAutoUpdate = false;
        const sn = new THREE.Mesh(new THREE.ConeGeometry(1.1 + rnd() * 0.6, 1.6, 7), cap);
        sn.position.set(x, h + th + 3.4, z); sn.updateMatrix(); sn.matrixAutoUpdate = false;
        B.group.add(tr, lf, sn);
        colliders.push({ x1: x - 0.4, y1: h, x2: x + 0.4, y2: h + th + 3, z1: z - 0.4, z2: z + 0.4 });
      }
      scene.add(B.group);
      homeMarker(scene, 0, 0, snowH(0, 0));
      return {
        colliders,
        groundAt: snowH,
        spawn: { x: 0, y: snowH(0, 0) + 3, z: 0 },
        home: { x: 0, z: 0 },
        sky: 0xcfe0ec, fog: { color: 0xdfe9f2, near: 90, far: 480 },
        ambient: 0.9, dir: 0.6,
        windAt: null
      };
    }
  };

  /* ---------- island 海岛（环海贴水 + 中央山） ---------- */
  function islandH(x, z) {
    const d = Math.hypot(x, z);
    let h = Math.max(0, 85 * Math.pow(Math.max(0, 1 - d / 160), 1.5) - 4);
    h += Math.sin(x * 0.03) * Math.cos(z * 0.027) * 2.5 * Math.min(1, d / 120);
    return h;
  }
  MAPS.island = {
    name: 'island 海岛', half: 400, minimapScale: 0.12, spawnYaw: 0,
    build(scene) {
      const colliders = [];
      terrainMesh(scene, 800, 100, islandH, (x, z, h) => {
        if (h < 0.7) return [0.9, 0.82, 0.6];          // 沙滩/海底
        if (h < 25) return [0.3, 0.6, 0.32];           // 草
        if (h < 58) return lerp3([0.5, 0.48, 0.44], [0.62, 0.6, 0.56], (h - 25) / 33);
        return [0.78, 0.78, 0.78];                     // 岩顶
      });
      // 海面（半透明，贴水飞）
      const sea = new THREE.Mesh(new THREE.PlaneGeometry(820, 820),
        new THREE.MeshLambertMaterial({ color: 0x2a6ac8, transparent: true, opacity: 0.85 }));
      sea.rotation.x = -Math.PI / 2; sea.position.y = 0.22;
      sea.updateMatrix(); sea.matrixAutoUpdate = false;
      scene.add(sea);
      // 椰树环
      const B = new Builder(colliders);
      const rnd = rng(31415);
      const trunk = lam(0x6a5232), top = lam(0x3a8a3a);
      for (let i = 0; i < 26; i++) {
        const a = rnd() * Math.PI * 2, r = 105 + rnd() * 45;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        const g = Math.max(0.25, islandH(x, z));
        if (g > 12 || g < 0.3) continue;
        const th = 4 + rnd() * 2.5;
        const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, th, 6), trunk);
        tr.position.set(x, g + th / 2, z); tr.updateMatrix(); tr.matrixAutoUpdate = false;
        const tp = new THREE.Mesh(new THREE.SphereGeometry(1.7, 7, 6), top);
        tp.position.set(x, g + th + 1, z); tp.updateMatrix(); tp.matrixAutoUpdate = false;
        B.group.add(tr, tp);
        colliders.push({ x1: x - 0.35, y1: g, x2: x + 0.35, y2: g + th + 1.5, z1: z - 0.35, z2: z + 0.35 });
      }
      scene.add(B.group);
      const hx = 0, hz = 190;
      homeMarker(scene, hx, hz, 0.25);
      return {
        colliders,
        groundAt: (x, z) => Math.max(0.25, islandH(x, z)),   // 海面也是"地面"，可以贴水飞
        spawn: { x: 0, y: 3.2, z: 195 },
        home: { x: hx, z: hz },
        sky: 0x9fd4ea, fog: { color: 0xb8dcea, near: 220, far: 900 },
        ambient: 0.85, dir: 0.65,
        windAt: null
      };
    }
  };

  /* ---------- forest 密林 ---------- */
  MAPS.forest = {
    name: 'forest 密林', half: 250, minimapScale: 0.19, spawnYaw: 0,
    build(scene) {
      const colliders = [];
      const B = new Builder(colliders);
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(500, 500), lam(0x3a6a30));
      ground.rotation.x = -Math.PI / 2; ground.updateMatrix(); ground.matrixAutoUpdate = false;
      scene.add(ground);

      const rnd = rng(20260);
      const trunk = lam(0x5a4028), leafA = lam(0x2a6a34), leafB = lam(0x387c40);
      const clearings = [[0, 0, 28], [90, 70, 26], [-100, -80, 30], [40, -120, 24]];
      let n = 0, guard = 0;
      while (n < 330 && guard++ < 900) {
        const x = (rnd() - 0.5) * 480, z = (rnd() - 0.5) * 480;
        if (clearings.some(c => Math.hypot(x - c[0], z - c[1]) < c[2])) continue;
        const th = 4 + rnd() * 3.5, cr = 2.4 + rnd() * 1.8;
        const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.45, th, 6), trunk);
        tr.position.set(x, th / 2, z); tr.updateMatrix(); tr.matrixAutoUpdate = false;
        const lf = new THREE.Mesh(new THREE.SphereGeometry(cr, 7, 6), rnd() < 0.5 ? leafA : leafB);
        lf.position.set(x, th + cr * 0.7, z); lf.scale.y = 1.2; lf.updateMatrix(); lf.matrixAutoUpdate = false;
        B.group.add(tr, lf);
        colliders.push({ x1: x - 0.45, y1: 0, x2: x + 0.45, y2: th + 2, z1: z - 0.45, z2: z + 0.45 });
        n++;
      }
      // 空地上的小木屋
      const wall = lam(0x8a6a48), roof = lam(0x6a4a30);
      [[90, 70], [-100, -80], [40, -120]].forEach(([x, z]) => {
        B.box(7, 3.2, 5, x, 1.6, z, wall);
        const r = new THREE.Mesh(new THREE.ConeGeometry(4.6, 2.4, 4), roof);
        r.position.set(x, 4.4, z); r.rotation.y = Math.PI / 4;
        r.updateMatrix(); r.matrixAutoUpdate = false;
        B.group.add(r);
        colliders.push({ x1: x - 3.2, y1: 3.2, x2: x + 3.2, y2: 5.6, z1: z - 2.6, z2: z + 2.6 });
      });
      scene.add(B.group);
      homeMarker(scene, 0, 0, 0);
      return {
        colliders,
        groundAt: () => 0,
        spawn: { x: 0, y: 3, z: 0 },
        home: { x: 0, z: 0 },
        sky: 0x9cc0b8, fog: { color: 0x9ab8a0, near: 55, far: 270 },
        ambient: 0.75, dir: 0.5,
        windAt: null
      };
    }
  };

  /* ---------- mars 火星（低重力 + 陨石坑） ---------- */
  const MARS_CRATERS = [];
  { const r = rng(1234);
    while (MARS_CRATERS.length < 9) {
      const x = (r() - 0.5) * 460, z = (r() - 0.5) * 460;
      if (Math.hypot(x, z) < 50) continue;
      MARS_CRATERS.push({ x, z, r: 22 + r() * 34 });
    }
  }
  function marsH(x, z) {
    let h = 3 * Math.sin(x * 0.02) * Math.cos(z * 0.018);
    for (const c of MARS_CRATERS) {
      const d = Math.hypot(x - c.x, z - c.z);
      if (d < c.r) h -= 12 * (1 - (d / c.r) * (d / c.r));
      h += 6 * Math.exp(-Math.pow((d - c.r) / 9, 2));   // 环形山缘
    }
    return h;
  }
  MAPS.mars = {
    name: 'mars 火星', half: 250, minimapScale: 0.19, spawnYaw: 0,
    build(scene) {
      const colliders = [];
      terrainMesh(scene, 500, 96, marsH, (x, z, h) => {
        const t = clamp((h + 14) / 26, 0, 1);
        return lerp3([0.55, 0.26, 0.16], [0.82, 0.45, 0.28], t);
      });
      // 岩石
      const B = new Builder(colliders);
      const rnd = rng(8888);
      const rockM = lam(0x6a3420);
      for (let i = 0; i < 22; i++) {
        const x = (rnd() - 0.5) * 460, z = (rnd() - 0.5) * 460;
        if (Math.hypot(x, z) < 35) continue;
        const s = 2 + rnd() * 4;
        B.box(s, s * 0.75, s, x, marsH(x, z) + s * 0.38, z, rockM);
      }
      scene.add(B.group);
      homeMarker(scene, 0, 0, marsH(0, 0));
      return {
        colliders,
        groundAt: marsH,
        spawn: { x: 0, y: marsH(0, 0) + 3, z: 110 },
        home: { x: 0, z: 0 },
        sky: 0xb96a3c, fog: { color: 0xa85c34, near: 90, far: 560 },
        ambient: 0.75, dir: 0.7, dirColor: 0xffd0a0,
        gravity: 3.9,   // 火星低重力：M 挡油门手感变飘
        windAt: null
      };
    }
  };

  FL.MAPS = MAPS;
})(window.FL);
