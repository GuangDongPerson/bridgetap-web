import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {PointerLockControls} from 'three/addons/controls/PointerLockControls.js';

import {createBlockScene} from './block-scene.js';
import {createSkin} from './replay-skin.js';
import {createBridgeOverlay} from './bridge-summary.js';
import {renderJumpComparison} from './jump-comparison.js';
import {compareRows, momentum, quarterTurn, takeoffs} from './comparison.js';
import {onLocaleChange, t} from './i18n.js';
const radians = Math.PI / 180;
const byId = id => document.getElementById(id);
const mix = THREE.MathUtils.lerp;
const coords = frame => ['x', 'y', 'z'].map(axis => axis.toUpperCase() + ' ' + frame[axis].toFixed(3)).join('  ·  ');
const angles = frame => t('player.coordsAngles', {yaw: frame.yaw.toFixed(2), pitch: frame.pitch.toFixed(2)});
const angle = (a, b, t) => a + THREE.MathUtils.euclideanModulo(b - a + 180, 360) * t - 180 * t;

export function createPlayer(recording) {
  const {frames, blocks, legacyPhase} = recording;
  const summaryA = byId('bridge-summary-a'), summaryB = byId('bridge-summary-b');
  let paintSummaryA = createBridgeOverlay(summaryA, recording), paintSummaryB;
  summaryB.hidden = true;
  const stage = byId('stage');
  const renderer = new THREE.WebGLRenderer({antialias: true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  stage.replaceChildren(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87a9cb);
  scene.fog = new THREE.FogExp2(0x87a9cb, .008);
  scene.add(new THREE.HemisphereLight(0xfff6e5, 0x52667c, 2.2));
  const sun = new THREE.DirectionalLight(0xfff0ce, 2);
  sun.position.set(6, 12, 4);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(70, 1, .04, 360);
  const orbit = new OrbitControls(camera, renderer.domElement);
  const free = new PointerLockControls(camera, renderer.domElement);
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const first = frames[0];
  const blockScene = createBlockScene(scene, blocks, first);

  const ghostMaterials = [];
  function createGhost(shirt, key) {
    const group = new THREE.Group();
    scene.add(group);
    function part(x, y, z, width, height, depth, tint) {
      const surface = new THREE.MeshLambertMaterial({color: tint});
      ghostMaterials.push(surface);
      const mesh = new THREE.Mesh(geometry, surface);
      mesh.scale.set(width, height, depth);
      mesh.position.set(x, y, z);
      group.add(mesh);
      return mesh;
    }
    const head = part(0, 1.53, 0, .48, .48, .48, 0xf0b584);
    const body = part(0, 1, 0, .48, .58, .24, shirt);
    const arms = [-.34, .34].map(x => part(x, 1, 0, .20, .58, .24, shirt));
    const legs = [-.13, .13].map(x => part(x, .32, 0, .24, .62, .24, 0x364b74));
    const tag = document.createElement('span');
    tag.className = 'ghost-tag replay-' + key;
    tag.hidden = true;
    stage.append(tag);
    const skin = createSkin([head, body, ...arms, ...legs], geometry);
    return {group, head, arms, legs, tag, skin, jumps: [], key};
  }
  function poseGhost(model, pos, a, b, fraction, turn = 0) {
    model.group.position.copy(pos);
    model.group.scale.y = a.sneak ? .88 : 1;
    model.group.rotation.y = -angle(a.body ?? a.yaw, b.body ?? b.yaw, fraction) * radians + turn;
    model.head.rotation.set(mix(a.pitch, b.pitch, fraction) * radians,
      -(angle(a.head ?? a.yaw, b.head ?? b.yaw, fraction) * radians + model.group.rotation.y - turn), 0);
    model.legs.forEach((leg, i) => { leg.rotation.x = Math.cos((a.progress ?? 0) * .67 + i * Math.PI) * (a.walk ?? 0); });
    model.arms.forEach((arm, i) => { arm.rotation.x = -model.legs[i].rotation.x - (i ? Math.sin((a.swing ?? 0) * Math.PI) : 0); });
  }
  const mainGhost = createGhost(0x43bce8, 'a'), refGhost = createGhost(0xe966b3, 'b');
  mainGhost.skin.set(recording.identity);
  mainGhost.jumps = takeoffs(frames);
  const ghost = mainGhost.group;
  refGhost.group.visible = false;
  const coordsA = byId('coords-a'), coordsB = byId('coords-b'), coordsBRow = byId('coords-b-row');
  const anglesA = byId('angles-a'), anglesB = byId('angles-b');
  coordsBRow.hidden = true;
  const tagPosition = new THREE.Vector3();
  const refPosition = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const seek = byId('seek'), play = byId('play'), mode = byId('camera');
  let last = frames.length - 1, reference = null, turn = 0, refresh = true;
  seek.max = last;
  mode.value = 'free';
  let tick = 0, playing = false, previousTime = performance.now(), animation;
  const keys = new Set(), position = new THREE.Vector3();
  const canvas = renderer.domElement;
  const cursorHint = byId('cursor-hint');
  const fly = byId('fly'), speed = byId('speed'), jumps = byId('jumps');
  const tools = [...document.querySelectorAll('.hotbar button')];
  let selected = 1;
  function select(index) {
    selected = (index + tools.length) % tools.length;
    tools.forEach((button, i) => button.setAttribute('aria-pressed', String(i === selected)));
  }
  select(1);
  function skip(direction) {
    const current = playing ? tick : Math.floor(tick);
    tick = Math.max(0, Math.min(last, current + direction * (playing ? 20 : 1)));
  }
  function toggle() {
    if (!playing && tick >= last) tick = 0;
    setPlaying(!playing);
  }
  function useTool(index) {
    const slot = Number(tools[index].dataset.slot);
    if (slot === 1 || slot === 3) skip(slot === 1 ? -1 : 1);
    if (slot === 2) toggle();
    if (slot === 4) {
      speed.selectedIndex = (speed.selectedIndex + 1) % speed.options.length;
      updateSpeed();
    }
    if (slot === 5) openJumps();
    if (slot === 9) location.assign('/replay');
  }
  tools.forEach((button, index) => {
    button.onclick = () => { select(index); useTool(index); };
  });
  function updateSpeed() { tools[3].querySelector('span').textContent = Number(speed.value) + '×'; }
  speed.value = '1';
  speed.onchange = updateSpeed;
  updateSpeed();
  function renderJumpList() {
    const list = byId('jump-list');
    list.replaceChildren();
    takeoffs(frames).forEach(i => {
      const item = document.createElement('li'), button = document.createElement('button');
      button.textContent = t('player.jumpItem', {time: (i / 20).toFixed(2), tick: i});
      button.onclick = () => { tick = i; jumps.close(); };
      item.append(button);
      list.append(item);
    });
    if (!list.children.length) {
      const item = document.createElement('li');
      item.textContent = t('player.noJumps');
      list.append(item);
    }
  }
  function openJumps() {
    if (free.isLocked) free.unlock();
    setPlaying(false);
    renderJumpList();
    jumps.showModal();
  }
  let focusToolbar = false;
  function keyDown(event) {
    if (free.isLocked && (event.key === 'Tab' || event.key.toLowerCase() === 'e')) {
      event.preventDefault();
      if (!event.repeat) {
        focusToolbar = true;
        free.unlock();
      }
      return;
    }
    if (jumps.open || (!free.isLocked && mode.value !== 'pov' && event.target !== canvas)) return;
    if (mode.value === 'pov' && event.key === 'Shift' && !event.repeat) {
      mode.value = 'free';
      setMode();

      return;
    }
    const digit = Number(event.code.match(/^(?:Digit|Numpad)([1-9])$/)?.[1]);
    const index = tools.findIndex(button => Number(button.dataset.slot) === digit);
    if (index >= 0) { event.preventDefault(); select(index); return; }
    if (event.key === 'Enter' && !event.repeat) { event.preventDefault(); useTool(selected); return; }
    if (free.isLocked && !event.metaKey && !event.altKey) {
      const key = event.key.toLowerCase();
      if (['z', 'w', 'q', 'a', 's', 'd', ' ', 'shift', 'control'].includes(key)) {
        event.preventDefault();
        keys.add(key);
      }
    }
  }
  function keyUp(event) { keys.delete(event.key.toLowerCase()); }
  function clearKeys() { keys.clear(); }
  function lockChanged() {
    clearKeys();
    const locked = document.pointerLockElement === canvas;
    fly.hidden = locked || mode.value !== 'free';
    cursorHint.hidden = !locked;
    stage.classList.toggle('aiming', locked);
    if (!locked && focusToolbar) {
      focusToolbar = false;
      tools[selected].focus({preventScroll: true});
    }
  }
  window.addEventListener('keydown', keyDown);
  window.addEventListener('keyup', keyUp);
  window.addEventListener('blur', clearKeys);
  free.addEventListener('lock', lockChanged);
  free.addEventListener('unlock', lockChanged);
  const ray = new THREE.Raycaster();
  canvas.tabIndex = 0;
  canvas.onclick = event => {
    const locked = document.pointerLockElement === canvas;
    if (locked && (mode.value === 'pov' || ['5', '9'].includes(tools[selected].dataset.slot))) {
      useTool(selected);
      return;
    }
    if (mode.value === 'pov') return;
    if (mode.value === 'free' && !free.isLocked) {
      canvas.focus({preventScroll: true});
    }
    const rect = canvas.getBoundingClientRect();
    const point = locked ? new THREE.Vector2() : new THREE.Vector2(
      (event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
    ray.setFromCamera(point, camera);
    if (ray.intersectObject(ghost, true).length) {
      mode.value = 'pov';
      setMode();
    } else if (locked) {
      useTool(selected);
    }
  };
  canvas.oncontextmenu = event => { event.preventDefault(); useTool(selected); };
  canvas.addEventListener('wheel', event => {
    if (mode.value === 'orbit' || !event.deltaY) return;
    event.preventDefault();
    select(selected + Math.sign(event.deltaY));
  }, {passive: false});
  fly.onclick = () => free.lock();
  function setMode() {
    if (mode.value === 'orbit' && free.isLocked) free.unlock();
    fly.hidden = mode.value !== 'free' || free.isLocked;
    stage.classList.toggle("pov", mode.value === "pov");
    orbit.enabled = mode.value === 'orbit';
    if (mode.value === 'free' && !displayedOnce) {
      camera.position.set(3, 3.5, 5);
      camera.lookAt(0, 1, 0);
      displayedOnce = true;
    }
    if (mode.value === 'orbit') {
      orbit.target.copy(position).add(new THREE.Vector3(0, 1, 0));
      camera.position.copy(position).add(new THREE.Vector3(6, 4, 7));
      orbit.update();
    }
  }
  let displayedOnce = false;
  mode.onchange = setMode;
  setMode();
  function setPlaying(value) {
    playing = value;
    play.textContent = t(playing ? 'player.pause' : tick >= last ? 'player.replay' : 'player.play');
    tools[1].querySelector('span').textContent = playing ? 'Ⅱ' : tick >= last ? '↻' : '▶';
    tools[1].setAttribute('aria-label', play.textContent);
    tools[1].setAttribute('title', play.textContent);
  }
  setPlaying(false);
  play.onclick = toggle;
  seek.oninput = () => { setPlaying(false); tick = Number(seek.value); };
  byId('previous').onclick = () => skip(-1);
  byId('next').onclick = () => skip(1);
  const resize = new ResizeObserver(() => {
    if (!stage.clientHeight || !stage.clientWidth) return;
    renderer.setSize(stage.clientWidth, stage.clientHeight, false);
    camera.aspect = stage.clientWidth / stage.clientHeight;
    camera.updateProjectionMatrix();
  });
  resize.observe(stage);

  let displayed = -1;
  let loopStart = 0, loopEnd = last;
  const a = byId("loop-a"), b = byId("loop-b");
  const updateLoop = () => {
    a.textContent = t('player.loopA', {tick: loopStart});
    b.textContent = t('player.loopB', {tick: loopEnd});
  };
  a.onclick = () => { loopStart = Math.min(Math.floor(tick), Math.max(0, last - 1)); if (loopEnd <= loopStart) loopEnd = last; updateLoop(); };
  b.onclick = () => { loopEnd = Math.min(last, Math.max(Math.floor(tick), loopStart + 1)); updateLoop(); };
  byId("loop").checked = false;
  updateLoop();
  function draw(now) {
    const elapsed = Math.min((now - previousTime) / 1000, .1);
    previousTime = now;
    if (playing) {
      tick += elapsed * 20 * Number(byId('speed').value);
      if (last && byId('loop').checked) {
        if (tick >= loopEnd) tick = loopStart + (tick - loopStart) % (loopEnd - loopStart);
        if (tick < loopStart) tick = loopStart;
      } else if (tick >= last) {
        tick = last;
        setPlaying(false);
      }
    }
    const index = Math.min(last, Math.floor(tick));
    const ai = Math.min(index, frames.length - 1);
    const next = frames[Math.min(ai + 1, frames.length - 1)], frame = frames[ai];
    const fraction = tick - index;
    position.set(mix(frame.x, next.x, fraction) - first.x, mix(frame.y, next.y, fraction) - first.y,
      mix(frame.z, next.z, fraction) - first.z);
    const pitch = mix(frame.pitch, next.pitch, fraction);
    const facing = angle(frame.yaw, next.yaw, fraction);
    ghost.visible = mode.value !== 'pov';
    poseGhost(mainGhost, position, frame, next, fraction);
    if (reference) {
      const bf = reference.frames;
      const bi = Math.min(index, bf.length - 1), b = bf[bi], bn = bf[Math.min(bi + 1, bf.length - 1)];
      const aligned = align.checked, origin = aligned ? bf[0] : first;
      refPosition.set(mix(b.x, bn.x, fraction) - origin.x, mix(b.y, bn.y, fraction) - origin.y,
        mix(b.z, bn.z, fraction) - origin.z);
      if (aligned) refPosition.applyAxisAngle(up, turn);
      poseGhost(refGhost, refPosition, b, bn, fraction, aligned ? turn : 0);
    }
    if (mode.value === 'pov') {
      camera.position.copy(position);
      camera.position.y += frame.sneak ? 1.54 : 1.62;
      camera.rotation.set(-pitch * radians, Math.PI - facing * radians, 0, 'YXZ');
    } else if (mode.value === 'free' && free.isLocked) {
      const forward = Number(keys.has('z') || keys.has('w')) - Number(keys.has('s'));
      const right = Number(keys.has('d')) - Number(keys.has('q') || keys.has('a'));
      const vertical = Number(keys.has(' ')) - Number(keys.has('shift'));
      const distance = (keys.has('control') ? 24 : 10) * elapsed /
        Math.max(1, Math.hypot(forward, right, vertical));
      free.moveForward(forward * distance);
      free.moveRight(right * distance);
      camera.position.y += vertical * distance;
    }
    if (displayed !== index || refresh) {
      refresh = false;
      blockScene.update(index);
      seek.value = index;
      const time = t('unit.seconds', {value: (index / 20).toFixed(2)}) + ' / ' +
        t('unit.seconds', {value: (last / 20).toFixed(2)});
      byId('time').textContent = byId('hotbar-time').textContent = time;
      coordsA.textContent = coords(frame);
      anglesA.textContent = angles(frame);
      paintSummaryA(index);
      paintSummaryB?.(index);
      updateTag(mainGhost, recording, index);
      const sample = legacyPhase ? next : frame;
      const velocity = sample.velocity?.map(n => n.toFixed(3)).join(' / ');
      const active = ['player.inputs.up', 'player.inputs.down', 'player.inputs.left', 'player.inputs.right',
        'player.inputs.jump', 'player.inputs.sneak', 'player.inputs.sprint', 'keys.lmb', 'keys.rmb', 'player.inputs.mmb']
        .map(key => t(key))
        .filter((_, bit) => ((sample.inputs?.[0] ?? 0) | (sample.inputs?.[1] ?? 0)) & (1 << bit));
      byId('telemetry').textContent = t('player.tick') + ' ' + index + ' · ' + coordsA.textContent +
        (velocity ? ' · ' + t('player.velocity') + ' ' + velocity + ' · ' +
          (active.join(' ') || t('player.noInputs')) : '');
      renderKeys('a', sample);
      if (reference) {
        const sampleB = reference.frames[Math.min(index + Number(reference.legacyPhase), reference.frames.length - 1)];
        renderKeys('b', sampleB);
        updateTag(refGhost, reference, index);
        const frameB = reference.frames[Math.min(index, reference.frames.length - 1)];
        coordsB.textContent = coords(frameB);
        anglesB.textContent = angles(frameB);
        renderRows(byId('comparison-data'), compareRows(recording, reference, index));
        byId('comparison-distance').textContent = t('player.distance', {
          distance: position.distanceTo(refPosition).toFixed(2)
        });
      }
      displayed = index;
    }
    renderer.render(scene, camera);
    positionTag(mainGhost);
    positionTag(refGhost);
    animation = requestAnimationFrame(draw);
  }
  const align = byId('align-reference');
  align.onchange = () => { refresh = true; };
  function renderRows(body, rows) {
    body.replaceChildren(...rows.map(values => {
      const row = document.createElement('tr');
      values.forEach((value, i) => {
        const cell = document.createElement(i === 0 ? 'th' : 'td');
        if (i === 0) cell.scope = 'row';
        cell.textContent = value;
        row.append(cell);
      });
      return row;
    }));
  }
  function updateComparisonCopy() {
    if (!reference) return;
    const sec = value => value === undefined ? '—' : t('unit.seconds', {value: (value / 20).toFixed(2)});
    byId('comparison-summary').textContent = t('player.comparisonSummary', {
      a: sec(frames.length - 1),
      b: sec(reference.frames.length - 1)
    });
  }
  function setReference(data) {
    reference = data;
    summaryB.hidden = !data;
    paintSummaryA = createBridgeOverlay(summaryA, recording, data ? 'A · ' : '');
    paintSummaryB = data ? createBridgeOverlay(summaryB, data, 'B · ') : undefined;
    refGhost.skin.set(data?.identity);
    refGhost.jumps = data ? takeoffs(data.frames) : [];
    refGhost.group.visible = Boolean(data);
    byId('comparison-results').hidden = byId('keys-b').hidden = coordsBRow.hidden = !data;
    last = Math.max(frames.length, data?.frames.length ?? 0) - 1;
    seek.max = last;
    tick = Math.min(tick, last);
    loopStart = 0;
    loopEnd = last;
    updateLoop();
    refresh = true;
    if (!data) return;
    turn = quarterTurn(frames, data.frames);
    updateComparisonCopy();
    renderJumpComparison(recording, data, renderRows);
  }
  function updateTag(model, data, index) {
    const previous = model.jumps.findLast(tick => tick <= index);
    const name = data.identity?.name || t(model.key === 'a' ? 'player.playerA' : 'player.playerB');
    model.tag.textContent = name;
    if (previous !== undefined) {
      const fraction = momentum(data.frames[previous].z);
      model.tag.textContent += ' · ' + String(fraction).padStart(3, '0');
    }
  }
  function positionTag(model) {
    if (!model.group.visible) {
      model.tag.hidden = true;
      return;
    }
    tagPosition.copy(model.group.position);
    tagPosition.y += 1.94 * model.group.scale.y;
    tagPosition.project(camera);
    model.tag.hidden = Math.abs(tagPosition.x) > 1 || Math.abs(tagPosition.y) > 1 || Math.abs(tagPosition.z) > 1;
    model.tag.style.left = (tagPosition.x + 1) * 50 + '%';
    model.tag.style.top = (1 - tagPosition.y) * 50 + '%';
  }
  function renderKeys(id, frame) {
    const root = byId('keys-' + id);
    const mask = (frame.inputs?.[0] ?? 0) | (frame.inputs?.[1] ?? 0);
    root.querySelector('.key-missing').hidden = Boolean(frame.inputs);
    root.querySelectorAll('[data-bit]').forEach(key => {
      key.classList.toggle('pressed', Boolean(mask & (1 << Number(key.dataset.bit))));
    });
  }
  const stopLocaleListener = onLocaleChange(() => {
    paintSummaryA = createBridgeOverlay(summaryA, recording, reference ? 'A · ' : '');
    paintSummaryB = reference ? createBridgeOverlay(summaryB, reference, 'B · ') : undefined;
    refresh = true;
    updateSpeed();
    updateLoop();
    setPlaying(playing);
    renderJumpList();
    updateComparisonCopy();
    if (reference) renderJumpComparison(recording, reference, renderRows);
  });
  animation = requestAnimationFrame(draw);
  return {setReference, dispose() {
    cancelAnimationFrame(animation);
    stopLocaleListener();
    resize.disconnect();
    window.removeEventListener('keydown', keyDown);
    window.removeEventListener('keyup', keyUp);
    window.removeEventListener('blur', clearKeys);
    if (free.isLocked) free.unlock();
    free.dispose();
    orbit.dispose();
    blockScene.dispose();
    geometry.dispose();
    mainGhost.skin.dispose();
    refGhost.skin.dispose();
    ghostMaterials.forEach(surface => surface.dispose());
    renderer.dispose();
  }};
}
