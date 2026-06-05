import * as THREE from "https://cdnjs.cloudflare.com/ajax/libs/three.js/0.164.1/three.module.min.js";
import {
  FilesetResolver,
  HandLandmarker
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/vision_bundle.mjs";

(() => {
  const video = document.getElementById("camera");
  const sceneBg = document.getElementById("sceneBg");
  const canvas = document.getElementById("stage");
  const app = document.getElementById("app");
  const scoreEl = document.getElementById("score");
  const flash = document.getElementById("flash");
  const cameraButton = document.getElementById("cameraButton");
  const catchPad = document.getElementById("catchPad");
  const throwPad = document.getElementById("throwPad");
  const playerGlove = document.getElementById("playerGlove");

  const state = {
    hand: "right",
    ball: "baseball",
    scene: "camera",
    score: 0,
    phase: "held",
    startTime: 0,
    duration: 1.55,
    caught: false,
    lastThrow: 0,
    heldSince: 0,
    throwArmed: false,
    throwReadySince: 0,
    throwAnchor: null,
    facingMode: "user",
    fatherActionStart: 0,
    fatherFrame: -1,
    fatherTargetX: 0,
    fatherDisplayX: 0,
    handLandmarker: null,
    handSetupStarted: false,
    lastVideoTime: -1,
    handsActive: false,
    handTargets: { catch: null, throw: null },
    roleMemory: { catch: null, throw: null },
    throwFrom: new THREE.Vector3()
  };

  const ballSpecs = {
    baseball: { radius: 0.22, speed: 1.55, curve: 0.06, spin: 12, screenCatch: 0.13 },
    basketball: { radius: 0.34, speed: 1.78, curve: 0.03, spin: 8, screenCatch: 0.17 },
    wiffle: { radius: 0.24, speed: 1.95, curve: 0.44, spin: 18, screenCatch: 0.14 },
    frisbee: { radius: 0.32, speed: 2.15, curve: 0.28, spin: 16, screenCatch: 0.18 }
  };

  const sceneAssets = {
    camera: "",
    stadium: "./assets/bg-stadium.png",
    underpass: "./assets/bg-underpass.png",
    grass: "./assets/bg-grass.png",
    beach: "./assets/bg-beach.png"
  };

  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(54, 1, 0.01, 80);
  camera.position.set(0, 1.4, 5.6);

  const ambient = new THREE.HemisphereLight(0xe9f2ff, 0x2f261d, 2.4);
  scene.add(ambient);
  const key = new THREE.DirectionalLight(0xfff2d2, 2.6);
  key.position.set(-2.5, 4.6, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xabc8ff, 1.2);
  rim.position.set(3, 2, -2);
  scene.add(rim);

  const textureLoader = new THREE.TextureLoader();
  const fatherFrameCount = 5;
  const fatherTexture = textureLoader.load("./assets/father-sprites.png");
  fatherTexture.colorSpace = THREE.SRGBColorSpace;
  fatherTexture.repeat.set(1 / fatherFrameCount, 1);
  fatherTexture.offset.set(0, 0);
  fatherTexture.wrapS = THREE.ClampToEdgeWrapping;
  fatherTexture.wrapT = THREE.ClampToEdgeWrapping;

  const father = new THREE.Sprite(new THREE.SpriteMaterial({
    map: fatherTexture,
    transparent: true,
    depthWrite: false
  }));
  father.scale.set(2.08, 3.05, 1);
  father.position.set(0, 0.26, -4.6);
  scene.add(father);

  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(1.02, 48),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.18 })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0, -1.28, -4.45);
  scene.add(shadow);

  const catchRing = makeRing(0x81dfb0);
  const throwRing = makeRing(0xf0c25f);
  scene.add(catchRing, throwRing);

  const balls = {};
  let activeBall = null;

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function makeCanvasTexture(draw) {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext("2d");
    draw(ctx, c.width, c.height);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  function baseballTexture() {
    return makeCanvasTexture((ctx, w, h) => {
      const g = ctx.createRadialGradient(190, 160, 20, 256, 256, 350);
      g.addColorStop(0, "#fffaf0");
      g.addColorStop(0.72, "#e5ddcb");
      g.addColorStop(1, "#b8aa92");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#9f1f24";
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.ellipse(114, 256, 70, 300, 0, -1.3, 1.3);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(398, 256, 70, 300, 0, Math.PI - 1.3, Math.PI + 1.3);
      ctx.stroke();
      ctx.lineWidth = 5;
      for (let y = 48; y < 464; y += 31) {
        ctx.beginPath();
        ctx.moveTo(91, y);
        ctx.lineTo(135, y + 16);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(421, y);
        ctx.lineTo(377, y + 16);
        ctx.stroke();
      }
    });
  }

  function basketballTexture() {
    return makeCanvasTexture((ctx, w, h) => {
      const g = ctx.createRadialGradient(178, 152, 10, 256, 256, 354);
      g.addColorStop(0, "#f59c3c");
      g.addColorStop(0.78, "#b9511d");
      g.addColorStop(1, "#69300f");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#21150c";
      ctx.lineWidth = 17;
      ctx.beginPath();
      ctx.moveTo(256, 0);
      ctx.lineTo(256, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, 256);
      ctx.lineTo(w, 256);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(256, 256, 170, 330, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,0.08)";
      for (let i = 0; i < 2500; i++) ctx.fillRect(Math.random() * w, Math.random() * h, 1, 1);
    });
  }

  function wiffleTexture() {
    return makeCanvasTexture((ctx, w, h) => {
      const g = ctx.createRadialGradient(166, 138, 8, 256, 256, 330);
      g.addColorStop(0, "#fff17a");
      g.addColorStop(0.72, "#e2c72a");
      g.addColorStop(1, "#8c7b14");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#161b1f";
      [[155, 130, 34], [250, 107, 28], [335, 158, 36], [180, 258, 38], [300, 274, 42], [240, 386, 34]].forEach(([x, y, r]) => {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      });
    });
  }

  function makeBall(kind) {
    if (kind === "frisbee") {
      const group = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(0.48, 0.58, 0.11, 72),
        new THREE.MeshStandardMaterial({ color: 0xd93658, roughness: 0.42, metalness: 0.02 })
      );
      const top = new THREE.Mesh(
        new THREE.CylinderGeometry(0.3, 0.36, 0.125, 72),
        new THREE.MeshStandardMaterial({ color: 0xf7f5ef, roughness: 0.48 })
      );
      group.add(body, top);
      group.scale.setScalar(0.64);
      return group;
    }

    const texture = kind === "baseball" ? baseballTexture() : kind === "basketball" ? basketballTexture() : wiffleTexture();
    const material = new THREE.MeshStandardMaterial({
      map: texture,
      roughness: kind === "basketball" ? 0.78 : 0.45,
      metalness: 0.02
    });
    return new THREE.Mesh(new THREE.SphereGeometry(1, 64, 40), material);
  }

  Object.keys(ballSpecs).forEach((kind) => {
    balls[kind] = makeBall(kind);
    balls[kind].visible = false;
    scene.add(balls[kind]);
  });

  function makeRing(color) {
    const group = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.018, 12, 64),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75 })
    );
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 16, 12),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 })
    );
    group.add(ring, dot);
    return group;
  }

  function sideFor(role) {
    const throwRight = state.hand === "right";
    if (role === "throw") return throwRight ? 1 : -1;
    return throwRight ? -1 : 1;
  }

  function laneX(role, close) {
    return sideFor(role) * (close ? 1.55 : 0.72);
  }

  function targetScreenX(role) {
    return sideFor(role) > 0 ? 0.78 : 0.22;
  }

  function ease(t) {
    return t * t * (3 - 2 * t);
  }

  function arcPoint(from, to, t, curve, lateral) {
    const e = ease(t);
    const pos = new THREE.Vector3().lerpVectors(from, to, e);
    pos.y += Math.sin(Math.PI * t) * (1.12 + curve * 0.7);
    pos.x += Math.sin(Math.PI * t * 2) * lateral;
    return pos;
  }

  function screenToWorld(x, y, z = 1.08) {
    const point = new THREE.Vector3(x * 2 - 1, 1 - y * 2, 0.5).unproject(camera);
    const direction = point.sub(camera.position).normalize();
    const distance = (z - camera.position.z) / direction.z;
    return camera.position.clone().add(direction.multiplyScalar(distance));
  }

  function worldToScreen(position) {
    const projected = position.clone().project(camera);
    return {
      x: (projected.x + 1) / 2,
      y: (1 - projected.y) / 2
    };
  }

  function setFatherFrame(frame) {
    const next = clamp(frame, 0, fatherFrameCount - 1);
    if (state.fatherFrame === next) return;
    state.fatherFrame = next;
    fatherTexture.offset.x = next / fatherFrameCount;
    fatherTexture.needsUpdate = true;
  }

  function updateFatherFrame(time) {
    if (state.phase === "incoming") {
      const t = clamp((time - state.fatherActionStart) / 0.72, 0, 1);
      if (t < 0.22) setFatherFrame(2);
      else if (t < 0.46) setFatherFrame(3);
      else if (t < 0.78) setFatherFrame(4);
      else setFatherFrame(0);
      return;
    }

    if (state.phase === "outgoing") {
      const t = clamp((time - state.startTime) / state.duration, 0, 1);
      setFatherFrame(t > 0.72 ? 1 : 0);
      return;
    }

    if (state.phase === "fatherHold") {
      const t = clamp((time - state.startTime) / 0.72, 0, 1);
      if (t < 0.38) setFatherFrame(1);
      else if (t < 0.7) setFatherFrame(2);
      else setFatherFrame(3);
      return;
    }

    setFatherFrame(0);
  }

  function resetBall() {
    const now = performance.now() / 1000;
    Object.values(balls).forEach((b) => (b.visible = false));
    activeBall = balls[state.ball];
    activeBall.visible = true;
    activeBall.scale.setScalar(ballSpecs[state.ball].radius);
    state.phase = "held";
    state.startTime = now;
    state.duration = ballSpecs[state.ball].speed;
    state.caught = false;
    state.heldSince = now;
    state.throwArmed = false;
    state.throwReadySince = 0;
    state.throwAnchor = null;
    state.fatherTargetX = 0;
    state.fatherActionStart = 0;
    state.throwFrom.set(laneX("throw", true), -0.72, 1.08);
  }

  function setHand(hand) {
    state.hand = hand;
    app.classList.toggle("right", hand === "right");
    app.classList.toggle("left", hand === "left");
    document.querySelectorAll("#handPicker button").forEach((b) => b.classList.toggle("active", b.dataset.hand === hand));
    updateGloveAsset();
    updatePlayerGlove();
  }

  function updateGloveAsset() {
    const next = "./assets/player-glove-right.png";
    if (!playerGlove.src.endsWith(next.replace("./", ""))) playerGlove.src = next;
  }

  function setBall(kind) {
    state.ball = kind;
    document.querySelectorAll("#ballDock button").forEach((b) => b.classList.toggle("active", b.dataset.ball === kind));
    resetBall();
  }

  function setScene(scene) {
    state.scene = scene;
    document.body.classList.toggle("sceneMode", scene !== "camera");
    sceneBg.style.backgroundImage = sceneAssets[scene] ? `url("${sceneAssets[scene]}")` : "";
    document.querySelectorAll("#sceneDock button").forEach((b) => b.classList.toggle("active", b.dataset.scene === scene));
  }

  function pop() {
    flash.classList.add("on");
    window.setTimeout(() => flash.classList.remove("on"), 120);
    if (navigator.vibrate) navigator.vibrate(22);
  }

  function catchNow(force = false) {
    if (state.phase !== "incoming" || state.caught) return;
    const now = performance.now() / 1000;
    const progress = Math.min(1, (now - state.startTime) / state.duration);
    if (force || progress > 0.68) {
      state.caught = true;
      state.phase = "held";
      state.score += 1;
      scoreEl.textContent = String(state.score);
      state.heldSince = now;
      state.throwArmed = false;
      state.throwReadySince = 0;
      state.throwAnchor = null;
      pop();
    }
  }

  function throwNow(force = false) {
    if (state.phase !== "held") return;
    const now = performance.now() / 1000;
    if (now - state.lastThrow < 0.65) return;
    state.lastThrow = now;
    const trackedThrow = state.handTargets.throw;
    if (trackedThrow) {
      state.throwFrom.copy(screenToWorld(trackedThrow.x, trackedThrow.y, 1.08));
      const releaseBias = (trackedThrow.x - 0.5) * 2.0 + trackedThrow.vx * 0.08;
      state.fatherTargetX = clamp(releaseBias, -0.9, 0.9);
    } else {
      state.throwFrom.set(laneX("throw", true), -0.72, 1.08);
      state.fatherTargetX = sideFor("throw") * 0.24;
    }
    state.throwArmed = false;
    state.throwReadySince = 0;
    state.throwAnchor = null;
    state.phase = "outgoing";
    state.startTime = now;
    state.duration = ballSpecs[state.ball].speed * 0.9;
    pop();
  }

  function landmarkToScreen(landmark) {
    const sw = window.innerWidth;
    const sh = window.innerHeight;
    const vw = video.videoWidth || sw;
    const vh = video.videoHeight || sh;
    const scale = Math.max(sw / vw, sh / vh);
    const drawW = vw * scale;
    const drawH = vh * scale;
    const offsetX = (sw - drawW) / 2;
    const offsetY = (sh - drawH) / 2;
    const rawX = (offsetX + landmark.x * vw * scale) / sw;
    const rawY = (offsetY + landmark.y * vh * scale) / sh;
    return {
      x: clamp(1 - rawX, -0.1, 1.1),
      y: clamp(rawY, -0.1, 1.1),
      z: landmark.z || 0
    };
  }

  function distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function handDataFromLandmarks(landmarks, nowMs) {
    const wrist = landmarkToScreen(landmarks[0]);
    const index = landmarkToScreen(landmarks[5]);
    const middle = landmarkToScreen(landmarks[9]);
    const ring = landmarkToScreen(landmarks[13]);
    const pinky = landmarkToScreen(landmarks[17]);
    const palm = {
      x: (wrist.x + index.x + middle.x + ring.x + pinky.x) / 5,
      y: (wrist.y + index.y + middle.y + ring.y + pinky.y) / 5
    };
    const palmSize = clamp(distance(index, pinky) * 5.2, 0.08, 0.28);
    return {
      x: palm.x,
      y: palm.y,
      wrist,
      middle,
      palmSize,
      angle: Math.atan2(middle.y - wrist.y, middle.x - wrist.x) + Math.PI / 2,
      vx: 0,
      vy: 0,
      time: nowMs
    };
  }

  function updateRoleTarget(role, hand, nowMs) {
    if (!hand) {
      state.handTargets[role] = null;
      return;
    }
    const previous = state.roleMemory[role];
    let history = previous && previous.history ? previous.history.slice(-5) : [];
    if (previous) {
      const dt = Math.max((nowMs - previous.time) / 1000, 0.016);
      hand.vx = (hand.x - previous.x) / dt;
      hand.vy = (hand.y - previous.y) / dt;
      hand.ax = (hand.vx - previous.vx) / dt;
      hand.ay = (hand.vy - previous.vy) / dt;
      hand.prev = { x: previous.x, y: previous.y };
    } else {
      hand.ax = 0;
      hand.ay = 0;
      hand.prev = null;
    }
    hand.speed = Math.hypot(hand.vx, hand.vy);
    hand.accel = Math.hypot(hand.ax || 0, hand.ay || 0);
    history.push({ x: hand.x, y: hand.y, vx: hand.vx, vy: hand.vy, speed: hand.speed, time: nowMs });
    hand.history = history;
    state.roleMemory[role] = { x: hand.x, y: hand.y, vx: hand.vx, vy: hand.vy, speed: hand.speed, time: nowMs, history };
    state.handTargets[role] = hand;
  }

  function bestHandForRole(hands, role, excluded) {
    const targetX = targetScreenX(role);
    return hands
      .filter((hand) => hand !== excluded)
      .map((hand) => ({ hand, distance: Math.abs(hand.x - targetX) }))
      .sort((a, b) => a.distance - b.distance)[0] || null;
  }

  function isOnRoleSide(hand, role, margin = 0.08) {
    const target = targetScreenX(role);
    return target > 0.5 ? hand.x > 0.5 + margin : hand.x < 0.5 - margin;
  }

  function handleHandResults(results, nowMs) {
    const hands = (results.landmarks || []).map((landmarks) => handDataFromLandmarks(landmarks, nowMs));
    state.handsActive = hands.length > 0;
    app.classList.toggle("handTracking", state.handsActive);

    if (!hands.length) {
      updateRoleTarget("catch", null, nowMs);
      updateRoleTarget("throw", null, nowMs);
      playerGlove.style.opacity = "0";
      return;
    }

    const catchPick = bestHandForRole(hands, "catch", null);
    const catchHand = catchPick && catchPick.distance < 0.44 && isOnRoleSide(catchPick.hand, "catch", 0.02) ? catchPick.hand : null;
    const throwPick = bestHandForRole(hands, "throw", catchHand);
    const throwTooCloseToCatch = catchHand && throwPick ? distance(catchHand, throwPick.hand) < 0.22 : false;
    const throwHand = throwPick && !throwTooCloseToCatch && throwPick.distance < 0.36 && isOnRoleSide(throwPick.hand, "throw", 0.08) ? throwPick.hand : null;

    updateRoleTarget("catch", catchHand, nowMs);
    updateRoleTarget("throw", throwHand, nowMs);
    updatePlayerGlove();
  }

  function updatePlayerGlove() {
    const hand = state.handTargets.catch;
    if (!hand) {
      playerGlove.style.opacity = "0";
      return;
    }
    const base = Math.min(window.innerWidth, window.innerHeight);
    const size = clamp(base * hand.palmSize * 2.5, 104, 260);
    const mirror = state.hand === "right" ? 1 : -1;
    playerGlove.style.width = `${size}px`;
    playerGlove.style.opacity = "0.94";
    playerGlove.style.transform = `translate3d(${hand.x * 100}vw, ${hand.y * 100}vh, 0) translate(-50%, -63%) rotate(${hand.angle}rad) scaleX(${mirror})`;
  }

  async function createHandLandmarker(delegate) {
    const vision = await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm");
    return HandLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
        delegate
      },
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.48,
      minHandPresenceConfidence: 0.48,
      minTrackingConfidence: 0.48
    });
  }

  async function initHands() {
    if (state.handLandmarker || state.handSetupStarted) return;
    state.handSetupStarted = true;
    try {
      state.handLandmarker = await createHandLandmarker("GPU");
    } catch (error) {
      try {
        state.handLandmarker = await createHandLandmarker("CPU");
      } catch (fallbackError) {
        state.handSetupStarted = false;
        app.classList.remove("handTracking");
      }
    }
  }

  function detectHands(time) {
    if (!state.handLandmarker || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    if (video.currentTime === state.lastVideoTime) return;
    state.lastVideoTime = video.currentTime;
    const nowMs = Math.round(time * 1000);
    const results = state.handLandmarker.detectForVideo(video, nowMs);
    handleHandResults(results, nowMs);
  }

  function updateGestureControls(time) {
    if (!activeBall || !state.handsActive) return;

    const spec = ballSpecs[state.ball];
    const catchHand = state.handTargets.catch;
    if (state.phase === "incoming" && catchHand) {
      const progress = Math.min(1, (time - state.startTime) / state.duration);
      const ballScreen = worldToScreen(activeBall.position);
      const hit = Math.hypot(catchHand.x - ballScreen.x, catchHand.y - ballScreen.y);
      const sweptHit = catchHand.prev ? distancePointToSegment(ballScreen, catchHand.prev, catchHand) : hit;
      const snapCatch = catchHand.speed > 0.76 && sweptHit < spec.screenCatch * 1.18;
      if (progress > 0.42 && (hit < spec.screenCatch || snapCatch)) catchNow(true);
    }

    const throwHand = state.handTargets.throw;
    if (state.phase === "held" && !throwHand) {
      state.throwArmed = false;
      state.throwReadySince = 0;
      state.throwAnchor = null;
    }
    if (state.phase === "held" && throwHand && time - state.heldSince > 0.35) {
      const inward = -sideFor("throw") * throwHand.vx;
      const lift = -throwHand.vy;
      const speed = Math.hypot(throwHand.vx, throwHand.vy);
      const peak = Math.max(speed, ...((throwHand.history || []).map((point) => point.speed)));
      const side = sideFor("throw");
      const onThrowSide = side > 0 ? throwHand.x > 0.58 : throwHand.x < 0.42;

      if (onThrowSide && !state.throwReadySince) {
        state.throwReadySince = time;
        state.throwAnchor = { x: throwHand.x, y: throwHand.y };
      }

      if (!onThrowSide && !state.throwArmed) {
        state.throwReadySince = 0;
        state.throwAnchor = null;
      }

      if (!onThrowSide && state.throwArmed && speed < 0.35) {
        state.throwArmed = false;
        state.throwReadySince = 0;
        state.throwAnchor = null;
      }

      if (state.throwReadySince && time - state.throwReadySince > 0.16) {
        state.throwArmed = true;
      }

      const anchor = state.throwAnchor || throwHand.prev || throwHand;
      const inwardTravel = -side * (throwHand.x - anchor.x);
      const liftTravel = anchor.y - throwHand.y;
      const strongTravel = inwardTravel > 0.08 || liftTravel > 0.075;
      const shortTravel = inwardTravel > 0.045 || liftTravel > 0.045;
      const forwardSnap = speed > 1.25 && inward > 0.88;
      const liftSnap = speed > 1.2 && lift > 0.88;
      const shortSnap = shortTravel && throwHand.accel > 18 && peak > 1.28 && (inward > 0.58 || lift > 0.62);
      const deliberateRelease = state.throwArmed && ((strongTravel && (forwardSnap || liftSnap)) || shortSnap);

      if (deliberateRelease) throwNow(true);
    }
  }

  function distancePointToSegment(point, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    if (!lengthSq) return Math.hypot(point.x - a.x, point.y - a.y);
    const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq, 0, 1);
    const x = a.x + dx * t;
    const y = a.y + dy * t;
    return Math.hypot(point.x - x, point.y - y);
  }

  function updateRings(time) {
    const pulse = 1 + Math.sin(time * 5.2) * 0.035;
    const catchHand = state.handTargets.catch;
    const throwHand = state.handTargets.throw;
    const catchWorld = catchHand ? screenToWorld(catchHand.x, catchHand.y, 1.0) : new THREE.Vector3(laneX("catch", true), -0.62, 1.0);
    const throwWorld = throwHand ? screenToWorld(throwHand.x, throwHand.y, 1.12) : new THREE.Vector3(laneX("throw", true), -0.82, 1.12);
    catchRing.position.copy(catchWorld);
    throwRing.position.copy(throwWorld);
    catchRing.scale.setScalar(pulse);
    throwRing.scale.setScalar(state.phase === "held" ? 1.16 + Math.sin(time * 9) * 0.05 : 0.9);
    catchRing.visible = state.phase === "incoming";
    throwRing.visible = state.phase === "held";
  }

  function updateBall(time) {
    const spec = ballSpecs[state.ball];
    if (!activeBall) return;

    if (state.phase === "incoming") {
      const t = Math.min(1, (time - state.startTime) / state.duration);
      const from = new THREE.Vector3(state.fatherTargetX + 0.28, 1.26, -4.2);
      const to = new THREE.Vector3(laneX("catch", true), -0.48, 1.08);
      const lateral = state.ball === "wiffle" ? sideFor("catch") * spec.curve : sideFor("catch") * spec.curve * 0.42;
      activeBall.position.copy(arcPoint(from, to, t, spec.curve, lateral));
      if (t > 0.96 && !state.caught) {
        state.score = Math.max(0, state.score - 1);
        scoreEl.textContent = String(state.score);
        resetBall();
      }
    } else if (state.phase === "held") {
      const throwHand = state.handTargets.throw;
      if (throwHand) {
        activeBall.position.copy(screenToWorld(throwHand.x, throwHand.y, 1.1));
      } else {
        activeBall.position.set(laneX("throw", true), -0.78 + Math.sin(time * 4) * 0.025, 1.1);
      }
    } else if (state.phase === "outgoing") {
      const t = Math.min(1, (time - state.startTime) / state.duration);
      const to = new THREE.Vector3(state.fatherTargetX + 0.08, 1.22, -4.15);
      activeBall.position.copy(arcPoint(state.throwFrom, to, t, spec.curve * 0.6, -sideFor("throw") * spec.curve * 0.28));
      if (t >= 1) {
        state.phase = "fatherHold";
        state.startTime = time;
        state.fatherActionStart = time;
      }
    } else if (state.phase === "fatherHold") {
      activeBall.position.set(state.fatherTargetX + 0.12, 1.02 + Math.sin(time * 6) * 0.02, -4.1);
      if (time - state.startTime > 0.78) {
        state.phase = "incoming";
        state.startTime = time;
        state.duration = spec.speed;
        state.caught = false;
        state.fatherActionStart = time;
      }
    }

    activeBall.rotation.x += 0.014 * spec.spin;
    activeBall.rotation.y += 0.019 * spec.spin;
    if (state.ball === "frisbee") {
      activeBall.rotation.z += 0.08;
      activeBall.rotation.x = Math.PI / 2 + Math.sin(time * 4) * 0.1;
    }
  }

  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = h > w ? 58 : 46;
    camera.updateProjectionMatrix();
    updatePlayerGlove();
  }

  async function startCamera() {
    try {
      if (video.srcObject) video.srcObject.getTracks().forEach((track) => track.stop());
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: state.facingMode,
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });
      video.srcObject = stream;
      await video.play();
      cameraButton.textContent = state.facingMode === "user" ? "◉" : "◎";
      initHands();
    } catch (error) {
      cameraButton.textContent = "◎";
    }
  }

  function animate() {
    const time = performance.now() / 1000;
    detectHands(time);
    updateGestureControls(time);
    updateFatherFrame(time);
    const fatherGoalX = state.phase === "outgoing" || state.phase === "fatherHold" || state.phase === "incoming" ? state.fatherTargetX : 0;
    state.fatherDisplayX += (fatherGoalX - state.fatherDisplayX) * 0.075;
    father.position.x = state.fatherDisplayX + Math.sin(time * 0.72) * 0.018;
    father.material.opacity = 0.98;
    shadow.position.x = father.position.x;
    shadow.scale.set(1 + Math.sin(time * 0.8) * 0.025, 1 + Math.sin(time * 0.8) * 0.025, 1);
    updateRings(time);
    updateBall(time);
    renderer.render(scene, camera);
    requestAnimationFrame(animate);
  }

  document.querySelectorAll("#handPicker button").forEach((button) => {
    button.addEventListener("pointerdown", () => setHand(button.dataset.hand));
  });

  document.querySelectorAll("#ballDock button").forEach((button) => {
    button.addEventListener("pointerdown", () => setBall(button.dataset.ball));
  });

  document.querySelectorAll("#sceneDock button").forEach((button) => {
    button.addEventListener("pointerdown", () => setScene(button.dataset.scene));
  });

  catchPad.addEventListener("pointerdown", () => catchNow());
  throwPad.addEventListener("pointerdown", () => throwNow());
  cameraButton.addEventListener("pointerdown", () => {
    state.facingMode = state.facingMode === "user" ? "environment" : "user";
    startCamera();
  });
  window.addEventListener("resize", resize);
  window.addEventListener("orientationchange", () => setTimeout(resize, 150));

  setHand("right");
  setScene("camera");
  setFatherFrame(0);
  resize();
  resetBall();
  animate();
  startCamera();
})();
