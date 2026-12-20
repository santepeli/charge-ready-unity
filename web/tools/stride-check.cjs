// Foot-slide check: drives the owner with real pointer events at the game's own 30 fps and measures what the eye reads as sliding.
// Planted feet (stance foot speed against the ground), running in place against a car or the lot edge, the leg pop on release,
// backward steps while turning round, and the frame pacing of the 30 fps cap on 60, 90 and 120 Hz screens.
const { serve, launch, openGame } = require('./harness.cjs');

const PORT = 8166;
// Limits: stance feet keep at least 65% grip at any speed (a full plant would need 9 steps a second on these short legs, a blur at
// 30 fps), within 5 points of each other; a blocked owner shows at most 30% stride; a release eases the legs over 3 frames or more
// (0.35 rad a frame at most); a 180 degree turn steps backward at most 0.1 units; capped frames come at one steady interval.
const LIM = { grip: 0.65, gripSpread: 0.05, treadmill: 0.3, pop: 0.35, backstep: 0.1, pacing: 1 };

// The animation loop's cap, replayed on a screen of `hz` with 0.3 ms timing noise: how many distinct frame intervals it yields.
function pacing(hz, capFps, slack) {
  let since = 0, t = 0, last = 0, seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.0006, gaps = new Map();
  for (let i = 0; i < 3000; i++) {
    const d = 1 / hz + rnd();
    t += d;
    if ((since += d) < 1 / capFps - slack) continue;
    since = 0;
    const gap = Math.round((t - last) * hz);
    if (last) gaps.set(gap, (gaps.get(gap) ?? 0) + 1);
    last = t;
  }
  const n = [...gaps.values()].reduce((a, b) => a + b, 0);
  return { fps: n / t, shares: [...gaps].sort((a, b) => a[0] - b[0]).map(([g, c]) => `${g}v ${Math.round(c / n * 100)}%`).join(' ') };
}

