/*!
 * FaqBot — OTTO, el asistente de preguntas frecuentes con el robot 3D low poly.
 * Nombre estándar en todas las apps:
 *   🇲🇽 OTTO: Optimizador Tecnológico de Tus Operaciones
 *   🇺🇸 OTTO: Optimized Tech Teammate for Operations
 * El subtítulo muestra el significado en el idioma de la página (<html lang>, o la opción lang: 'es' | 'en').
 *
 * Uso:
 *   <script src="faq-bot.js"></script>
 *   <script>
 *     FaqBot.init({
 *       greeting: '¡Hola! Soy OTTO. ¿Te ayudo con algo?',
 *       faqs: [
 *         { q: '¿Cuál es el horario?', a: 'De lunes a viernes, de 9:00 a 18:00.' },
 *         { q: '¿Dónde están?', a: 'En Av. Ejemplo 123.', link: { text: 'Ver mapa', url: 'https://...' } }
 *       ]
 *     });
 *   </script>
 *
 * Opciones: name ('OTTO'), lang ('es' | 'en'; por defecto el de <html lang>), subtitle, greeting, intro, more, faqs, contact {text,url}, position ('right'|'left'),
 * openOnLoad (true), openDelay (1800 ms), accent ('#1b2f5e'), eyes ('#a9d4ff').
 * Recorrido guiado: tour [{ target, title, text, route?, keywords? }], tourLabels { page, full }, tourDone,
 * navigate(route), getRoute(). Métodos: tour('page' | 'full'), endTour().
 * Preguntas escritas (sin IA, en el navegador): search (true), synonyms [['pin','nip',...]], faqs[].keywords,
 * searchTexts { placeholder, ... }, onUnanswered({ text, result, route, suggestions, lang }) para el registro
 * de preguntas sin respuesta (result: 'no_match' | 'none_of_suggestions' | 'wrong_answer').
 * Necesita three.js r128 en /vendor/three.r128.min.js (constante THREE_URL).
 * Versión con las correcciones de GUIA_OTTO.md (sección 7), las opciones ui, subtitle y suggest
 * y el recorrido guiado con velo de vidrio polarizado.
 */
