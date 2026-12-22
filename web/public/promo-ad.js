(function () {
  var stage = document.getElementById('stage');
  var scenes = Array.prototype.slice.call(stage.querySelectorAll('.scene'));
  var balanceEl = document.getElementById('balance');
  var scoreAEl = document.getElementById('scoreA');
  var scoreBEl = document.getElementById('scoreB');
  var hint = document.getElementById('soundHint');
  var COIN_SVG = '<svg viewBox="0 0 100 100"><use href="#ic-coin"/></svg>';
  var HEART_SVG = '<svg viewBox="0 0 24 24"><use href="#ic-heart"/></svg>';
  var DURATION = 27600;
  var MARKS = [0, 2800, 5800, 10000, 13400, 16600, 20000, 23000, 25200];
  var S = MARKS.map(function (m) { return m / 1000; });

  function fit() {
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var cover = (vw / vh) < (1080 / 1920);
    var s = cover ? Math.max(vw / 1080, vh / 1920) : Math.min(vw / 1080, vh / 1920);
    stage.style.transform = 'translate(-50%, -50%) scale(' + s + ')';
  }
  window.addEventListener('resize', fit);
  fit();

  // rain drops for sad scene
  var rainDrops = document.getElementById('rainDrops');
  if (rainDrops) {
    for (var rd = 0; rd < 14; rd++) {
      var sp = document.createElement('i');
      sp.style.left = Math.round(4 + Math.random() * 92) + '%';
      sp.style.animationDelay = (Math.random() * 1).toFixed(2) + 's';
      sp.style.animationDuration = (0.8 + Math.random() * 0.45).toFixed(2) + 's';
      rainDrops.appendChild(sp);
    }
  }

  // flying coins for wallet scene
  var coinLayer = document.getElementById('coinLayer');
  var flyCount = 12;
  for (var i = 0; i < flyCount; i++) {
    var el = document.createElement('span');
    el.className = 'fly-coin';
    var spread = (i - (flyCount - 1) / 2);
    var dx = Math.round(spread * 34 + (Math.random() * 50 - 25));
    var dy = Math.round(790 + Math.random() * 90);
    var rot = Math.round((Math.random() > 0.5 ? 1 : -1) * (220 + Math.random() * 260));
    var delay = (0.45 + i * 0.17 + Math.random() * 0.08).toFixed(2);
    var dur = (0.95 + Math.random() * 0.3).toFixed(2);
    el.style.setProperty('--dx', dx + 'px');
    el.style.setProperty('--dy', dy + 'px');
    el.style.setProperty('--rot', rot + 'deg');
    el.style.setProperty('--delay', delay + 's');
    el.style.setProperty('--dur', dur + 's');
    el.style.width = el.style.height = (88 + (i % 3) * 14) + 'px';
    el.innerHTML = COIN_SVG;
    coinLayer.appendChild(el);
  }

  // burst coins + hearts from gift box
  var giftBurst = document.getElementById('giftBurst');
  for (var b = 0; b < 18; b++) {
    var bc = document.createElement('span');
    bc.className = 'burst-coin';
    var ang = (-168 + b * 17) * Math.PI / 180;
    var dist = 320 + Math.random() * 250;
    var bx = Math.round(Math.cos(ang) * dist * 1.05 + (Math.random() * 60 - 30));
    var by = Math.round(Math.sin(ang) * dist - 60 - Math.random() * 130);
    bc.style.setProperty('--bx', bx + 'px');
    bc.style.setProperty('--by', by + 'px');
    bc.style.setProperty('--brot', Math.round((Math.random() > 0.5 ? 1 : -1) * (200 + Math.random() * 320)) + 'deg');
    bc.style.setProperty('--delay', (0.92 + b * 0.03).toFixed(3) + 's');
    bc.style.setProperty('--dur', (1.25 + Math.random() * 0.45).toFixed(2) + 's');
    bc.style.width = bc.style.height = (76 + (b % 4) * 16) + 'px';
    bc.innerHTML = b % 5 === 0 ? HEART_SVG : COIN_SVG;
    if (b % 5 === 0) bc.style.color = '#e5484d';
    giftBurst.appendChild(bc);
  }

  // rain coins + confetti for paid scene
  var rainLayer = document.getElementById('rainLayer');
  var colors = ['#b4552f', '#f0b93b', '#22c55e', '#ffd978', '#d97742', '#2f5d62'];
  for (var c = 0; c < 22; c++) {
    var p = document.createElement('span');
    p.className = 'confetti';
    p.style.left = Math.round(Math.random() * 1040) + 'px';
    p.style.background = colors[c % colors.length];
    p.style.setProperty('--delay', (Math.random() * 0.8).toFixed(2) + 's');
    p.style.setProperty('--dur', (1.5 + Math.random() * 0.7).toFixed(2) + 's');
    p.style.setProperty('--rot', Math.round(300 + Math.random() * 500) + 'deg');
    rainLayer.appendChild(p);
  }
  for (var r = 0; r < 12; r++) {
    var rc = document.createElement('span');
    rc.className = 'rain-coin';
    rc.style.left = Math.round(30 + Math.random() * 950) + 'px';
    rc.style.width = rc.style.height = (60 + (r % 4) * 14) + 'px';
    rc.style.setProperty('--delay', (Math.random() * 0.9).toFixed(2) + 's');
    rc.style.setProperty('--dur', (1.4 + Math.random() * 0.7).toFixed(2) + 's');
    rc.style.setProperty('--rot', Math.round((Math.random() > 0.5 ? 1 : -1) * (160 + Math.random() * 220)) + 'deg');
    rc.innerHTML = COIN_SVG;
    rainLayer.appendChild(rc);
  }

  // ---------- sound: upbeat little song + SFX (Web Audio, no files) ----------
  var TEMPO = 116;
  var STEP = 60 / TEMPO / 2;
  var MELODY = [
    76, 79, 84, 79, 76, 79, 81, 79,
    74, 79, 83, 79, 74, 79, 81, 79,
    72, 76, 81, 76, 72, 76, 79, 76,
    69, 72, 77, 72, 69, 72, 76, 74,
    76, 79, 84, 79, 76, 79, 81, 84,
    74, 79, 83, 86, 83, 79, 74, 79,
    69, 72, 77, 81, 84, 81, 77, 72,
    67, 71, 74, 79, 83, 86, 83, 79
  ];
  var CHORDS = [[60, 64, 67], [55, 59, 62], [57, 60, 64], [53, 57, 60], [60, 64, 67], [55, 59, 62], [53, 57, 60], [55, 59, 62]];
  var ROOTS = [36, 43, 45, 41, 36, 43, 41, 43];
  var audio = { ctx: null, master: null, delay: null, noiseBuf: null, nextNote: 0, step: 0, musicTimer: null, sfxTimers: [], cycleTimer: null };

  function midi(n) { return 440 * Math.pow(2, (n - 69) / 12); }

  function tone(freq, t, dur, vol, type, send) {
    var ctx = audio.ctx;
    var o = ctx.createOscillator();
    var g = ctx.createGain();
    o.type = type || 'triangle';
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(audio.master);
    if (send) {
      var sg = ctx.createGain();
      sg.gain.value = send;
      g.connect(sg); sg.connect(audio.delay);
    }
    o.start(t); o.stop(t + dur + 0.05);
  }

  function noiseBurst(t, dur, vol, freq, q, type) {
    var ctx = audio.ctx;
    var src = ctx.createBufferSource();
    src.buffer = audio.noiseBuf;
    var f = ctx.createBiquadFilter();
    f.type = type || 'bandpass';
    f.frequency.setValueAtTime(freq, t);
    f.Q.value = q || 1;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(audio.master);
    src.start(t); src.stop(t + dur + 0.05);
  }

  function kick(t, vol) {
    var ctx = audio.ctx;
    var o = ctx.createOscillator();
    var g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.12);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.25, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.connect(g); g.connect(audio.master);
    o.start(t); o.stop(t + 0.26);
  }

  function snare(t) {
    noiseBurst(t, 0.12, 0.055, 1900, 0.9, 'bandpass');
    tone(190, t, 0.08, 0.03, 'triangle');
  }

  function hat(t, vol) {
    noiseBurst(t, 0.035, vol || 0.02, 9000, 0.8, 'highpass');
  }

  function pad(freqs, t, dur) {
    var ctx = audio.ctx;
    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(700, t);
    lp.frequency.linearRampToValueAtTime(1400, t + dur * 0.5);
    lp.frequency.linearRampToValueAtTime(700, t + dur);
    lp.Q.value = 0.6;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.22);
    g.gain.setValueAtTime(0.05, t + Math.max(0.25, dur - 0.35));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    lp.connect(g); g.connect(audio.master);
    for (var i = 0; i < freqs.length; i++) {
      var f = midi(freqs[i]);
      var o1 = ctx.createOscillator(); o1.type = 'triangle'; o1.frequency.value = f;
      var o2 = ctx.createOscillator(); o2.type = 'sawtooth'; o2.frequency.value = f * 1.004;
      var g2 = ctx.createGain(); g2.gain.value = 0.3;
      o1.connect(lp); o2.connect(g2); g2.connect(lp);
      o1.start(t); o1.stop(t + dur + 0.05);
      o2.start(t); o2.stop(t + dur + 0.05);
    }
  }

  function scheduleMusic() {
    if (!audio.ctx) return;
    var ctx = audio.ctx;
    while (audio.nextNote < ctx.currentTime + 0.3) {
      var i = audio.step % 64;
      var bar = Math.floor(i / 8);
      var sb = i % 8;
      var t = audio.nextNote;
      var m = MELODY[i];
      if (m) {
        tone(midi(m), t, 0.26, 0.085, 'triangle', 0.35);
        tone(midi(m + 12), t, 0.14, 0.02, 'sine', 0.15);
      }
      if (sb === 0) {
        pad(CHORDS[bar], t, STEP * 8 * 1.04);
        tone(midi(ROOTS[bar]), t, 0.44, 0.15, 'sine');
        kick(t, 0.25);
      }
      if (sb === 3) tone(midi(ROOTS[bar]), t, 0.2, 0.09, 'sine');
      if (sb === 4) {
        tone(midi(ROOTS[bar] + 12), t, 0.3, 0.11, 'sine');
        kick(t, 0.22);
      }
      if (sb === 6) tone(midi(ROOTS[bar] + 7), t, 0.18, 0.08, 'sine');
      if (sb === 2 || sb === 6) snare(t);
      hat(t, sb % 2 === 1 ? 0.022 : 0.012);
      audio.step++;
      audio.nextNote += STEP;
    }
  }

  function coinDing(t, pitch) {
    var p = pitch || 88;
    tone(midi(p), t, 0.22, 0.16, 'sine', 0.25);
    tone(midi(p + 7), t + 0.055, 0.26, 0.11, 'triangle', 0.2);
    noiseBurst(t, 0.05, 0.035, 5200, 1.4, 'bandpass');
  }
  function pop(t, freq) {
    var ctx = audio.ctx;
    var f = freq || 600;
    var o = ctx.createOscillator();
    var g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 1.9, t + 0.07);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.14, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g); g.connect(audio.master);
    o.start(t); o.stop(t + 0.2);
  }
  function whoosh(t) {
    var ctx = audio.ctx;
    var src = ctx.createBufferSource();
    src.buffer = audio.noiseBuf;
    var f = ctx.createBiquadFilter();
    f.type = 'bandpass'; f.Q.value = 1.6;
    f.frequency.setValueAtTime(420, t);
    f.frequency.exponentialRampToValueAtTime(2400, t + 0.28);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.09);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
    src.connect(f); f.connect(g); g.connect(audio.master);
    src.start(t); src.stop(t + 0.4);
  }
  function chime(t, big) {
    var notes = big ? [72, 76, 79, 84, 88] : [76, 79, 84, 88];
    var gap = big ? 0.11 : 0.085;
    for (var i = 0; i < notes.length; i++) {
      tone(midi(notes[i]), t + i * gap, 0.42, 0.15, 'triangle', 0.3);
      tone(midi(notes[i]), t + i * gap, 0.3, 0.05, 'sine', 0.2);
    }
    noiseBurst(t, 0.35, 0.035, 7200, 0.8, 'highpass');
  }

  function clearSfx() {
    for (var i = 0; i < audio.sfxTimers.length; i++) clearTimeout(audio.sfxTimers[i]);
    audio.sfxTimers = [];
    if (audio.cycleTimer) { clearTimeout(audio.cycleTimer); audio.cycleTimer = null; }
  }

  function pushCoinEvents(list, baseAt, count, step, basePitch) {
    for (var i = 0; i < count; i++) {
      (function (p) {
        list.push({ at: baseAt + i * step, fn: function (t) { coinDing(t, p); } });
      })(basePitch + (i % 4) * 2);
    }
  }

  function scheduleCycle() {
    clearSfx();
    if (!audio.ctx) return;
    var ev = [];
    var k;
    for (k = 1; k < S.length; k++) ev.push({ at: S[k], fn: function (t) { whoosh(t); } });
    // scroll scene hearts
    ev.push({ at: S[1] + 1.0, fn: function (t) { pop(t, 620); } });
    ev.push({ at: S[1] + 1.9, fn: function (t) { pop(t, 760); } });
    // live meetup
    ev.push({ at: S[2] + 0.35, fn: function (t) { pop(t, 560); } });
    ev.push({ at: S[2] + 1.05, fn: function (t) { pop(t, 760); } });
    ev.push({ at: S[2] + 1.5, fn: function (t) { coinDing(t, 82); } });
    ev.push({ at: S[2] + 2.0, fn: function (t) { coinDing(t, 86); } });
    ev.push({ at: S[2] + 2.5, fn: function (t) { coinDing(t, 84); } });
    // challenge
    ev.push({ at: S[3] + 0.2, fn: function (t) { pop(t, 620); } });
    ev.push({ at: S[3] + 0.6, fn: function (t) { pop(t, 500); } });
    ev.push({ at: S[3] + 0.95, fn: function (t) { coinDing(t, 86); } });
    ev.push({ at: S[3] + 2.05, fn: function (t) { chime(t, false); } });
    // gifts
    ev.push({ at: S[4] + 0.25, fn: function (t) { pop(t, 480); } });
    ev.push({ at: S[4] + 0.96, fn: function (t) { pop(t, 520); pop(t, 700); } });
    pushCoinEvents(ev, S[4] + 1.05, 8, 0.05, 84);
    pushCoinEvents(ev, S[4] + 2.15, 4, 0.09, 86);
    // wallet
    pushCoinEvents(ev, S[5] + 0.5, 10, 0.26, 86);
    // steps
    ev.push({ at: S[6] + 0.5, fn: function (t) { pop(t, 640); } });
    ev.push({ at: S[6] + 1.15, fn: function (t) { pop(t, 720); } });
    ev.push({ at: S[6] + 1.8, fn: function (t) { pop(t, 800); } });
    ev.push({ at: S[6] + 2.05, fn: function (t) { coinDing(t, 88); } });
    // paid celebration
    ev.push({ at: S[7] + 0.12, fn: function (t) { chime(t, false); } });
    ev.push({ at: S[7] + 0.6, fn: function (t) { coinDing(t, 91); } });
    ev.push({ at: S[7] + 0.95, fn: function (t) { coinDing(t, 93); } });
    // brand
    ev.push({ at: S[8] + 0.4, fn: function (t) { chime(t, true); } });

    ev.forEach(function (e) {
      var ms = (e.at - 0.05) * 1000;
      if (ms < 0) ms = 0;
      audio.sfxTimers.push(setTimeout(function () {
        if (audio.ctx) e.fn(audio.ctx.currentTime + 0.01);
      }, ms));
    });
    audio.cycleTimer = setTimeout(function () { if (audio.ctx) scheduleCycle(); }, DURATION + 60);
  }

  function enableAudio() {
    if (audio.ctx) return;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      audio.ctx = new AC();
    } catch (e) { audio.ctx = null; return; }
    var ctx = audio.ctx;
    audio.master = ctx.createGain();
    audio.master.gain.value = 0.72;
    var comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 22; comp.ratio.value = 5;
    comp.attack.value = 0.004; comp.release.value = 0.22;
    audio.master.connect(comp);
    comp.connect(ctx.destination);
    // tempo-synced echo for lead + chimes
    audio.delay = ctx.createDelay(1.0);
    audio.delay.delayTime.value = STEP * 1.5;
    var fb = ctx.createGain(); fb.gain.value = 0.28;
    audio.delay.connect(fb); fb.connect(audio.delay);
    var wet = ctx.createGain(); wet.gain.value = 0.32;
    audio.delay.connect(wet); wet.connect(audio.master);
    var len = Math.floor(ctx.sampleRate * 0.6);
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    audio.noiseBuf = buf;
    audio.nextNote = ctx.currentTime + 0.08;
    audio.step = 0;
    audio.musicTimer = setInterval(scheduleMusic, 60);
  }

  // ---------- timeline ----------
  var start = performance.now();
  var current = -1;

  function frame(now) {
    var t = (now - start) % DURATION;
    var idx = 0;
    for (var m = 0; m < MARKS.length; m++) if (t >= MARKS[m]) idx = m;
    if (idx !== current) {
      current = idx;
      for (var s = 0; s < scenes.length; s++) scenes[s].classList.remove('on');
      void scenes[idx].offsetWidth;
      scenes[idx].classList.add('on');
    }
    if (idx === 5) {
      var e = t - MARKS[5];
      var k = Math.min(1, Math.max(0, (e - 700) / 2100));
      var eased = 1 - Math.pow(1 - k, 3);
      balanceEl.textContent = String(Math.round(500 * eased));
    } else {
      balanceEl.textContent = idx >= 6 ? '500' : '0';
    }
    if (idx === 3) {
      var e2 = t - MARKS[3];
      var ka = Math.min(1, Math.max(0, (e2 - 600) / 1600));
      var kb = Math.min(1, Math.max(0, (e2 - 800) / 1600));
      scoreAEl.textContent = String(Math.round(7 * (1 - Math.pow(1 - ka, 2))));
      scoreBEl.textContent = String(Math.round(5 * (1 - Math.pow(1 - kb, 2))));
    } else {
      scoreAEl.textContent = idx > 3 ? '7' : '0';
      scoreBEl.textContent = idx > 3 ? '5' : '0';
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  function onGesture() {
    if (!audio.ctx) {
      enableAudio();
      if (hint) hint.classList.add('hidden');
    }
    if (audio.ctx && audio.ctx.state === 'suspended') {
      try { audio.ctx.resume(); } catch (e) {}
    }
    start = performance.now();
    current = -1;
    if (audio.ctx) {
      if (audio.cycleTimer) { clearTimeout(audio.cycleTimer); audio.cycleTimer = null; }
      scheduleCycle();
    }
  }
  window.addEventListener('pointerdown', onGesture);
  window.addEventListener('keydown', onGesture);
})();