(async () => {
  const { CONFIG } = await import('../config.js'), R = CONFIG.render;
  const server = serve(PORT), browser = await launch(), errors = [];
  const page = await openGame(browser, PORT, 'sim', { viewport: { width: 390, height: 844 }, errors });
  await page.click('#startBtn');
  await page.waitForTimeout(1500);
  const res = await page.evaluate(async (LIM) => {
    const { CONFIG } = await import('./config.js'), THREE = await import('three');
    const g = window.__cr, P = g.player.g, legs = P.userData.limbs.legs, [x0, x1, z0, z1] = CONFIG.world.bounds;
    const R = CONFIG.joystick.radius, canvas = document.querySelector('canvas'), X = 195, Y = 620, DT = 1 / CONFIG.render.maxFps;
    const rows = [], fail = [], check = (name, ok, value) => { rows.push(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${value}`); if (!ok) fail.push(name); };
    const ev = (type, x, y) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX: x, clientY: y, bubbles: true, isPrimary: true, pointerType: 'touch' }));
    const frame = () => { g.update(DT, g.readInput()); g.draw(DT); };
    const centre = () => { P.position.set((x0 + x1) / 2, 0, Math.min((z0 + z1) / 2, 4)); P.rotation.y = 0; };
    const sole = new THREE.Vector3(0, -0.45, 0.04);
    const feet = () => legs.map((l) => { l.updateWorldMatrix(true, false); return l.localToWorld(sole.clone()); });

    // Grip: over a straight run, the foot sweeping backward against the body should stand still on the ground.
    // Only free frames count (the owner moved at least 90% of the drag's speed), so a car or wall on the way cannot skew it.
    const J = CONFIG.joystick, share = (px) => Math.min(1, Math.max(0, (px / R - J.dead) / (J.full - J.dead)));
    const grip = (dx) => {
      const want = CONFIG.gameplay.playerSpeed * share(Math.min(Math.abs(dx), R)) * DT;
      P.position.set(x0 + 1, 0, 4); P.rotation.y = Math.PI / 2;
      ev('pointerdown', X, Y); ev('pointermove', X + dx, Y);
      for (let i = 0; i < 6; i++) frame();
      let slip = 0, body = 0, n = 0, prevF = feet(), prevB = P.position.clone();
      for (let i = 0; i < 45; i++) {
        frame();
        const f = feet(), b = P.position.clone(), v = b.clone().sub(prevB).setY(0), dir = v.clone().normalize();
        if (v.length() >= want * 0.9) {
          // The stance foot is the one moving backward relative to the body.
          const rel = f.map((p, k) => p.clone().sub(prevF[k]).setY(0).sub(v).dot(dir));
          const k = rel[0] < rel[1] ? 0 : 1;
          slip += Math.abs(f[k].clone().sub(prevF[k]).setY(0).dot(dir));
          body += v.length(); n++;
        }
        prevF = f; prevB = b;
      }
      ev('pointerup', X + dx, Y); for (let i = 0; i < 5; i++) frame();
      return { grip: 1 - slip / body, speed: body / (n * DT), n };
    };
    const full = grip(R * 1.5), half = grip(R * 0.3);
    check('feet grip at full speed', full.grip >= LIM.grip, `${Math.round(full.grip * 100)}% (speed ${full.speed.toFixed(1)} u/s, ${full.n} frames)`);
    check('same grip at any speed', Math.abs(full.grip - half.grip) <= LIM.gripSpread, `${Math.round(Math.abs(full.grip - half.grip) * 100)} points apart`);
    check('feet grip on a short drag', half.grip >= LIM.grip, `${Math.round(half.grip * 100)}% (speed ${half.speed.toFixed(1)} u/s, ${half.n} frames)`);

    // Treadmill: pushing against the lot's left edge, the legs should all but stop.
    P.position.set(x0 + 0.2, 0, 4); P.rotation.y = -Math.PI / 2;
    ev('pointerdown', X, Y); ev('pointermove', X - R * 1.5, Y);
    let swing = 0, moved = 0, prev = P.position.clone();
    for (let i = 0; i < 30; i++) { frame(); swing = Math.max(swing, Math.abs(legs[0].rotation.x)); moved += P.position.distanceTo(prev); prev = P.position.clone(); }
    ev('pointerup', X, Y); for (let i = 0; i < 10; i++) frame();
    check('legs at a wall', swing / CONFIG.feel.stepSwing <= LIM.treadmill, `${Math.round(swing / CONFIG.feel.stepSwing * 100)}% stride while moving ${moved.toFixed(2)} units`);

    // Release pop: the largest one-frame leg jump in the frames after letting go mid-stride.
    centre(); ev('pointerdown', X, Y); ev('pointermove', X + R * 1.5, Y);
    let worst = 0;
    for (let n = 0; n < 6; n++) {
      for (let i = 0; i < 4 + n; i++) frame();
      ev('pointerup', X, Y);
      let a = legs[0].rotation.x;
      for (let i = 0; i < 8; i++) { frame(); worst = Math.max(worst, Math.abs(legs[0].rotation.x - a)); a = legs[0].rotation.x; }
      ev('pointerdown', X, Y); ev('pointermove', X + R * 1.5, Y);
    }
    ev('pointerup', X, Y); for (let i = 0; i < 10; i++) frame();
    check('leg pop on release', worst <= LIM.pop, `${worst.toFixed(2)} rad in one frame`);

    // Backstep: turning round, how far the owner travels against the way they face.
    centre(); ev('pointerdown', X, Y); ev('pointermove', X + R * 1.5, Y); for (let i = 0; i < 15; i++) frame();
    ev('pointermove', X - R * 1.5, Y);
    let back = 0; prev = P.position.clone();
    for (let i = 0; i < 15; i++) {
      frame();
      const v = P.position.clone().sub(prev), face = new THREE.Vector3(Math.sin(P.rotation.y), 0, Math.cos(P.rotation.y));
      back += Math.max(0, -v.dot(face)); prev = P.position.clone();
    }
    ev('pointerup', X, Y); for (let i = 0; i < 5; i++) frame();
    check('backstep while turning round', back <= LIM.backstep, `${back.toFixed(2)} units`);
    return { rows, fail };
  }, LIM);

  const fail = [...res.fail], rows = [...res.rows];
  for (const hz of [60, 90, 120]) {
    const p = pacing(hz, R.maxFps, R.capSlack ?? 0), steady = p.shares.split(' ').length / 2 <= LIM.pacing;
    rows.push(`${steady ? 'ok  ' : 'FAIL'} frame pacing at ${hz} Hz: ${p.fps.toFixed(1)} fps, intervals ${p.shares}`);
    if (!steady) fail.push(`pacing ${hz}`);
  }
  console.log(rows.join('\n'));
  if (errors.length) console.log('page errors:', errors.slice(0, 3));
  console.log(fail.length || errors.length ? `STRIDE FAIL (${fail.length})` : 'STRIDE PASS');
  await browser.close(); server.close();
  process.exit(fail.length || errors.length ? 1 : 0);
})();