(function () {
  'use strict';
  if (window.FaqBot) return;

  // Copia local: el servidor puede no tener salida a internet.
  var THREE_URL = '/vendor/three.r128.min.js';

  // Nombre estándar del asistente y su significado en cada idioma. No cambiar por app.
  var OTTO = {
    name: 'OTTO',
    es: 'Optimizador Tecnológico de Tus Operaciones',
    en: 'Optimized Tech Teammate for Operations'
  };
  function idiomaPagina() { return /^en(-|$)/i.test(document.documentElement.lang || '') ? 'en' : 'es'; }
  var DEFAULTS = {
    name: OTTO.name,
    lang: null,       // null = idioma de <html lang>
    subtitle: null,   // null = significado de OTTO en ese idioma
    greeting: '¡Hola! Soy OTTO. ¿Tienes alguna duda?',
    intro: 'Elige una pregunta:',
    more: '¿Te ayudo con algo más?',
    suggest: 3,
    ui: '#0071e3',
    faqs: [],
    contact: null,
    position: 'right',
    openOnLoad: true,
    openDelay: 1800,
    accent: '#1b2f5e',
    eyes: '#a9d4ff',
    tour: [],
    tourLabels: { page: 'Explícame esta pantalla', full: 'Recorrido por toda la app' },
    tourDone: '¡Listo! Ese fue el recorrido. Si algo no quedó claro, pregúntame.',
    navigate: null,
    getRoute: null,
    search: true,
    synonyms: [],
    searchTexts: null,
    onUnanswered: null
  };

  // Brújula del chip de recorrido (SVG fijo, sin datos del usuario).
  var ICONO_TOUR = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m16.24 7.76-2.12 6.36-6.36 2.12 2.12-6.36z"/></svg>';
  // window.CSS: la variable local CSS (hoja de estilos del widget) tapa a la global.
  var CLIP_PATH = !!(window.CSS && window.CSS.supports && window.CSS.supports('clip-path', 'path(evenodd, "M0 0H1V1Z")'));

  function loadThree() {
    return new Promise(function (res, rej) {
      if (window.THREE) return res(window.THREE);
      var s = document.querySelector('script[data-faqbot-three]');
      if (!s) {
        s = document.createElement('script');
        s.src = THREE_URL; s.async = true; s.setAttribute('data-faqbot-three', '');
        document.head.appendChild(s);
      }
      s.addEventListener('load', function () { window.THREE ? res(window.THREE) : rej(); });
      s.addEventListener('error', rej);
    });
  }

  var CSS = [
    ':host{all:initial}',
    '.wrap{--navy:#1b2f5e;--soft:#eef2fa;--line:#d3dbeb;position:fixed;bottom:calc(10px + var(--faqbot-bottom, 0px));right:12px;z-index:2147483000;display:flex;flex-direction:column;align-items:flex-end;pointer-events:none;font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#14213d;-webkit-font-smoothing:antialiased}',
    '.wrap.left{right:auto;left:12px;align-items:flex-start}',
    '.wrap>*{pointer-events:auto}',
    '.bubble{position:relative;box-sizing:border-box;width:min(330px,calc(100vw - 24px));margin:0 0 4px;background:#fff;border:1.5px solid var(--ui);border-radius:16px;box-shadow:0 14px 36px rgba(15,30,70,.22);display:flex;flex-direction:column;max-height:min(470px,calc(100vh - 210px));transform-origin:calc(100% - 75px) 100%;animation:pop .22s cubic-bezier(.2,.9,.3,1.3)}',
    '.left .bubble{transform-origin:75px 100%}',
    '.bubble[hidden]{display:none}',
    '.bubble::after{content:"";position:absolute;bottom:-9px;right:66px;width:16px;height:16px;background:#fff;border-right:1.5px solid var(--ui);border-bottom:1.5px solid var(--ui);transform:rotate(45deg)}',
    '.left .bubble::after{right:auto;left:66px}',
    '@keyframes pop{from{opacity:0;transform:scale(.85) translateY(8px)}to{opacity:1;transform:none}}',
    'header{display:flex;align-items:center;gap:10px;padding:10px 8px 10px 14px;border-radius:14px 14px 0 0;background:var(--ui);color:#fff;font-weight:650}',
    'header .tit{display:flex;flex-direction:column;line-height:1.2}header small{font-weight:400;font-size:11.5px;opacity:.85}',
    'header i{width:8px;height:8px;border-radius:50%;background:#2fae6b;box-shadow:0 0 0 3px rgba(47,174,107,.18)}',
    '.x{margin-left:auto;width:32px;height:32px;border:0;border-radius:8px;background:none;color:#fff;font:20px/1 system-ui,sans-serif;cursor:pointer;opacity:.85}',
    '.x:hover{background:rgba(255,255,255,.18);opacity:1}',
    '.cuerpo{position:relative;overflow-y:auto;overscroll-behavior:contain;min-height:0}',
    '.log{padding:12px 14px 4px;display:flex;flex-direction:column;gap:8px}',
    '.msg{max-width:88%;padding:8px 11px;border-radius:12px;white-space:pre-line;overflow-wrap:anywhere;animation:in .2s ease-out}',
    '@keyframes in{from{opacity:0;transform:translateY(4px)}}',
    '.msg.bot{background:var(--soft);border-bottom-left-radius:4px;align-self:flex-start}',
    '.msg.user{background:var(--ui);color:#fff;border-bottom-right-radius:4px;align-self:flex-end}',
    '.msg a{display:inline-block;margin-top:6px;color:var(--navy);font-weight:600}',
    '.typing{display:flex;gap:4px;padding:12px}',
    '.typing span{width:6px;height:6px;border-radius:50%;background:var(--navy);opacity:.35;animation:dot 1s infinite}',
    '.typing span:nth-child(2){animation-delay:.15s}.typing span:nth-child(3){animation-delay:.3s}',
    '@keyframes dot{40%{opacity:1;transform:translateY(-3px)}}',
    '.opts{padding:6px 12px 12px;display:flex;flex-direction:column;gap:6px}',
    '.lbl{font-size:12.5px;color:#5b6b8c;margin:2px 2px 0}',
    '.chip{text-align:left;font:inherit;background:#fff;color:var(--ui);border:1px solid var(--line);border-radius:10px;padding:9px 11px;min-height:40px;cursor:pointer;transition:background .15s,border-color .15s}',
    '.chip:hover{border-color:var(--ui);background:#f4f7fd}',
    '.chip.alt{color:#5b6b8c;border-style:dashed;text-decoration:none;display:flex;align-items:center;box-sizing:border-box}',
    'button:focus-visible,a:focus-visible{outline:2px solid var(--navy);outline-offset:2px}',
    '.robot{position:relative;width:150px;height:176px;border:0;padding:0;background:none;cursor:pointer;border-radius:24px;-webkit-tap-highlight-color:transparent}',
    '.robot canvas{display:block;width:100%;height:100%}',
    '.fb{display:none;position:absolute;right:18px;bottom:14px;width:60px;height:60px;border-radius:50%;background:var(--navy);color:#fff;font:700 26px/60px system-ui,sans-serif;text-align:center;box-shadow:0 8px 20px rgba(15,30,70,.3)}',
    '.robot.nogl .fb{display:block}.robot.nogl canvas{display:none}',
    '.left .fb{right:auto;left:18px}',
    '@media (max-width:480px){.robot{width:112px;height:132px}.bubble::after{right:47px}.left .bubble::after{left:47px}}',
    // ---- recorrido guiado: chips, tarjeta del paso, velo polarizado y anillo ----
    '.chip.tour{display:flex;align-items:center;gap:9px;font-weight:600;background:color-mix(in srgb,var(--ui) 7%,#fff);border-color:color-mix(in srgb,var(--ui) 30%,#fff)}',
    '.chip.tour svg{flex:none}',
    '.chip.tour:hover{background:color-mix(in srgb,var(--ui) 12%,#fff)}',
    '.cuerpo[hidden],.paso[hidden]{display:none}',
    '.paso{padding:12px 14px 14px;display:flex;flex-direction:column;gap:10px;overflow-y:auto;min-height:0}',
    '.ptit{margin:0;font-weight:700;font-size:15px;line-height:1.3;color:#14213d}',
    '.paso .msg{max-width:none;animation:none}',
    '.dots{display:flex;gap:5px;flex-wrap:wrap}',
    '.dots i{width:6px;height:6px;border-radius:3px;background:var(--line);transition:width .25s,background .25s}',
    '.dots i.on{width:18px;background:var(--ui)}.dots i.ya{background:color-mix(in srgb,var(--ui) 45%,#fff)}',
    '.pbar{display:flex;gap:6px;align-items:center}.pbar span{flex:1}',
    '.pbtn{font:inherit;font-size:13px;font-weight:600;height:34px;padding:0 12px;border-radius:10px;border:1px solid var(--line);background:#fff;color:var(--ui);cursor:pointer;transition:background .15s,border-color .15s}',
    '.pbtn:hover{border-color:var(--ui)}',
    '.pbtn.main{background:var(--ui);border-color:var(--ui);color:#fff}.pbtn.main:hover{filter:brightness(1.08)}',
    '.pbtn.ghost{border-color:transparent;background:none;color:#5b6b8c}.pbtn.ghost:hover{background:#f4f7fd}',
    '.pbtn:disabled{opacity:.4;cursor:default}',
    '.veil{position:fixed;inset:0;z-index:2147482990;background:rgba(27,37,55,.24);opacity:0;transition:opacity .3s ease}',
    '.veil.glass{-webkit-backdrop-filter:blur(6px) saturate(.6) brightness(.93);backdrop-filter:blur(6px) saturate(.6) brightness(.93)}',
    '.veil.on{opacity:1}.veil[hidden],.ring[hidden]{display:none}',
    '.ring{position:fixed;left:0;top:0;z-index:2147482995;box-sizing:border-box;pointer-events:none;border-radius:16px;border:1.5px solid rgba(255,255,255,.9);box-shadow:0 0 0 4px color-mix(in srgb,var(--ui) 28%,transparent),0 0 28px color-mix(in srgb,var(--ui) 45%,transparent);animation:halo 2.4s ease-in-out infinite}',
    '.ring.solo{animation:none;box-shadow:0 0 0 4px color-mix(in srgb,var(--ui) 28%,transparent),0 0 0 200vmax rgba(27,37,55,.4)}',
    '@keyframes halo{50%{box-shadow:0 0 0 7px color-mix(in srgb,var(--ui) 15%,transparent),0 0 38px color-mix(in srgb,var(--ui) 55%,transparent)}}',
    // ---- pregunta escrita ----
    '.pregunta{display:flex;gap:6px;padding:8px 10px 10px;border-top:1px solid var(--line);flex:none}',
    '.pregunta[hidden]{display:none}',
    '.pregunta input{flex:1;min-width:0;box-sizing:border-box;height:38px;padding:0 11px;font:inherit;color:#14213d;background:var(--soft);border:1px solid var(--line);border-radius:10px;outline:none}',
    '.pregunta input:focus{border-color:var(--ui);background:#fff;box-shadow:0 0 0 3px color-mix(in srgb,var(--ui) 18%,transparent)}',
    '.enviar{flex:none;width:38px;height:38px;border:0;border-radius:10px;background:var(--ui);color:#fff;cursor:pointer;display:grid;place-items:center}',
    '.enviar:disabled{opacity:.45;cursor:default}',
    '.fuente{display:block;font-size:12px;font-weight:600;color:#5b6b8c;margin-bottom:3px}',
    '@media (max-width:480px){.pregunta input{font-size:16px}}',
    '@media (prefers-reduced-motion:reduce){.bubble,.msg{animation:none}.typing span{animation:none;opacity:.6}.ring{animation:none}.veil,.dots i{transition:none}}'
  ].join('');

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // ---------------- robot 3D ----------------
  function createRobot(canvas, THREE, cfg) {
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
    var ease = function (x) { return x < .5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2; };
    var damp = function (a, b, k, dt) { return a + (b - a) * (1 - Math.exp(-k * dt)); };
    var C = function (hex) { return new THREE.Color(hex).convertSRGBToLinear(); };
    var flat = function (color, o) {
      return new THREE.MeshStandardMaterial(Object.assign({ color: C(color), flatShading: true, roughness: .8, metalness: 0 }, o || {}));
    };
    var basic = function (color) { return new THREE.MeshBasicMaterial({ color: C(color), toneMapped: false }); };

    function rbox(w, h, d, r) {
      var S = 4;
      r = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4);
      var g = new THREE.BoxGeometry(2, 2, 2, S, S, S), p = g.attributes.position;
      var inner = [w / 2 - r, h / 2 - r, d / 2 - r], v = [0, 0, 0], c = [0, 0, 0];
      for (var i = 0; i < p.count; i++) {
        v[0] = p.getX(i); v[1] = p.getY(i); v[2] = p.getZ(i);
        for (var k = 0; k < 3; k++) {
          var a = v[k], m = Math.abs(a), s = Math.sign(a);
          v[k] = m <= .5 ? a / .5 * inner[k] : s * (inner[k] + (m - .5) / .5 * r);
          c[k] = clamp(v[k], -inner[k], inner[k]);
        }
        var nx = v[0] - c[0], ny = v[1] - c[1], nz = v[2] - c[2], L = Math.hypot(nx, ny, nz) || 1;
        p.setXYZ(i, c[0] + nx / L * r, c[1] + ny / L * r, c[2] + nz / L * r);
      }
      g.computeVertexNormals();
      return g;
    }

    var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true });
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;

    var scene = new THREE.Scene();
    var camera = new THREE.PerspectiveCamera(28, 150 / 176, .1, 50);
    camera.position.set(0, 1.9, 8.4);
    camera.lookAt(0, 1.62, 0);

    scene.add(new THREE.HemisphereLight(C(0xe6eeff), C(0x7d8aa8), .95));
    var key = new THREE.DirectionalLight(0xffffff, 1.15); key.position.set(-3, 5, 6); scene.add(key);
    var fill = new THREE.DirectionalLight(C(0x9db8ff), .45); fill.position.set(4, 2, -3); scene.add(fill);

    var NAVY = cfg.accent, NAVY_HI = new THREE.Color(cfg.accent).lerp(new THREE.Color('#4a7be0'), .55).getHex();
    var M = {
      white: flat(0xeef1f6, { roughness: .55 }),
      light: flat(0xbac3d3, { roughness: .6 }),
      mid: flat(0x7a8497, { roughness: .6, metalness: .2 }),
      dark: flat(0x1a2235, { roughness: .45, metalness: .35 }),
      visor: flat(0x05070c, { roughness: .18, metalness: .4 }),
      eye: basic(cfg.eyes),
      navy: basic(NAVY),
      pulse: basic(NAVY),
      stem: flat(NAVY, { roughness: .5 })
    };
    var navyC = C(NAVY), hiC = C(NAVY_HI);
    var mesh = function (g, m, x, y, z) { var o = new THREE.Mesh(g, m); o.position.set(x || 0, y || 0, z || 0); return o; };

    var root = new THREE.Group(); scene.add(root);
    var rig = new THREE.Group(); root.add(rig);

    var legGeo = rbox(.3, .42, .32, .08), footGeo = rbox(.36, .15, .44, .05), seamGeo = rbox(.31, .05, .33, .02);
    function makeLeg(x) {
      var pv = new THREE.Group(); pv.position.set(x, .56, 0);
      pv.add(mesh(legGeo, M.light, 0, -.2, 0), mesh(seamGeo, M.navy, 0, -.385, 0), mesh(footGeo, M.white, 0, -.475, .04));
      rig.add(pv); return pv;
    }
    var legL = makeLeg(-.22), legR = makeLeg(.22);

    var body = new THREE.Group(); body.position.y = .56; rig.add(body);
    body.add(mesh(rbox(.7, .13, .5, .04), M.mid, 0, .06, 0));
    body.add(mesh(rbox(.86, .74, .62, .16), M.white, 0, .42, 0));
    body.add(mesh(rbox(.44, .38, .06, .05), M.dark, 0, .44, .3));
    var core = mesh(rbox(.17, .17, .04, .03), M.pulse, 0, .44, .335); body.add(core);
    body.add(mesh(new THREE.CylinderGeometry(.13, .15, .16, 6), M.dark, 0, .84, 0));

    var armGeo = rbox(.2, .52, .22, .07), tipGeo = rbox(.2, .08, .22, .03), jointGeo = new THREE.IcosahedronGeometry(.11, 0);
    function makeArm(s) {
      var pv = new THREE.Group(); pv.position.set(s * .53, .68, 0);
      pv.add(mesh(jointGeo, M.light), mesh(armGeo, M.white, s * .03, -.3, 0), mesh(tipGeo, M.navy, s * .03, -.6, 0));
      body.add(pv); return pv;
    }
    var armL = makeArm(-1), armR = makeArm(1);

    var head = new THREE.Group(); head.position.y = .9; body.add(head);
    head.add(mesh(rbox(1.5, 1.0, 1.06, .24), M.white, 0, .52, 0));
    head.add(mesh(rbox(1.12, .64, .12, .1), M.visor, 0, .5, .5));
    var eyesG = new THREE.Group(); eyesG.position.set(0, .5, .565); head.add(eyesG);
    var eyeGeo = rbox(.15, .3, .03, .05);
    var eyeL = mesh(eyeGeo, M.eye, -.18), eyeR = mesh(eyeGeo, M.eye, .18);
    var arcGeo = new THREE.TorusGeometry(.085, .032, 3, 6, Math.PI);
    var happyL = mesh(arcGeo, M.eye, -.18, -.04), happyR = mesh(arcGeo, M.eye, .18, -.04);
    happyL.visible = happyR.visible = false;
    eyesG.add(eyeL, eyeR, happyL, happyR);

    [-1, 1].forEach(function (s) {
      var g = new THREE.Group(); g.position.set(s * .75, .5, 0);
      var cyl = mesh(new THREE.CylinderGeometry(.2, .22, .14, 8), M.light); cyl.rotation.z = Math.PI / 2; cyl.position.x = s * .05; g.add(cyl);
      var ring = mesh(new THREE.TorusGeometry(.14, .026, 3, 8), M.navy); ring.rotation.y = Math.PI / 2; ring.position.x = s * .125; g.add(ring);
      var cap = mesh(new THREE.CylinderGeometry(.09, .09, .03, 8), M.dark); cap.rotation.z = Math.PI / 2; cap.position.x = s * .125; g.add(cap);
      var dot = mesh(new THREE.OctahedronGeometry(.04, 0), M.eye); dot.position.x = s * .145; g.add(dot);
      head.add(g);
    });

    head.add(mesh(new THREE.CylinderGeometry(.09, .12, .08, 6), M.mid, 0, 1.05, 0));
    var ballGeo = new THREE.OctahedronGeometry(.05, 0);
    function seg(len) { var g = new THREE.Group(); g.add(mesh(new THREE.CylinderGeometry(.025, .03, len, 4), M.stem, 0, len / 2, 0)); return g; }
    var ant1 = seg(.22); ant1.position.y = 1.08; head.add(ant1);
    var ant2 = seg(.2); ant2.position.y = .22; ant1.add(ant2); ant1.add(mesh(ballGeo, M.navy, 0, .22, 0));
    var ant3 = seg(.17); ant3.position.y = .2; ant2.add(ant3); ant2.add(mesh(ballGeo, M.navy, 0, .2, 0));
    var tip = mesh(new THREE.IcosahedronGeometry(.08, 0), M.pulse, 0, .24, 0); ant3.add(tip);

    var thinkG = new THREE.Group(); thinkG.position.y = .55; head.add(thinkG);
    var cubeGeo = new THREE.BoxGeometry(.07, .07, .07);
    for (var i = 0; i < 8; i++) {
      var a = i / 8 * Math.PI * 2;
      thinkG.add(mesh(cubeGeo, i % 3 ? M.navy : M.eye, Math.cos(a) * 1.02, 0, Math.sin(a) * 1.02));
    }
    thinkG.visible = false;

    // sombra suave en el piso (sirve sobre fondos claros y oscuros)
    var sc = document.createElement('canvas'); sc.width = sc.height = 64;
    var sx = sc.getContext('2d'), gr = sx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(10,20,50,.45)'); gr.addColorStop(1, 'rgba(10,20,50,0)');
    sx.fillStyle = gr; sx.fillRect(0, 0, 64, 64);
    var shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.y = .005; scene.add(shadow);

    var sparks = [];
    for (var j = 0; j < 20; j++) {
      var s = mesh(cubeGeo, j % 3 ? M.navy : M.eye); s.visible = false; scene.add(s);
      sparks.push({ m: s, v: new THREE.Vector3(), life: 0, max: 1 });
    }

    // ---------- estado ----------
    var R = { y: 0, vy: 0, air: false, state: 'idle', st: 0, dur: 0, blinkT: 2, blink: 0, happyT: 0, think: 0, squash: 0, idleT: 0 };
    var J = { legL: 0, legR: 0, armLz: -.08, armRz: .08, armLx: 0, armRx: 0, headY: 0, headX: 0, headZ: 0, bodyX: 0, bodyZ: 0, bob: 0, eyeX: 0, eyeY: 0, spin: 0 };
    var look = { x: 0, y: 0, tx: 0, ty: 0 };
    var t = 0, nextAuto = 6, quiet = false, running = true;

    function setState(s, dur) { R.state = s; R.st = 0; R.dur = dur; }
    function hop(v) { if (!R.air) { R.vy = v; R.air = true; } }
    var api = {
      wave: function () { setState('wave', 2.2); },
      look: function () { setState('look', 2.9); },
      dance: function () { setState('dance', reduce ? 1.5 : 3.8); },
      think: function (sec) { setState('think', sec || 3.2); },
      idle: function () { setState('idle', 0); },
      jump: function () { hop(4); },
      happy: function (sec) { R.happyT = sec || 1.6; },
      celebrate: function () {
        R.happyT = 1.7;
        sparks.forEach(function (s) {
          var a = Math.random() * Math.PI * 2, up = 2.2 + Math.random() * 1.6, out = .6 + Math.random() * .7;
          s.m.position.set(0, R.y + 2.3, 0);
          s.v.set(Math.cos(a) * out, up, Math.sin(a) * out * .5);
          s.max = s.life = .6 + Math.random() * .5; s.m.visible = true;
        });
        hop(3.4);
      },
      setQuiet: function (q) { quiet = q; R.idleT = 0; },
      lookAt: function (x, y) { look.tx = clamp(x, -1, 1); look.ty = clamp(y, -1, 1); }
    };

    function update(dt) {
      t += dt; R.st += dt;
      if (R.air) {
        R.vy -= 16 * dt; R.y += R.vy * dt;
        if (R.y <= 0) { R.y = 0; R.air = false; R.vy = 0; R.squash = .18; }
      }
      R.squash = Math.max(0, R.squash - dt);
      if (R.state !== 'idle' && R.st > R.dur) setState('idle', 0);
      R.blinkT -= dt;
      if (R.blinkT < 0) { R.blink = .13; R.blinkT = 2 + Math.random() * 3.5; }
      R.blink = Math.max(0, R.blink - dt);
      R.happyT = Math.max(0, R.happyT - dt);
      if (!reduce && R.state === 'idle' && !R.air) {
        R.idleT += dt;
        if (R.idleT > nextAuto) {
          R.idleT = 0; nextAuto = quiet ? 9 + Math.random() * 6 : 6 + Math.random() * 5;
          var pool = quiet ? ['look', 'none', 'none'] : ['look', 'wave', 'jump', 'look', 'dance', 'think'];
          var pick = pool[Math.floor(Math.random() * pool.length)];
          if (pick !== 'none') api[pick]();
        }
      } else R.idleT = 0;
    }

    function animate(dt) {
      var T = { legL: 0, legR: 0, armLz: -.08, armRz: .08, armLx: 0, armRx: 0, headY: 0, headX: 0, headZ: 0, bodyX: 0, bodyZ: 0, bob: 0, eyeX: 0, eyeY: 0, spin: 0 };
      var k = 10, happy = R.happyT > 0, thinkT = 0;
      look.x = damp(look.x, look.tx, 6, dt); look.y = damp(look.y, look.ty, 6, dt);

      if (R.air) {
        T.armLz = -2.2; T.armRz = 2.2; T.legL = .3; T.legR = -.15; T.headX = R.vy > 0 ? -.12 : .08; k = 14;
      } else if (R.state === 'wave') {
        T.armRz = 2.55 + Math.sin(R.st * 12) * .35; T.headZ = -.14; T.bob = Math.abs(Math.sin(R.st * 3)) * .02;
        T.headY = look.x * .4; happy = happy || R.st > .3;
      } else if (R.state === 'look') {
        var dir = R.st < .95 ? -1 : R.st < 1.95 ? 1 : 0;
        T.headY = dir * .8; T.eyeX = dir * .07; T.headX = R.st > 1.95 ? .08 : 0;
      } else if (R.state === 'dance') {
        var w = R.st * Math.PI * 2;
        T.bob = Math.abs(Math.sin(w)) * .1; T.bodyZ = Math.sin(w) * .18;
        T.armLz = -(1.3 + Math.sin(w * 2) * .9); T.armRz = 1.3 + Math.cos(w * 2) * .9;
        T.legL = Math.sin(w * 2) * .3; T.legR = -Math.sin(w * 2) * .3; T.headY = Math.sin(w) * .35; T.headZ = -Math.sin(w) * .12;
        T.spin = reduce ? 0 : ease(clamp(R.st / 3.6, 0, 1)) * Math.PI * 2; happy = true; k = 16;
      } else if (R.state === 'think') {
        T.headX = -.28; T.headZ = .16; T.eyeY = .06; T.eyeX = .04;
        T.armRx = -1.35; T.armRz = .55; T.bob = Math.sin(t * 2) * .01; thinkT = 1;
      } else {
        T.bob = (Math.sin(t * 2.1) + 1) * .008; T.headZ = Math.sin(t * .9) * .03;
        T.headY = look.x * .7 + Math.sin(t * .45) * .06; T.headX = look.y * .28;
        T.eyeX = look.x * .07; T.eyeY = -look.y * .05;
      }
      if (reduce) T.bob = 0;
      for (var n in J) J[n] = damp(J[n], T[n], n === 'spin' ? 18 : k, dt);
      if (R.state !== 'dance' && J.spin > 3) J.spin = 0;
      R.think = damp(R.think, thinkT, 6, dt);

      root.position.y = R.y;
      root.rotation.y = -.18 + J.spin;
      rig.position.y = J.bob;
      var sq = R.squash / .18;
      rig.scale.set(1 + sq * .06, 1 - sq * .1, 1 + sq * .06);
      legL.rotation.x = J.legL; legR.rotation.x = J.legR;
      armL.rotation.set(J.armLx, 0, J.armLz); armR.rotation.set(J.armRx, 0, J.armRz);
      body.rotation.set(J.bodyX, 0, J.bodyZ);
      head.rotation.set(J.headX, J.headY + .18, J.headZ);
      eyesG.position.set(J.eyeX, .5 + J.eyeY, .565);

      eyeL.visible = eyeR.visible = !happy; happyL.visible = happyR.visible = happy;
      eyeL.scale.y = eyeR.scale.y = R.blink > 0 ? .12 : 1;

      var sp = R.state === 'dance' ? 9 : R.state === 'think' ? 5 : 3;
      var lag = R.air ? (R.vy > 0 ? .35 : -.25) : 0;
      ant1.rotation.set(lag * .4, 0, -.12 + Math.sin(t * sp) * .1);
      ant2.rotation.set(lag * .6, 0, .32 + Math.sin(t * sp - .8) * .18);
      ant3.rotation.set(lag * .8, 0, -.18 + Math.sin(t * sp - 1.6) * .26);
      var pk = R.state === 'think' ? .5 + .5 * Math.sin(t * 12) : .5 + .5 * Math.sin(t * 2.6);
      M.pulse.color.copy(navyC).lerp(hiC, pk);

      thinkG.visible = R.think > .02;
      thinkG.scale.setScalar(Math.max(.001, R.think));
      thinkG.rotation.y += dt * 1.8;
      thinkG.children.forEach(function (c, i) { c.rotation.x += dt * 2; c.rotation.y += dt * 3; c.position.y = Math.sin(t * 3 + i) * .12; });

      var lift = clamp(R.y / 1.2, 0, 1);
      shadow.scale.setScalar(1 - lift * .35);
      shadow.material.opacity = 1 - lift * .5;

      sparks.forEach(function (s) {
        if (!s.m.visible) return;
        s.life -= dt;
        if (s.life <= 0) { s.m.visible = false; return; }
        s.v.y -= 9 * dt;
        s.m.position.addScaledVector(s.v, dt);
        s.m.rotation.x += dt * 6; s.m.rotation.y += dt * 4;
        s.m.scale.setScalar(clamp(s.life / s.max, 0, 1) * 1.3);
      });
    }

    function resize() {
      var w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h; camera.updateProjectionMatrix();
    }
    var ro = new ResizeObserver(resize); ro.observe(canvas); resize();

    var last = performance.now();
    function frame(now) {
      if (!running) return;
      var dt = Math.min(.05, (now - last) / 1000); last = now;
      update(dt); animate(dt);
      renderer.render(scene, camera);
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    api.destroy = function () { running = false; ro.disconnect(); renderer.dispose(); };
    return api;
  }

  // ---------------- búsqueda por texto: sin IA, todo en el navegador ----------------
  // El usuario escribe su duda y OTTO busca la pregunta frecuente o el paso del recorrido que mejor
  // coincide: sin acentos ni mayúsculas, con raíces de palabras (firmo = firmar = firmas), tolerancia a
  // errores de dedo (codgo → código) y sinónimos (nip = pin). Las respuestas son siempre el texto escrito.

  var TEXTOS = {
    es: {
      placeholder: 'Escribe tu duda…', send: 'Enviar pregunta',
      didYouMean: '¿Te refieres a alguna de estas?',
      noMatch: 'Todavía no tengo respuesta para eso.', noted: ' Ya lo anoté para que la agreguen.',
      tryList: 'Mientras, revisa si alguna de estas te sirve:',
      none: 'Ninguna de estas', wrong: 'Esa no era mi pregunta',
      thanks: 'Gracias, lo anoto para mejorar.', thanksNoLog: 'Entendido.',
      showMe: 'Muéstrame: ', showLead: 'Eso te lo puedo mostrar en pantalla:', about: 'Sobre: '
    },
    en: {
      placeholder: 'Type your question…', send: 'Send question',
      didYouMean: 'Did you mean one of these?',
      noMatch: "I don't have an answer for that yet.", noted: " I've noted it so it can be added.",
      tryList: 'Meanwhile, see if one of these helps:',
      none: 'None of these', wrong: 'That was not my question',
      thanks: "Thanks, I've noted it.", thanksNoLog: 'Got it.',
      showMe: 'Show me: ', showLead: 'I can show you that on screen:', about: 'About: '
    }
  };

  // Palabras que no ayudan a distinguir una pregunta de otra.
  var VACIAS = {};
  ('a al algo como con cual cuales cuando de del el ella ellos en es esa ese eso esta este esto estas estos fue ha hay la las le les lo los me mi mis muy ni nos o para pero por porque que puedo pueda puede puedes podria quiero quisiera necesito tengo debo deberia se si sin sobre su sus te ti tu tus un una uno unos unas usted y yo otro otros otra otras ' +
   'desde hasta algo nada alguien donde adonde veo ver estan queda encuentra hago hacer hace hacerle hacerlo pasos manera forma proceso modo hola favor gracias oye otto ayuda ayudame help dime explicame ' +
   'where see view find an and are can could do does did didn dont doesn for from get got have how i if in is it me my of on or please should the this that to what when which with would you your hi hello thanks not t s').split(' ').forEach(function (w) { VACIAS[w] = 1; });

  // Sinónimos de uso general (el primero de cada grupo es el que cuenta). Cada app agrega los suyos.
  // Incluye formas conjugadas que la raíz no une (pido / pedir) y el inglés más común.
  var SINONIMOS_BASE = [
    ['firma', 'firmar', 'sign', 'signature', 'signatures', 'signing', 'signed', 'rubrica', 'autografo'],
    ['documento', 'document', 'documents', 'archivo', 'file', 'files', 'doc', 'formato', 'formatos'],
    ['codigo', 'code', 'otp', 'token'],
    ['contrasena', 'password', 'pass'],
    ['subir', 'subo', 'sube', 'cargar', 'cargo', 'upload', 'adjuntar', 'attach'],
    ['buscar', 'busco', 'search', 'encontrar', 'encuentro', 'find', 'localizar'],
    ['eliminar', 'elimino', 'borrar', 'borro', 'delete', 'remove', 'quitar', 'quito'],
    ['cambiar', 'cambio', 'change', 'modificar', 'modifico', 'editar', 'edito', 'edit', 'actualizar', 'actualizo', 'update'],
    ['olvide', 'olvido', 'olvidaste', 'forgot', 'forget', 'perdi', 'lost', 'acuerdo', 'recuerdo', 'remember'],
    ['error', 'falla', 'fallo', 'problema', 'issue', 'problem', 'bug', 'equivoque', 'equivoco', 'equivocado', 'mal', 'wrong', 'incorrecto', 'incorrecta'],
    ['soporte', 'support'],
    ['no', 'nunca', 'never', 'tampoco'],
    ['reenviar', 'reenvio', 'reenvia', 'resend', 'volver a enviar', 'send again'],
    ['varios', 'varias', 'multiple', 'muchos', 'muchas', 'masiva', 'masivo', 'lote', 'bulk', 'juntos', 'juntas', 'several', 'many', 'batch'],
    ['guardar', 'guardo', 'save', 'store'],
    ['solicitar', 'solicito', 'pedir', 'pido', 'pida', 'piden', 'request', 'ask'],
    ['verificar', 'verifico', 'verify', 'validar', 'valido', 'validate', 'comprobar', 'compruebo', 'check', 'autentica', 'autentico', 'authentic', 'original', 'legitima', 'falsa', 'fake', 'real', 'genuine', 'valid', 'valida'],
    ['vencer', 'vence', 'vencio', 'vencida', 'vencido', 'vencimiento', 'caducar', 'caduca', 'caduco', 'caducada', 'expirar', 'expira', 'expiro', 'expirada', 'expire', 'expired', 'plazo'],
    ['quien', 'quienes', 'who'],
    ['llegar', 'llega', 'llego', 'recibo', 'recibir', 'recibi', 'receive', 'received', 'arrive', 'arrived'],
    ['salir', 'salgo', 'logout', 'cerrar sesion', 'cierro sesion', 'log out', 'sign out'],
    ['exportar', 'exporto', 'export', 'descargar', 'descargo', 'download', 'bajar'],
    ['usuario', 'usuarios', 'user', 'users', 'empleado', 'empleados'],
    ['dibujar', 'dibujo', 'draw', 'trazar'],
    ['foto', 'photo', 'imagen', 'image', 'picture'],
    ['etiqueta', 'etiquetas', 'tag', 'tags', 'marcador', 'placeholder'],
    ['lugar', 'posicion', 'ubicacion', 'place', 'placement', 'location', 'position'],
    ['colocar', 'coloco', 'poner', 'pongo', 'pone', 'put'],
    ['enviar', 'envio', 'envie', 'mandar', 'mando', 'send', 'sent'],
    ['celular', 'movil', 'telefono', 'phone', 'mobile', 'cel'],
    ['bloqueado', 'bloqueada', 'bloqueo', 'bloquearon', 'locked', 'blocked']
  ];

  // Terminaciones comunes en español e inglés, de la más larga a la más corta.
  var SUFIJOS = ['amientos', 'imientos', 'amiento', 'imiento', 'aciones', 'iciones', 'uciones', 'adoras', 'adores', 'aremos', 'iremos',
    'acion', 'icion', 'ucion', 'mente', 'iendo', 'ieron', 'adora', 'ador', 'ando', 'aste', 'iste', 'aron', 'aban', 'ados', 'adas',
    'idos', 'idas', 'ing', 'ado', 'ada', 'ido', 'ida', 'aba', 'ar', 'er', 'ir', 'as', 'es', 'os', 'an', 'en', 'ed', 'ly', 'o', 'a', 'e', 's'];

  function normalizar(s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function raiz(w) {
    if (w.length < 4 || /^\d+$/.test(w)) return w;
    for (var i = 0; i < SUFIJOS.length; i++) {
      var s = SUFIJOS[i];
      if (w.length - s.length >= 3 && w.slice(-s.length) === s) return w.slice(0, -s.length);
    }
    return w;
  }
  // Distancia de edición (con transposición), cortando en cuanto supera el máximo.
  function distancia(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var prev2 = null, prev = [], cur, i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i]; var minFila = i;
      for (j = 1; j <= b.length; j++) {
        var c = a[i - 1] === b[j - 1] ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + c);
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
        if (cur[j] < minFila) minFila = cur[j];
      }
      if (minFila > max) return max + 1;
      prev2 = prev; prev = cur;
    }
    return prev[b.length];
  }
  // Datos personales que no deben guardarse en el registro de preguntas (por si alguien escribe su PIN).
  function enmascarar(t) {
    return String(t).replace(/[^\s@]+@[^\s@]+/g, '[correo]').replace(/\d[\d\s.-]{2,}\d/g, function (m) {
      return m.replace(/\D/g, '').length >= 4 ? '[número]' : m;
    });
  }

  /**
   * faqs: [{ q, a, keywords? }]. pasos: [{ title, text }]. sinonimos: [['pin', 'nip', ...], ...].
   * buscar(texto) → { faqs: [{ i, score, cob }], pasos: [...], intencionMostrar }, de mayor a menor.
   * cob (cobertura) = qué parte de lo escrito encontró en esa entrada (0 a 1).
   */
  function crearBuscador(faqs, pasos, sinonimos) {
    var mapa = {}, frases = [], conocidas = {};
    (sinonimos || []).concat(SINONIMOS_BASE).forEach(function (g) {
      if (!g || !g.length) return;
      var canon = normalizar(g[0]);
      g.forEach(function (w) {
        var n = normalizar(w);
        if (!n) return;
        if (n.indexOf(' ') >= 0) frases.push([n, canon]);
        else if (!mapa[n]) mapa[n] = canon;
        n.split(' ').forEach(function (p) { conocidas[p] = 1; });
      });
    });
    frases.sort(function (a, b) { return b[0].length - a[0].length; });
    var listaConocidas = [];

    function palabras(texto) {
      var t = ' ' + normalizar(texto) + ' ';
      frases.forEach(function (f) { t = t.split(' ' + f[0] + ' ').join(' ' + f[1] + ' '); });
      return t.trim().split(/\s+/).filter(Boolean);
    }
    function corregir(w) {
      if (conocidas[w] || w.length < 5 || /\d/.test(w)) return null;
      var max = w.length <= 5 ? 1 : 2, mejor = null, dMejor = max + 1;
      for (var i = 0; i < listaConocidas.length; i++) {
        var k = listaConocidas[i];
        if (k.length < 4) continue;
        var d = distancia(w, k, max);
        if (d < dMejor) { dMejor = d; mejor = k; if (d === 1) break; }
      }
      return mejor;
    }
    // Lista de { r: raíz, p: peso } sin palabras vacías. Con `fuzzy`, corrige palabras desconocidas.
    function terminos(texto, fuzzy) {
      var out = {};
      palabras(texto).forEach(function (w) {
        if (VACIAS[w]) return;
        var p = 1;
        if (fuzzy && !conocidas[w] && !mapa[w] && !df[raiz(w)]) { var c = corregir(w); if (c) { w = c; p = .8; } }
        w = mapa[w] || w;
        if (VACIAS[w]) return;
        var r = raiz(w);
        // Raíz desconocida: se acepta una conocida que comparta el inicio (envio → envi de enviar).
        if (fuzzy && !df[r] && r.length >= 4) {
          var pref = Object.keys(df).filter(function (k) {
            return Math.abs(k.length - r.length) <= 2 && Math.min(k.length, r.length) >= 4 && (k.indexOf(r) === 0 || r.indexOf(k) === 0);
          })[0];
          if (pref) { r = pref; p = Math.min(p, .9); }
        }
        if (!out[r] || out[r] < p) out[r] = p;
      });
      return out;
    }

    // Índice: cada entrada guarda el peso más alto con que aparece cada raíz (pregunta y claves pesan más).
    var docs = [];
    function indexar(tipo, i, campos) {
      var d = { tipo: tipo, i: i, t: {}, q: terminos(campos[0][0], false) }; // q: términos de la pregunta o título
      campos.forEach(function (c) {
        palabras(c[0]).forEach(function (w) { conocidas[w] = 1; });
        var ts = terminos(c[0], false);
        Object.keys(ts).forEach(function (r) { if (!d.t[r] || d.t[r] < c[1]) d.t[r] = c[1]; });
      });
      docs.push(d);
    }
    (faqs || []).forEach(function (f, i) {
      var kw = Array.isArray(f.keywords) ? f.keywords.join(' ') : (f.keywords || '');
      indexar('faq', i, [[f.q, 3], [kw, 3], [f.a, 1]]);
    });
    (pasos || []).forEach(function (s, i) { indexar('paso', i, [[s.title, 3], [s.keywords || '', 3], [s.text, 1]]); });
    listaConocidas = Object.keys(conocidas);

    var df = {}, N = docs.length || 1;
    docs.forEach(function (d) { Object.keys(d.t).forEach(function (r) { df[r] = (df[r] || 0) + 1; }); });
    // Palabras que no aparecen en ninguna entrada pesan menos: bajan la confianza sin borrar lo que sí coincide.
    function idf(r) { var n = df[r] || 0; return Math.log(1 + (N - n + .5) / (n + .5)) * (n ? 1 : .45); }

    var MOSTRAR = /\b(donde|where|muestrame|muestra|ensename|ensenar|show|ubico|ubicar|encuentro|veo|see)\b/;

    function buscar(texto) {
      var q = terminos(texto, true), total = 0;
      Object.keys(q).forEach(function (r) { total += idf(r) * q[r]; });
      var res = { faqs: [], pasos: [], intencionMostrar: MOSTRAR.test(normalizar(texto)) };
      if (!total) return res;
      docs.forEach(function (d) {
        var score = 0, cob = 0;
        Object.keys(q).forEach(function (r) {
          if (!d.t[r]) return;
          var v = idf(r) * q[r];
          score += v * d.t[r] / 3; cob += v;
        });
        // rel: qué tanto de lo escrito aparece en la pregunta o sus claves (no solo en el texto de la respuesta).
        // jac: parecido entre lo escrito y la pregunta misma (1 = escribió esa pregunta con otras palabras).
        var qk = Object.keys(d.q), comunes = qk.filter(function (r) { return q[r]; }).length;
        var jac = comunes / (qk.length + Object.keys(q).length - comunes || 1);
        if (score > 0) (d.tipo === 'faq' ? res.faqs : res.pasos).push({ i: d.i, score: score, cob: cob / total, rel: score / total, jac: jac });
      });
      var orden = function (a, b) { return b.score - a.score || b.jac - a.jac || b.cob - a.cob; };
      res.faqs.sort(orden); res.pasos.sort(orden);
      return res;
    }

    /**
     * Decide qué hacer con lo escrito:
     *   { tipo: 'respuesta', faq }           — una pregunta clara
     *   { tipo: 'sugerencias', faqs: [..] }  — varias posibles
     *   { tipo: 'nada' }
     * y aparte `paso`: el paso del recorrido que se puede mostrar en pantalla, si hay uno bueno.
     */
    function decidir(texto) {
      var r = buscar(texto), f1 = r.faqs[0], f2 = r.faqs[1], p1 = r.pasos[0];
      var out = { tipo: 'nada', faqs: [], paso: null };
      // Si lo escrito es justo una de las preguntas (mismas palabras clave), se responde aunque otras se parezcan.
      var exacta = r.faqs.filter(function (f) { return f.jac >= .99 && f.cob >= .99; });
      if (exacta.length === 1) { out.tipo = 'respuesta'; out.faq = exacta[0].i; }
      else if (f1 && f1.cob >= .6 && f1.rel >= .5 && (!f2 || f2.score <= f1.score * .72)) { out.tipo = 'respuesta'; out.faq = f1.i; }
      else if (f1 && f1.cob >= .34 && f1.rel >= .4) {
        out.tipo = 'sugerencias';
        out.faqs = r.faqs.filter(function (f) { return f.score >= f1.score * .5 && f.cob >= .25; }).slice(0, 3).map(function (f) { return f.i; });
      }
      var minPaso = r.intencionMostrar ? .45 : .7;
      if (p1 && p1.cob >= minPaso && p1.rel >= .4 && (!f1 || r.intencionMostrar || p1.score >= f1.score * .9)) out.paso = p1.i;
      return out;
    }

    return { buscar: buscar, decidir: decidir, terminos: terminos };
  }

  // ---------------- widget ----------------
  var instance = null;

  function init(options) {
    if (instance) instance.destroy();
    var cfg = Object.assign({}, DEFAULTS, options || {});
    cfg.tourLabels = Object.assign({}, DEFAULTS.tourLabels, options && options.tourLabels);
    if (cfg.lang !== 'en' && cfg.lang !== 'es') cfg.lang = idiomaPagina();
    if (!cfg.subtitle) cfg.subtitle = OTTO[cfg.lang];
    var faqs = (cfg.faqs || []).filter(function (f) { return f && f.q && f.a; });

    var host = document.createElement('div');
    host.setAttribute('data-faqbot', '');
    document.body.appendChild(host);
    var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
    var style = el('style'); style.textContent = CSS; root.appendChild(style);

    var wrap = el('div', 'wrap' + (cfg.position === 'left' ? ' left' : ''));
    wrap.style.setProperty('--navy', cfg.accent);
    wrap.style.setProperty('--ui', cfg.ui);
    var bubble = el('section', 'bubble');
    bubble.hidden = true;
    bubble.setAttribute('role', 'dialog');
    bubble.setAttribute('aria-label', cfg.name + ': preguntas frecuentes');
    var header = el('header'); header.appendChild(el('i'));
    var tit = el('span', 'tit');
    var titNombre = el('span', null, cfg.name), titSub = el('small', null, cfg.subtitle || '');
    tit.appendChild(titNombre);
    if (cfg.subtitle) tit.appendChild(titSub);
    header.appendChild(tit);
    var x = el('button', 'x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Cerrar');
    header.appendChild(x);
    var log = el('div', 'log'); log.setAttribute('aria-live', 'polite');
    var opts = el('div', 'opts');
    var cuerpo = el('div', 'cuerpo'); cuerpo.appendChild(log); cuerpo.appendChild(opts);
    bubble.appendChild(header); bubble.appendChild(cuerpo);

    // Caja para escribir la duda (búsqueda en las preguntas frecuentes y el recorrido; sin IA).
    var T = Object.assign({}, TEXTOS[cfg.lang], cfg.searchTexts || {});
    var forma = el('form', 'pregunta'); forma.hidden = !(cfg.search && faqs.length);
    var entrada = el('input'); entrada.type = 'text'; entrada.maxLength = 200; entrada.placeholder = T.placeholder;
    entrada.setAttribute('aria-label', T.placeholder); entrada.autocomplete = 'off'; entrada.setAttribute('enterkeyhint', 'send');
    var enviar = el('button', 'enviar'); enviar.type = 'submit'; enviar.setAttribute('aria-label', T.send); enviar.title = T.send;
    enviar.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
    forma.appendChild(entrada); forma.appendChild(enviar);
    bubble.appendChild(forma);

    // Tarjeta del paso del recorrido (ocupa el lugar del chat mientras dura).
    var paso = el('div', 'paso'); paso.hidden = true;
    var pTit = el('p', 'ptit');
    var pTxt = el('div', 'msg bot'); pTxt.setAttribute('aria-live', 'polite');
    var pDots = el('div', 'dots'); pDots.setAttribute('aria-hidden', 'true');
    var pBar = el('div', 'pbar');
    var bSalir = el('button', 'pbtn ghost', 'Salir'); bSalir.type = 'button';
    var bAnt = el('button', 'pbtn', 'Anterior'); bAnt.type = 'button';
    var bSig = el('button', 'pbtn main', 'Siguiente'); bSig.type = 'button';
    pBar.appendChild(bSalir); pBar.appendChild(el('span')); pBar.appendChild(bAnt); pBar.appendChild(bSig);
    paso.appendChild(pTit); paso.appendChild(pTxt); paso.appendChild(pDots); paso.appendChild(pBar);
    bubble.appendChild(paso);

    // Velo de vidrio polarizado con un hueco sobre la parte que se explica, y el anillo que la marca.
    var veil = el('div', 'veil' + (CLIP_PATH ? ' glass' : '')); veil.hidden = true;
    var ring = el('div', 'ring' + (CLIP_PATH ? '' : ' solo')); ring.hidden = true;
    ring.setAttribute('aria-hidden', 'true');
    veil.style.setProperty('--ui', cfg.ui); ring.style.setProperty('--ui', cfg.ui);
    root.appendChild(veil); root.appendChild(ring);

    var botBtn = el('button', 'robot'); botBtn.type = 'button';
    botBtn.setAttribute('aria-label', 'Abrir ' + cfg.name + ' (preguntas frecuentes)');
    botBtn.setAttribute('aria-expanded', 'false');
    var canvas = el('canvas'); botBtn.appendChild(canvas);
    botBtn.appendChild(el('span', 'fb', '?'));
    wrap.appendChild(bubble); wrap.appendChild(botBtn);
    root.appendChild(wrap);

    var robot = null, busy = false, timers = [], started = false;
    var later = function (fn, ms) { timers.push(setTimeout(fn, ms)); };
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var R = function (name, arg) { if (robot) robot[name](arg); };

    function scroll() { cuerpo.scrollTop = cuerpo.scrollHeight; }
    function say(text, who, link) {
      var m = el('div', 'msg ' + who, text);
      if (link && link.url) {
        m.appendChild(document.createElement('br'));
        var a = el('a', null, link.text || link.url); a.href = link.url; a.target = '_blank'; a.rel = 'noopener';
        m.appendChild(a);
      }
      log.appendChild(m); scroll(); return m;
    }
    var ultimas = null;
    function tourChip(mode, text) {
      var b = el('button', 'chip tour'); b.type = 'button';
      b.innerHTML = ICONO_TOUR; b.appendChild(el('span', null, text));
      b.addEventListener('click', function () { startTour(mode); });
      opts.appendChild(b);
    }
    function extraChip(x) {
      var b = el('button', 'chip' + (x.cls ? ' ' + x.cls : '')); b.type = 'button';
      if (x.icono) b.innerHTML = x.icono;
      b.appendChild(el('span', null, x.text));
      b.addEventListener('click', x.fn);
      opts.appendChild(b);
    }
    // extras: { antes: [{ text, fn, cls?, icono? }], despues: [...] } — botones de la respuesta escrita.
    function showOptions(label, skip, todas, extras) {
      ultimas = [label, skip, todas, extras];
      opts.innerHTML = '';
      opts.appendChild(el('p', 'lbl', label));
      ((extras && extras.antes) || []).forEach(extraChip);
      // El recorrido va primero: "esta pantalla" solo si la página actual tiene pasos.
      if (stepsFor('page').length) tourChip('page', cfg.tourLabels.page);
      if (stepsFor('full').length > stepsFor('page').length) tourChip('full', cfg.tourLabels.full);
      // Tras una respuesta se sugieren solo las `suggest` preguntas siguientes.
      var lista = faqs.map(function (f, i) { return i; }).filter(function (i) { return i !== skip; });
      var limitar = skip != null && !todas && lista.length > cfg.suggest;
      if (limitar) {
        lista = lista.filter(function (i) { return i > skip; }).concat(lista.filter(function (i) { return i < skip; })).slice(0, cfg.suggest);
      }
      lista.forEach(function (i) {
        var b = el('button', 'chip', faqs[i].q); b.type = 'button';
        b.addEventListener('click', function () { ask(i); });
        opts.appendChild(b);
      });
      if (limitar) {
        var v = el('button', 'chip alt', 'Ver todas las preguntas'); v.type = 'button';
        v.addEventListener('click', function () { showOptions(cfg.intro, skip, true); scroll(); });
        opts.appendChild(v);
      }
      ((extras && extras.despues) || []).forEach(extraChip);
      if (cfg.contact && cfg.contact.url) {
        var c = el('a', 'chip alt', cfg.contact.text || 'Hablar con una persona');
        c.href = cfg.contact.url; c.target = '_blank'; c.rel = 'noopener';
        opts.appendChild(c);
      }
    }
    // Puntos de "escribiendo" mientras el robot piensa; luego corre fn.
    function escribiendo(wait, fn) {
      var typing = el('div', 'msg bot typing'); typing.setAttribute('aria-label', 'Escribiendo');
      typing.appendChild(el('span')); typing.appendChild(el('span')); typing.appendChild(el('span'));
      log.appendChild(typing); scroll();
      R('think', wait / 1000 + .2);
      later(function () { typing.remove(); fn(); busy = false; }, wait);
    }
    // escrito: lo que tecleó el usuario, si la pregunta vino de la caja de texto.
    function ask(i, escrito, extras) {
      if (busy) return;
      busy = true;
      var f = faqs[i];
      if (escrito == null) say(f.q, 'user');
      opts.innerHTML = '';
      escribiendo(reduce ? 400 : 900 + Math.min(900, f.a.length * 6), function () {
        var m = say(f.a, 'bot', f.link);
        if (escrito != null) m.insertBefore(el('span', 'fuente', T.about + f.q), m.firstChild);
        R('idle'); R('happy', 1.4); R('jump');
        showOptions(cfg.more, i, false, extras);
        // Se ve el inicio de la respuesta, no el final de la lista de botones.
        cuerpo.scrollTop = Math.max(0, m.offsetTop - 44);
      });
    }

    // ---------------- pregunta escrita ----------------
    var buscador = null;
    function pasosMostrables() {
      var aqui = rutaActual();
      return tourSteps.filter(function (s) { return s.route == null || cfg.navigate || norm(s.route) === aqui; });
    }
    function registrar(texto, resultado, sugeridas) {
      if (typeof cfg.onUnanswered !== 'function') return;
      try {
        cfg.onUnanswered({
          text: enmascarar(texto).slice(0, 200), result: resultado, route: rutaActual(), lang: cfg.lang,
          suggestions: (sugeridas || []).map(function (i) { return faqs[i] && faqs[i].q; }).filter(Boolean)
        });
      } catch (e) { /* el registro nunca debe romper el chat */ }
    }
    // Tras "Ninguna de estas" o "Esa no era mi pregunta": anota y muestra todas las preguntas.
    function noEra(texto, resultado, sugeridas, boton) {
      if (busy) return;
      say(boton, 'user');
      registrar(texto, resultado, sugeridas);
      say(typeof cfg.onUnanswered === 'function' ? T.thanks : T.thanksNoLog, 'bot');
      showOptions(cfg.intro, null, true);
      scroll();
    }
    function preguntar(texto) {
      texto = String(texto || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!texto || busy || tourSt) return;
      if (!buscador) buscador = crearBuscador(faqs, pasosMostrables(), cfg.synonyms);
      var pasos = pasosMostrables();
      var d = buscador.decidir(texto);
      var paso = d.paso != null ? pasos[d.paso] : null;
      var mostrar = paso ? [{
        text: T.showMe + (paso.title || ''), cls: 'tour', icono: ICONO_TOUR,
        fn: function () { startTour('one', [paso]); }
      }] : [];
      say(texto, 'user');
      entrada.value = '';
      if (d.tipo === 'respuesta') {
        ask(d.faq, texto, { antes: mostrar, despues: [{ text: T.wrong, cls: 'alt', fn: function () { noEra(texto, 'wrong_answer', [d.faq], T.wrong); } }] });
        return;
      }
      busy = true;
      opts.innerHTML = '';
      escribiendo(reduce ? 300 : 700, function () {
        if (d.tipo === 'sugerencias') {
          say(T.didYouMean, 'bot');
          opts.innerHTML = '';
          opts.appendChild(el('p', 'lbl', T.didYouMean));
          mostrar.forEach(extraChip);
          d.faqs.forEach(function (i) {
            var b = el('button', 'chip', faqs[i].q); b.type = 'button';
            b.addEventListener('click', function () { ask(i); });
            opts.appendChild(b);
          });
          extraChip({ text: T.none, cls: 'alt', fn: function () { noEra(texto, 'none_of_suggestions', d.faqs, T.none); } });
          ultimas = null;
          R('idle');
        } else if (paso) {
          say(T.showLead, 'bot');
          showOptions(cfg.more, null, false, { antes: mostrar });
          R('idle');
        } else {
          registrar(texto, 'no_match', []);
          say(T.noMatch + (typeof cfg.onUnanswered === 'function' ? T.noted : '') + ' ' + T.tryList, 'bot');
          showOptions(cfg.intro, null, true);
          R('idle');
        }
        scroll();
      });
    }
    forma.addEventListener('submit', function (e) { e.preventDefault(); preguntar(entrada.value); });
    function open() {
      if (!bubble.hidden) return;
      bubble.hidden = false;
      botBtn.setAttribute('aria-expanded', 'true');
      R('setQuiet', true);
      if (!started) {
        started = true;
        say(cfg.greeting, 'bot');
        showOptions(cfg.intro);
        R('wave');
      } else if (ultimas && !busy && !tourSt) {
        // La página pudo cambiar con el globo cerrado: el chip "esta pantalla" depende de ella.
        showOptions(ultimas[0], ultimas[1], ultimas[2]);
      }
      var first = opts.querySelector('button');
      if (first && document.activeElement === host) first.focus({ preventScroll: true });
    }
    function close() {
      bubble.hidden = true;
      botBtn.setAttribute('aria-expanded', 'false');
      R('setQuiet', false);
    }

    // ---------------- recorrido guiado ----------------
    var tourSteps = (cfg.tour || []).filter(function (s) { return s && (s.title || s.text); });
    var tourSt = null;
    var ladoBase = cfg.position === 'left';
    var PAD = 8, MARGEN = 4;

    function norm(r) { r = String(r == null ? '/' : r).split(/[?#]/)[0] || '/'; return r.length > 1 ? r.replace(/\/+$/, '') : r; }
    function rutaActual() {
      try { return norm(cfg.getRoute ? cfg.getRoute() : location.pathname); } catch (e) { return norm(location.pathname); }
    }
    // 'page': pasos de la página actual. 'full': partes comunes (sin route) y luego todas las páginas.
    function stepsFor(mode) {
      var aqui = rutaActual();
      if (mode === 'page') return tourSteps.filter(function (s) { return s.route != null && norm(s.route) === aqui; });
      var comunes = tourSteps.filter(function (s) { return s.route == null; });
      // Sin navigate no se puede cambiar de página: solo entran los pasos de la actual.
      var conRuta = tourSteps.filter(function (s) { return s.route != null && (cfg.navigate || norm(s.route) === aqui); });
      return comunes.concat(conRuta);
    }

    // Espera al elemento (tras navegar, la página nueva tarda en pintarse).
    function buscar(s, ms) {
      return new Promise(function (res) {
        if (!s.target) return res(null);
        var fin = performance.now() + ms;
        (function intento() {
          if (!tourSt) return res(null);
          var e = null;
          try { e = typeof s.target === 'function' ? s.target() : document.querySelector(s.target); } catch (err) { e = null; }
          if (e && e.getClientRects().length) return res(e);
          if (performance.now() > fin) return res(null);
          requestAnimationFrame(intento);
        })();
      });
    }

    // Rectángulo del hueco: el objetivo más un margen, recortado a la ventana.
    function meta() {
      var e = tourSt.el;
      if (!e || !e.isConnected) return null;
      var r = e.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight, p = tourSt.pad;
      var g = { x: Math.max(MARGEN, r.left - p), y: Math.max(MARGEN, r.top - p), r: Math.min(W - MARGEN, r.right + p), b: Math.min(H - MARGEN, r.bottom + p) };
      return (g.r - g.x < 8 || g.b - g.y < 8) ? null : g;
    }
    function rr(x, y, w, h, k) {
      var a = 'A' + k + ' ' + k + ' 0 0 1 ';
      return 'M' + (x + k) + ' ' + y + 'H' + (x + w - k) + a + (x + w) + ' ' + (y + k) + 'V' + (y + h - k) + a + (x + w - k) + ' ' + (y + h) +
        'H' + (x + k) + a + x + ' ' + (y + h - k) + 'V' + (y + k) + a + (x + k) + ' ' + y + 'Z';
    }
    function pintar(c) {
      if (!c) {
        veil.style.clipPath = ''; veil.style.background = ''; ring.hidden = true;
        return;
      }
      var n = function (v) { return Math.round(v * 10) / 10; };
      var x0 = n(c.x), y0 = n(c.y), w = n(c.r - c.x), h = n(c.b - c.y), k = n(Math.min(16, w / 2, h / 2));
      if (CLIP_PATH) {
        veil.style.clipPath = 'path(evenodd, "M0 0H' + window.innerWidth + 'V' + window.innerHeight + 'H0Z' + rr(x0, y0, w, h, k) + '")';
      } else {
        veil.style.background = 'transparent'; // sin clip-path el tinte lo pone la sombra del anillo
      }
      ring.hidden = false;
      ring.style.transform = 'translate(' + x0 + 'px,' + y0 + 'px)';
      ring.style.width = w + 'px'; ring.style.height = h + 'px'; ring.style.borderRadius = k + 'px';
      if (robot) {
        var br = botBtn.getBoundingClientRect();
        robot.lookAt(((c.x + c.r) / 2 - (br.left + br.width / 2)) / (window.innerWidth * .5),
          ((c.y + c.b) / 2 - (br.top + br.height * .3)) / (window.innerHeight * .5));
      }
    }
    // Un cuadro de animación: el hueco se desliza hacia el objetivo (y lo sigue si hay scroll).
    function cuadro() {
      var st = tourSt;
      if (!st) return;
      st.raf = 0;
      var g = meta(), c = st.cur, quieto = true;
      if (!g) { st.cur = null; pintar(null); return; }
      if (!c || reduce) {
        var d0 = reduce ? 0 : 28; // entra un poco más grande y se cierra sobre la parte
        c = st.cur = { x: g.x - d0, y: g.y - d0, r: g.r + d0, b: g.b + d0 };
      }
      ['x', 'y', 'r', 'b'].forEach(function (p) {
        var d = g[p] - c[p];
        if (Math.abs(d) > .4) { c[p] += d * .2; quieto = false; } else c[p] = g[p];
      });
      pintar(c);
      if (!quieto) st.raf = requestAnimationFrame(cuadro);
      else lado(g);
    }
    function pedir() { if (tourSt && !tourSt.raf) tourSt.raf = requestAnimationFrame(cuadro); }

    // Si la parte explicada queda bajo el robot o el globo, el widget pasa a la otra esquina.
    function lado(g) {
      if (tourSt.lado) return;
      tourSt.lado = true;
      var wr = wrap.getBoundingClientRect(), W = window.innerWidth;
      function choque(l, r) {
        var ix = Math.min(r, g.r) - Math.max(l, g.x), iy = Math.min(wr.bottom, g.b) - Math.max(wr.top, g.y);
        return ix > 0 && iy > 0 ? ix * iy : 0;
      }
      if (choque(W - wr.right, W - wr.left) < choque(wr.left, wr.right)) wrap.classList.toggle('left');
    }

    function irA(i) {
      var st = tourSt;
      if (!st || i < 0) return;
      if (i >= st.steps.length) { endTour(true); return; }
      st.i = i; st.lado = false;
      var s = st.steps[i], tok = ++st.tok;
      titSub.textContent = st.steps.length > 1 ? 'Paso ' + (i + 1) + ' de ' + st.steps.length : (cfg.subtitle || '');
      pTit.textContent = s.title || ''; pTit.hidden = !s.title;
      pTxt.textContent = s.text || ''; pTxt.hidden = !s.text;
      pDots.innerHTML = '';
      st.steps.forEach(function (_, j) { pDots.appendChild(el('i', j === i ? 'on' : j < i ? 'ya' : null)); });
      bAnt.disabled = i === 0;
      bSig.textContent = i === st.steps.length - 1 ? 'Terminar' : 'Siguiente';
      paso.scrollTop = 0;
      R('think', .7);
      var navegar = s.route != null && cfg.navigate && norm(s.route) !== rutaActual();
      if (navegar) { try { cfg.navigate(s.route); } catch (e) { /* la app decide */ } }
      var reintentos = 0;
      buscar(s, navegar ? 4000 : 800).then(function hallado(e) {
        if (!tourSt || tok !== tourSt.tok) return;
        // Si la parte aún no existe (datos cargando), se sigue buscando sin bloquear el paso.
        var primero = reintentos === 0;
        if (!e && s.target && reintentos++ < 25) {
          later(function () { buscar(s, 0).then(hallado); }, 600);
          if (!primero) return;
        }
        if (st.ro) { st.ro.disconnect(); st.ro = null; }
        st.el = e; st.pad = s.pad != null ? s.pad : PAD;
        if (e) {
          var alto = e.getBoundingClientRect().height;
          e.scrollIntoView({ block: alto > window.innerHeight * .75 ? 'start' : 'center', inline: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
          if (window.ResizeObserver) { st.ro = new ResizeObserver(pedir); st.ro.observe(e); }
        }
        pedir();
        if (primero) later(function () { if (tourSt && tok === tourSt.tok) { R('idle'); R('happy', 1.2); pedir(); } }, reduce ? 0 : 500);
      });
      if (document.activeElement === host) bSig.focus({ preventScroll: true });
    }

    function teclas(e) {
      if (!tourSt) return;
      var t = e.composedPath ? e.composedPath()[0] : e.target;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endTour(false); botBtn.focus(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); irA(tourSt.i + 1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); irA(tourSt.i - 1); }
    }
    function soltar(st) {
      if (st.raf) cancelAnimationFrame(st.raf);
      if (st.ro) st.ro.disconnect();
      window.removeEventListener('scroll', pedir, true);
      window.removeEventListener('resize', pedir);
      document.removeEventListener('keydown', teclas, true);
    }

    // mode 'one' + lista: muestra solo esos pasos (la respuesta «Muéstrame» de una pregunta escrita).
    function startTour(mode, lista) {
      if (busy) return;
      mode = mode === 'full' || mode === 'one' ? mode : 'page';
      var steps = mode === 'one' ? (lista || []) : stepsFor(mode);
      if (!steps.length) {
        open();
        say('Esta pantalla todavía no tiene recorrido.' + (stepsFor('full').length ? ' Prueba con «' + cfg.tourLabels.full + '».' : ''), 'bot');
        return;
      }
      if (tourSt) { soltar(tourSt); tourSt = null; }
      tourSt = { mode: mode, steps: steps, i: -1, tok: 0, el: null, cur: null, raf: 0, ro: null, pad: PAD, lado: false };
      bubble.hidden = false;
      botBtn.setAttribute('aria-expanded', 'true');
      cuerpo.hidden = true; forma.hidden = true; paso.hidden = false;
      titNombre.textContent = mode === 'full' ? 'Recorrido por la app' : mode === 'one' ? cfg.name : 'Recorrido de esta pantalla';
      if (!titSub.isConnected) tit.appendChild(titSub);
      veil.hidden = false; void veil.offsetWidth; veil.classList.add('on');
      R('setQuiet', true); R('wave');
      window.addEventListener('scroll', pedir, true);
      window.addEventListener('resize', pedir);
      document.addEventListener('keydown', teclas, true);
      bSig.focus({ preventScroll: true });
      irA(0);
    }
    function endTour(done) {
      var st = tourSt;
      if (!st) return;
      soltar(st);
      tourSt = null;
      veil.classList.remove('on'); ring.hidden = true;
      later(function () { if (!tourSt) { veil.hidden = true; veil.style.clipPath = ''; veil.style.background = ''; } }, reduce ? 0 : 320);
      wrap.classList.toggle('left', ladoBase);
      paso.hidden = true; cuerpo.hidden = false; forma.hidden = !(cfg.search && faqs.length);
      titNombre.textContent = cfg.name;
      titSub.textContent = cfg.subtitle || '';
      if (!cfg.subtitle) titSub.remove();
      if (!started) { started = true; say(cfg.greeting, 'bot'); }
      if (done && st.mode !== 'one') { R('celebrate'); say(cfg.tourDone, 'bot'); } else R(done ? 'happy' : 'idle', 1.2);
      showOptions(done ? cfg.more : cfg.intro);
      scroll();
    }

    bSig.addEventListener('click', function () { if (tourSt) irA(tourSt.i + 1); });
    bAnt.addEventListener('click', function () { if (tourSt) irA(tourSt.i - 1); });
    bSalir.addEventListener('click', function () { endTour(false); botBtn.focus(); });

    botBtn.addEventListener('click', function () {
      R('celebrate');
      if (tourSt) return; // durante el recorrido el globo es la tarjeta del paso
      if (bubble.hidden) open(); else close();
    });
    x.addEventListener('click', function () { if (tourSt) endTour(false); else close(); botBtn.focus(); });
    root.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !bubble.hidden && !tourSt) { close(); botBtn.focus(); } });

    function onMove(e) {
      if (!robot || tourSt) return; // en el recorrido mira a la parte que explica
      var r = botBtn.getBoundingClientRect();
      var cx = r.left + r.width / 2, cy = r.top + r.height * .3;
      robot.lookAt((e.clientX - cx) / (window.innerWidth * .5), (e.clientY - cy) / (window.innerHeight * .5));
    }
    window.addEventListener('pointermove', onMove, { passive: true });

    loadThree().then(function (THREE) {
      try { robot = createRobot(canvas, THREE, cfg); robot.jump(); later(function () { R('wave'); }, 500); }
      catch (err) { botBtn.classList.add('nogl'); }
    }, function () { botBtn.classList.add('nogl'); });

    if (cfg.openOnLoad && (faqs.length || tourSteps.length)) later(open, cfg.openDelay);

    instance = {
      open: open, close: close,
      ask: function (i) { if (tourSt) endTour(false); open(); ask(i); },
      tour: function (mode) { startTour(mode); },
      endTour: function () { endTour(false); },
      destroy: function () {
        if (tourSt) { soltar(tourSt); tourSt = null; }
        timers.forEach(clearTimeout);
        window.removeEventListener('pointermove', onMove);
        if (robot) robot.destroy();
        host.remove(); instance = null;
      }
    };
    return instance;
  }

  window.FaqBot = { init: init, OTTO: OTTO, crearBuscador: crearBuscador, enmascarar: enmascarar };
  if (window.FAQBOT_CONFIG) {
    if (document.body) init(window.FAQBOT_CONFIG);
    else document.addEventListener('DOMContentLoaded', function () { init(window.FAQBOT_CONFIG); });
  }
})();
