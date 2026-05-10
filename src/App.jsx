import React, { useState, useEffect, useRef } from 'react';
import * as Tone from 'tone';
import {
  Volume2, Music, RotateCcw, Trophy, Flame, Sparkles, Play,
  ChevronUp, ArrowRight, Layers, Guitar, Globe, Search,
  Mic, MicOff, X, AlertCircle, Headphones
} from 'lucide-react';

// ═══════════════ DATOS ═══════════════

const CHROMATIC = [
  { es:'Do',   en:'C',  freq:'C4',  acc:false, idx:0  },
  { es:'Do#',  esB:'Reb',  en:'C#', enB:'Db', freq:'C#4', acc:true,  idx:1  },
  { es:'Re',   en:'D',  freq:'D4',  acc:false, idx:2  },
  { es:'Re#',  esB:'Mib',  en:'D#', enB:'Eb', freq:'D#4', acc:true,  idx:3  },
  { es:'Mi',   en:'E',  freq:'E4',  acc:false, idx:4  },
  { es:'Fa',   en:'F',  freq:'F4',  acc:false, idx:5  },
  { es:'Fa#',  esB:'Solb', en:'F#', enB:'Gb', freq:'F#4', acc:true,  idx:6  },
  { es:'Sol',  en:'G',  freq:'G4',  acc:false, idx:7  },
  { es:'Sol#', esB:'Lab',  en:'G#', enB:'Ab', freq:'G#4', acc:true,  idx:8  },
  { es:'La',   en:'A',  freq:'A4',  acc:false, idx:9  },
  { es:'La#',  esB:'Sib',  en:'A#', enB:'Bb', freq:'A#4', acc:true,  idx:10 },
  { es:'Si',   en:'B',  freq:'B4',  acc:false, idx:11 },
];
const NATURALS = CHROMATIC.filter(n => !n.acc);
const ACCIDENTALS = CHROMATIC.filter(n => n.acc);
const BLACK_POS = { 'Do#':9.8, 'Re#':24.1, 'Fa#':52.6, 'Sol#':66.9, 'La#':81.2 };

const TUNING = [
  { num:1, openIdx:4,  midi:64 },
  { num:2, openIdx:11, midi:59 },
  { num:3, openIdx:7,  midi:55 },
  { num:4, openIdx:2,  midi:50 },
  { num:5, openIdx:9,  midi:45 },
  { num:6, openIdx:4,  midi:40 },
];
const NOTE_NAMES_EN = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const FRET_COUNT = 13;
const SINGLE_DOTS = [3,5,7,9];
const DOUBLE_DOT = 12;
const TOTAL = 10;
const CHAIN_LEN = 5;

// Detección de pitch
const MIC_TOLERANCE_CENTS = 35;
const STABILITY_FRAMES = 4; // ~200ms de nota sostenida
const MIN_VOLUME = 0.012;

const shuffle = (a) => [...a].sort(() => Math.random() - 0.5);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const wrap = (i) => ((i % 12) + 12) % 12;
const labelEs = (n,f) => (f && n.acc ? n.esB : n.es);
const labelEn = (n,f) => (f && n.acc ? n.enB : n.en);
const noteLabel = (n, not, f) => not === 'es' ? labelEs(n,f) : labelEn(n,f);
const noteAtPos = (s,f) => CHROMATIC[wrap(TUNING[s].openIdx + f)];
const freqAtPos = (s,f) => { const m = TUNING[s].midi + f; return `${NOTE_NAMES_EN[m % 12]}${Math.floor(m/12) - 1}`; };
const ord = (n) => `${n}ª`;

// MIDI a frecuencia (Hz)
const midiToHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

// Frecuencia → { midi, noteIdx, cents, octave }
function freqToNote(freq) {
  if (freq <= 0) return null;
  const midiFloat = 69 + 12 * Math.log2(freq / 440);
  const midi = Math.round(midiFloat);
  const cents = Math.round((midiFloat - midi) * 100);
  const noteIdx = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return { midi, noteIdx, cents, octave, freq };
}

// Autocorrelación (Chris Wilson, dominio público)
function autoCorrelate(buf, sampleRate) {
  let SIZE = buf.length;
  let rms = 0;
  for (let i = 0; i < SIZE; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / SIZE);
  if (rms < MIN_VOLUME) return -1;

  let r1 = 0, r2 = SIZE - 1, thres = 0.2;
  for (let i = 0; i < SIZE / 2; i++) if (Math.abs(buf[i]) < thres) { r1 = i; break; }
  for (let i = 1; i < SIZE / 2; i++) if (Math.abs(buf[SIZE - i]) < thres) { r2 = SIZE - i; break; }

  buf = buf.slice(r1, r2);
  SIZE = buf.length;

  const c = new Array(SIZE).fill(0);
  for (let i = 0; i < SIZE; i++)
    for (let j = 0; j < SIZE - i; j++)
      c[i] += buf[j] * buf[j + i];

  let d = 0;
  while (d < SIZE - 1 && c[d] > c[d + 1]) d++;
  let maxval = -1, maxpos = -1;
  for (let i = d; i < SIZE; i++) {
    if (c[i] > maxval) { maxval = c[i]; maxpos = i; }
  }
  let T0 = maxpos;
  if (T0 <= 0) return -1;

  const x1 = c[T0 - 1] || 0, x2 = c[T0], x3 = c[T0 + 1] || 0;
  const a = (x1 + x3 - 2 * x2) / 2;
  const b = (x3 - x1) / 2;
  if (a) T0 = T0 - b / (2 * a);

  return sampleRate / T0;
}

// ═══════════════ PRESETS DE SONIDO ═══════════════
// Cada preset construye un instrumento Tone.js y devuelve un objeto con la API:
//   { play, dispose, getStatus, addStatusListener }
//
// La estrategia híbrida:
//   1. Intentamos cargar samples reales (mp3) desde tonejs-instruments en GitHub
//   2. Mientras cargan, suena la síntesis local (fallback) para que el usuario
//      pueda usar la app inmediatamente
//   3. Si los samples cargan, el preset cambia silenciosamente a usarlos
//   4. Si la red falla o el iframe bloquea las descargas (CSP), nos quedamos
//      con la síntesis local — la app sigue siendo usable

const SAMPLE_BASE = 'https://nbrosowsky.github.io/tonejs-instruments/samples/';

// Notas que samplea cada instrumento. Tone.Sampler interpola entre ellas
// para tocar las notas intermedias por pitch shifting.
const SAMPLE_NOTES = {
  piano: { 'A2':'A2.mp3', 'C3':'C3.mp3', 'A3':'A3.mp3', 'C4':'C4.mp3', 'A4':'A4.mp3', 'C5':'C5.mp3', 'A5':'A5.mp3' },
  'guitar-acoustic': { 'E2':'E2.mp3', 'A2':'A2.mp3', 'E3':'E3.mp3', 'A3':'A3.mp3', 'E4':'E4.mp3' },
  'guitar-electric': { 'E2':'E2.mp3', 'A2':'A2.mp3', 'E3':'E3.mp3', 'A3':'A3.mp3', 'E4':'E4.mp3' },
  'guitar-nylon':    { 'E2':'E2.mp3', 'A2':'A2.mp3', 'E3':'E3.mp3', 'A3':'A3.mp3', 'E4':'E4.mp3' },
  'bass-electric':   { 'E1':'E1.mp3', 'A1':'A1.mp3', 'E2':'E2.mp3', 'A2':'A2.mp3' },
  organ:             { 'C3':'C3.mp3', 'A3':'A3.mp3', 'C4':'C4.mp3', 'C5':'C5.mp3' },
};

// ─── Síntesis fallback (sonará mientras los samples cargan, o si fallan) ───

const buildPianoFallback = () => {
  const synth = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: 'triangle' },
    envelope: { attack: 0.04, decay: 0.25, sustain: 0.4, release: 1.2 }
  }).toDestination();
  synth.volume.value = -8;
  return { play: (f) => synth.triggerAttackRelease(f, 0.7), dispose: () => { try { synth.dispose(); } catch {} } };
};

const buildRhodesFallback = () => {
  // El Rhodes no tiene samples en tonejs-instruments, así que la síntesis FM
  // ES el sonido oficial — no es un fallback. Por eso lo afinamos bien.
  const synth = new Tone.PolySynth(Tone.FMSynth, {
    harmonicity: 3.5, modulationIndex: 12,
    oscillator: { type: 'sine' },
    envelope: { attack: 0.001, decay: 1.6, sustain: 0, release: 1.5 },
    modulation: { type: 'sine' },
    modulationEnvelope: { attack: 0.002, decay: 0.5, sustain: 0, release: 0.5 }
  }).toDestination();
  synth.volume.value = -10;
  return { play: (f) => synth.triggerAttackRelease(f, 0.8), dispose: () => { try { synth.dispose(); } catch {} } };
};

const buildOrganFallback = () => {
  const synth = new Tone.PolySynth(Tone.AMSynth, {
    harmonicity: 2,
    oscillator: { type: 'sine' },
    envelope: { attack: 0.05, decay: 0, sustain: 1, release: 0.4 },
    modulation: { type: 'square' },
    modulationEnvelope: { attack: 0.01, decay: 0, sustain: 1, release: 0.5 }
  }).toDestination();
  synth.volume.value = -14;
  return { play: (f) => synth.triggerAttackRelease(f, 0.9), dispose: () => { try { synth.dispose(); } catch {} } };
};

const buildSquareSynth = () => {
  // Sintetizador puro: este preset ES síntesis intencional, no fallback.
  const synth = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: 'square' },
    envelope: { attack: 0.01, decay: 0.3, sustain: 0.3, release: 0.8 }
  }).toDestination();
  synth.volume.value = -14;
  return { play: (f) => synth.triggerAttackRelease(f, 0.6), dispose: () => { try { synth.dispose(); } catch {} } };
};

const buildAcousticGtrFallback = () => {
  const synth = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: 'sawtooth' },
    envelope: { attack: 0.005, decay: 0.45, sustain: 0.15, release: 1.4 }
  }).toDestination();
  synth.volume.value = -10;
  return { play: (f) => synth.triggerAttackRelease(f, '4n'), dispose: () => { try { synth.dispose(); } catch {} } };
};

const buildClassicalGtrFallback = () => {
  const synth = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: 'triangle' },
    envelope: { attack: 0.012, decay: 0.6, sustain: 0.1, release: 1.8 }
  }).toDestination();
  synth.volume.value = -6;
  return { play: (f) => synth.triggerAttackRelease(f, '4n'), dispose: () => { try { synth.dispose(); } catch {} } };
};

const buildElectricGtrFallback = () => {
  const synth = new Tone.PolySynth(Tone.MonoSynth, {
    oscillator: { type: 'sawtooth' },
    envelope: { attack: 0.002, decay: 0.3, sustain: 0.4, release: 1.2 },
    filterEnvelope: { attack: 0.005, decay: 0.2, sustain: 0.5, release: 1, baseFrequency: 300, octaves: 3.5 }
  }).toDestination();
  synth.volume.value = -12;
  return { play: (f) => synth.triggerAttackRelease(f, '4n'), dispose: () => { try { synth.dispose(); } catch {} } };
};

const buildBassFallback = () => {
  const synth = new Tone.PolySynth(Tone.MonoSynth, {
    oscillator: { type: 'triangle' },
    envelope: { attack: 0.005, decay: 0.5, sustain: 0.3, release: 1.5 },
    filterEnvelope: { attack: 0.005, decay: 0.4, sustain: 0.2, release: 1, baseFrequency: 150, octaves: 2.5 }
  }).toDestination();
  synth.volume.value = -8;
  return { play: (f) => synth.triggerAttackRelease(f, '4n'), dispose: () => { try { synth.dispose(); } catch {} } };
};

// ─── Builder híbrido (intenta samples, cae a fallback) ───

const buildHybridSampler = ({ instrument, fallbackBuild, withDistortion = false, instName = '' }) => {
  const fallback = fallbackBuild();
  let sampler = null;
  let dist = null;
  let usingSamples = false;
  let status = 'loading';
  let timeoutId = null;
  const listeners = new Set();

  const setStatus = (s) => {
    if (s === status) return;
    status = s;
    listeners.forEach(cb => { try { cb(s); } catch {} });
  };
  const cleanupTimeout = () => { if (timeoutId) { clearTimeout(timeoutId); timeoutId = null; } };

  try {
    const urls = SAMPLE_NOTES[instrument];
    if (!urls) throw new Error('No URLs for ' + instrument);
    sampler = new Tone.Sampler({
      urls,
      baseUrl: SAMPLE_BASE + instrument + '/',
      release: 1.2,
      onload: () => {
        cleanupTimeout();
        usingSamples = true;
        setStatus('loaded');
      },
      onerror: (err) => {
        // Errores parciales: algunos samples no cargan pero otros sí.
        // No detenemos la carga — Tone.Sampler usa lo que tenga.
        console.warn('Sample partial error [' + instName + ']:', err);
      }
    });
    if (withDistortion) {
      dist = new Tone.Distortion(0.45);
      sampler.chain(dist, Tone.Destination);
      sampler.volume.value = -8;
    } else {
      sampler.toDestination();
    }
    // Timeout: si en 8 s no ha cargado, asumimos bloqueo (CSP del iframe, red,
    // etc.) y nos quedamos con la síntesis fallback.
    timeoutId = setTimeout(() => {
      if (status === 'loading') {
        console.warn('Sampler [' + instName + '] timeout — usando síntesis');
        setStatus('failed');
        try { sampler?.dispose(); } catch {}
        try { dist?.dispose(); } catch {}
        sampler = null; dist = null;
      }
    }, 8000);
  } catch (e) {
    console.warn('Sampler [' + instName + '] init error:', e);
    setStatus('failed');
  }

  return {
    play: (freq) => {
      if (usingSamples && sampler && sampler.loaded) {
        try { sampler.triggerAttackRelease(freq, '2n'); return; } catch {}
      }
      try { fallback.play(freq); } catch {}
    },
    dispose: () => {
      cleanupTimeout();
      try { sampler?.dispose(); } catch {}
      try { dist?.dispose(); } catch {}
      try { fallback.dispose(); } catch {}
      listeners.clear();
    },
    getStatus: () => status,
    addStatusListener: (cb) => {
      listeners.add(cb);
      cb(status);
      return () => listeners.delete(cb);
    },
  };
};

// Wrapper para presets que no usan samples (Rhodes, Synth) — devuelve la
// misma API pero con status fijo a 'synth' (no es un error, es a propósito).
const wrapSynthOnly = (synthInst) => ({
  ...synthInst,
  getStatus: () => 'synth',
  addStatusListener: (cb) => { cb('synth'); return () => {}; }
});

// ─── Presets disponibles ───

const PIANO_PRESETS = {
  classic: {
    name: 'Acústico',
    desc: 'Piano de cola (samples reales)',
    build: () => buildHybridSampler({
      instrument: 'piano', instName: 'piano',
      fallbackBuild: buildPianoFallback,
    })
  },
  rhodes: {
    name: 'Rhodes',
    desc: 'Piano eléctrico FM',
    build: () => wrapSynthOnly(buildRhodesFallback())
  },
  organ: {
    name: 'Órgano',
    desc: 'Hammond (samples reales)',
    build: () => buildHybridSampler({
      instrument: 'organ', instName: 'organ',
      fallbackBuild: buildOrganFallback,
    })
  },
  synth: {
    name: 'Synth',
    desc: 'Sintetizador puro',
    build: () => wrapSynthOnly(buildSquareSynth())
  }
};

const GUITAR_PRESETS = {
  acoustic: {
    name: 'Acústica',
    desc: 'Cuerdas de metal (samples reales)',
    build: () => buildHybridSampler({
      instrument: 'guitar-acoustic', instName: 'gtr-acoustic',
      fallbackBuild: buildAcousticGtrFallback,
    })
  },
  classical: {
    name: 'Clásica',
    desc: 'Cuerdas de nailon (samples reales)',
    build: () => buildHybridSampler({
      instrument: 'guitar-nylon', instName: 'gtr-nylon',
      fallbackBuild: buildClassicalGtrFallback,
    })
  },
  electric: {
    name: 'Eléctrica',
    desc: 'Limpia (samples reales)',
    build: () => buildHybridSampler({
      instrument: 'guitar-electric', instName: 'gtr-electric',
      fallbackBuild: buildElectricGtrFallback,
    })
  },
  rock: {
    name: 'Rock',
    desc: 'Eléctrica con distorsión',
    build: () => buildHybridSampler({
      instrument: 'guitar-electric', instName: 'gtr-rock',
      fallbackBuild: buildElectricGtrFallback,
      withDistortion: true,
    })
  },
  bass: {
    name: 'Bajo',
    desc: 'Bajo eléctrico (samples reales)',
    build: () => buildHybridSampler({
      instrument: 'bass-electric', instName: 'bass',
      fallbackBuild: buildBassFallback,
    })
  }
};

// ═══════════════ ESTILOS ═══════════════

const STYLES = `
@import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@400;500;600;700&family=Cormorant+Unicase:wght@500;700&display=swap');
.mn-root,.mn-root *{box-sizing:border-box}
.mn-root{font-family:'Cormorant Garamond',Georgia,serif;color:#f4ead5;min-height:100vh;width:100%;
  background:radial-gradient(ellipse at 20% 10%,rgba(201,169,97,0.12) 0%,transparent 45%),
    radial-gradient(ellipse at 80% 90%,rgba(140,30,40,0.18) 0%,transparent 50%),
    linear-gradient(160deg,#0a0e1f 0%,#14102a 60%,#1a0e1c 100%);
  position:relative;overflow-x:hidden;padding:24px 16px 60px}
.mn-staff{position:absolute;inset:0;pointer-events:none;opacity:0.06;
  background-image:linear-gradient(transparent 0,transparent 119px,#f4ead5 119px,#f4ead5 120px),
    linear-gradient(transparent 0,transparent 159px,#f4ead5 159px,#f4ead5 160px),
    linear-gradient(transparent 0,transparent 199px,#f4ead5 199px,#f4ead5 200px),
    linear-gradient(transparent 0,transparent 239px,#f4ead5 239px,#f4ead5 240px),
    linear-gradient(transparent 0,transparent 279px,#f4ead5 279px,#f4ead5 280px);
  background-size:100% 400px;background-position:0 80px}
.mn-grain{position:absolute;inset:0;pointer-events:none;opacity:0.32;mix-blend-mode:overlay;
  background-image:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='200' height='200'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/></filter><rect width='100%' height='100%' filter='url(%23n)' opacity='0.4'/></svg>")}
.mn-clef{position:absolute;top:40px;right:-40px;font-size:280px;line-height:1;color:#c9a961;opacity:0.06;pointer-events:none;font-family:serif;z-index:1;transform:rotate(8deg)}
.mn-container{max-width:720px;margin:0 auto;position:relative;z-index:2}
.mn-title{font-family:'Cormorant Unicase',serif;font-weight:700;text-align:center;letter-spacing:0.04em;line-height:1.05;margin:12px 0 4px;font-size:clamp(34px,8vw,52px);color:#f4ead5}
.mn-title .gold{background:linear-gradient(180deg,#f3d99a 0%,#c9a961 50%,#8b6f3a 100%);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;font-style:italic}
.mn-subtitle{text-align:center;font-style:italic;font-size:14px;letter-spacing:0.18em;text-transform:uppercase;color:#c9a961;margin:0 0 20px;opacity:0.85}

.mn-not-toggle{display:flex;justify-content:center;align-items:center;gap:10px;margin:0 0 20px;flex-wrap:wrap}
.mn-not-toggle-label{font-size:11px;letter-spacing:0.25em;text-transform:uppercase;color:rgba(201,169,97,0.7);display:flex;align-items:center;gap:6px}
.mn-not-pill{display:flex;background:rgba(10,14,31,0.6);border:1px solid rgba(201,169,97,0.35);border-radius:50px;padding:3px}
.mn-not-pill button{background:transparent;border:none;color:rgba(244,234,213,0.55);padding:7px 18px;border-radius:50px;font-family:inherit;font-size:13px;letter-spacing:0.1em;cursor:pointer;transition:all 0.25s}
.mn-not-pill button.active{background:linear-gradient(180deg,#c9a961,#8b6f3a);color:#0a0e1f;font-weight:600;box-shadow:0 2px 8px -2px rgba(201,169,97,0.5)}

.mn-card{background:linear-gradient(180deg,rgba(244,234,213,0.05) 0%,rgba(244,234,213,0.02) 100%);border:1px solid rgba(201,169,97,0.35);border-radius:6px;padding:18px 16px;backdrop-filter:blur(8px);box-shadow:0 20px 40px -20px rgba(0,0,0,0.6),inset 0 1px 0 rgba(244,234,213,0.05);margin-bottom:16px}
.mn-tabs{display:flex;gap:4px;margin:0 0 14px;border-bottom:1px solid rgba(201,169,97,0.25)}
.mn-tab{flex:1;background:transparent;border:none;color:rgba(244,234,213,0.5);padding:9px 8px;font-family:inherit;font-size:11px;font-weight:500;letter-spacing:0.25em;text-transform:uppercase;cursor:pointer;border-bottom:2px solid transparent;transition:all 0.2s;display:flex;align-items:center;justify-content:center;gap:6px}
.mn-tab.active{color:#c9a961;border-bottom-color:#c9a961}

.mn-section{text-align:center;font-size:11px;letter-spacing:0.4em;text-transform:uppercase;color:#c9a961;margin:24px 0 10px;display:flex;align-items:center;justify-content:center;gap:10px}
.mn-section::before,.mn-section::after{content:'';flex:1;max-width:70px;height:1px;background:linear-gradient(90deg,transparent,rgba(201,169,97,0.4),transparent)}

.mn-acc-toggle{display:flex;gap:6px;justify-content:center;margin-bottom:12px}
.mn-acc-toggle button{background:transparent;border:1px solid rgba(201,169,97,0.4);color:#c9a961;padding:5px 16px;border-radius:50px;font-family:inherit;font-size:13px;cursor:pointer;transition:all 0.2s}
.mn-acc-toggle button.active{background:linear-gradient(180deg,#c9a961,#8b6f3a);color:#0a0e1f;border-color:#c9a961;font-weight:600}

/* Sound preset selector */
.mn-sound-selector{margin:0 0 14px}
.mn-sound-label{font-size:10px;letter-spacing:0.28em;text-transform:uppercase;color:rgba(201,169,97,0.7);text-align:center;margin-bottom:8px;display:flex;align-items:center;justify-content:center;gap:8px}
.mn-sound-label::before,.mn-sound-label::after{content:'';flex:0 1 32px;height:1px;background:linear-gradient(90deg,transparent,rgba(201,169,97,0.3),transparent)}
.mn-sound-pills{display:flex;flex-wrap:wrap;gap:6px;justify-content:center}
.mn-sound-pills button{background:rgba(10,14,31,0.5);border:1px solid rgba(201,169,97,0.3);color:rgba(244,234,213,0.65);padding:6px 14px;border-radius:50px;font-family:inherit;font-size:12px;cursor:pointer;transition:all 0.2s;letter-spacing:0.04em}
.mn-sound-pills button.active{background:linear-gradient(180deg,#c9a961,#8b6f3a);color:#0a0e1f;border-color:#c9a961;font-weight:600;box-shadow:0 2px 6px -2px rgba(201,169,97,0.5)}
.mn-sound-pills button:hover:not(.active){color:#f4ead5;border-color:rgba(201,169,97,0.55);background:rgba(201,169,97,0.08)}
.mn-sound-desc{text-align:center;font-size:11px;font-style:italic;color:rgba(244,234,213,0.45);margin:8px 0 0;letter-spacing:0.04em}
.mn-sound-status{text-align:center;font-size:11px;margin-top:6px;letter-spacing:0.05em;font-style:italic;padding:4px 10px;border-radius:50px;display:inline-block;width:auto;margin-left:auto;margin-right:auto;display:block}
.mn-sound-status.loading{color:rgba(201,169,97,0.85);animation:mn-status-pulse 1.5s ease-in-out infinite}
.mn-sound-status.loaded{color:#a8e0b3}
.mn-sound-status.failed{color:rgba(244,234,213,0.6);font-size:10.5px}
@keyframes mn-status-pulse{0%,100%{opacity:0.65}50%{opacity:1}}

.mn-piano{position:relative;height:120px;display:flex;user-select:none;border-radius:4px;overflow:hidden;box-shadow:0 6px 12px rgba(0,0,0,0.4)}
.mn-key-white{flex:1;background:linear-gradient(180deg,#f4ead5 0%,#ddc89a 100%);border:1px solid #5a4720;border-right:none;cursor:pointer;position:relative;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;padding:0 0 8px;color:#2a2030;font-family:inherit;transition:background 0.15s}
.mn-key-white:last-child{border-right:1px solid #5a4720}
.mn-key-white:hover,.mn-key-white:active{background:linear-gradient(180deg,#f0d99a 0%,#c9a961 100%)}
.mn-key-white.flash{background:linear-gradient(180deg,#c9a961 0%,#8b6f3a 100%)}
.mn-ke-es{font-size:12px;font-weight:600;line-height:1}
.mn-ke-en{font-size:10px;font-style:italic;opacity:0.65;line-height:1;margin-top:2px}
.mn-key-black{position:absolute;top:0;width:9%;height:60%;background:linear-gradient(180deg,#1a1530 0%,#050309 100%);border:1px solid #000;border-radius:0 0 3px 3px;cursor:pointer;z-index:2;color:#c9a961;font-family:inherit;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;padding:0 0 5px;box-shadow:0 4px 6px rgba(0,0,0,0.5),inset 0 -2px 0 rgba(0,0,0,0.3);transition:background 0.15s}
.mn-key-black:hover,.mn-key-black:active{background:linear-gradient(180deg,#2a2546 0%,#14102a 100%)}
.mn-key-black.flash{background:linear-gradient(180deg,#c9a961 0%,#8b6f3a 100%);color:#0a0e1f}
.mn-bk-es{font-size:8.5px;font-weight:600;line-height:1}
.mn-fade-label{animation:mn-label-in 0.35s ease}
@keyframes mn-label-in{from{opacity:0;transform:translateY(-2px)}to{opacity:1;transform:translateY(0)}}
.mn-hint{text-align:center;font-size:12px;font-style:italic;color:rgba(244,234,213,0.55);margin-top:10px}

.mn-fb-wrap{overflow-x:auto;margin:4px -8px;padding:4px 8px 8px;-webkit-overflow-scrolling:touch}
.mn-fb-wrap::-webkit-scrollbar{height:5px}
.mn-fb-wrap::-webkit-scrollbar-thumb{background:rgba(201,169,97,0.4);border-radius:3px}
.mn-fb{display:grid;grid-template-columns:34px repeat(13,38px);background:repeating-linear-gradient(90deg,transparent 0,transparent 3px,rgba(0,0,0,0.05) 3px,rgba(0,0,0,0.05) 6px),linear-gradient(180deg,#6b4322 0%,#4a2e16 50%,#2c1a0a 100%);border:2px solid #1a0e05;border-radius:5px;user-select:none;position:relative;width:fit-content;margin:0 auto;box-shadow:0 8px 16px rgba(0,0,0,0.4),inset 0 1px 0 rgba(255,255,255,0.08)}
.mn-fb-label{display:flex;align-items:center;justify-content:center;background:linear-gradient(90deg,rgba(0,0,0,0.4),transparent);font-size:11px;font-weight:600;color:#f3d99a;height:30px;border-right:4px solid #d4d4d4}
.mn-fb-cell{height:30px;position:relative;display:flex;align-items:center;justify-content:center;border-right:1px solid rgba(192,192,192,0.55);font-size:9px;color:rgba(244,234,213,0.85);cursor:default;transition:background 0.15s, box-shadow 0.15s;-webkit-tap-highlight-color:transparent}
.mn-fb-cell.fret-12{border-right:2px solid rgba(192,192,192,0.7)}
.mn-fb-cell.clickable{cursor:pointer}
.mn-fb-cell.clickable:hover{background:rgba(201,169,97,0.18);box-shadow:inset 0 0 0 1px rgba(201,169,97,0.4)}
.mn-fb-cell.clickable:active{background:rgba(201,169,97,0.45);box-shadow:inset 0 0 0 2px rgba(243,217,154,0.7)}
.mn-fb-cell.tap-flash{animation:mn-fb-tap 0.45s ease-out}
@keyframes mn-fb-tap{0%{background:rgba(243,217,154,0.6);box-shadow:inset 0 0 0 2px rgba(243,217,154,0.9)}100%{background:transparent;box-shadow:inset 0 0 0 0 transparent}}
.mn-fb-cell::before{content:'';position:absolute;left:0;right:0;top:50%;background:rgba(244,234,213,0.55);height:1px;z-index:1;pointer-events:none}
.mn-fb-row-1 .mn-fb-cell::before{height:1px;opacity:0.5}
.mn-fb-row-2 .mn-fb-cell::before{height:1.2px;opacity:0.55}
.mn-fb-row-3 .mn-fb-cell::before{height:1.5px;opacity:0.65}
.mn-fb-row-4 .mn-fb-cell::before{height:1.7px;opacity:0.7}
.mn-fb-row-5 .mn-fb-cell::before{height:2.1px;opacity:0.78}
.mn-fb-row-6 .mn-fb-cell::before{height:2.6px;opacity:0.85}
.mn-fb-pos{position:relative;z-index:2;width:24px;height:24px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;background:rgba(244,234,213,0.92);color:#2a1d10;box-shadow:0 2px 4px rgba(0,0,0,0.5);letter-spacing:-0.02em;pointer-events:none}
.mn-fb-pos.highlight{background:linear-gradient(180deg,#f3d99a,#c9a961);color:#0a0e1f;animation:mn-fbp 1.4s ease-in-out infinite}
.mn-fb-pos.start{background:linear-gradient(180deg,#f3d99a,#c9a961);color:#0a0e1f}
.mn-fb-pos.correct{background:linear-gradient(180deg,#6fb87f,#4c9a5a);color:#fff;animation:mn-pop 0.5s ease}
.mn-fb-pos.wrong{background:linear-gradient(180deg,#d76570,#aa3237);color:#fff;animation:mn-shk 0.5s ease}
.mn-fb-pos.reveal{background:linear-gradient(180deg,rgba(111,184,127,0.85),rgba(76,154,90,0.7));color:#fff}
@keyframes mn-fbp{0%,100%{box-shadow:0 0 0 0 rgba(243,217,154,0.7),0 2px 4px rgba(0,0,0,0.5)}50%{box-shadow:0 0 0 7px rgba(243,217,154,0),0 2px 4px rgba(0,0,0,0.5)}}
@keyframes mn-pop{0%{transform:scale(0.8)}50%{transform:scale(1.2)}100%{transform:scale(1)}}
.mn-fb-inlay{position:absolute;top:50%;width:9px;height:9px;border-radius:50%;background:rgba(244,234,213,0.32);pointer-events:none;box-shadow:inset 0 1px 1px rgba(0,0,0,0.4);transform:translate(-50%,-50%);z-index:0}
.mn-fb-inlay.dbl-top{top:32%}
.mn-fb-inlay.dbl-bot{top:68%}
.mn-fb-numbers{display:grid;grid-template-columns:34px repeat(13,38px);width:fit-content;margin:4px auto 0;font-size:10px;color:rgba(201,169,97,0.5);letter-spacing:0.05em}
.mn-fb-numbers>div{text-align:center;padding:2px 0}
.mn-fb-numbers>div.marked{color:#c9a961}

.mn-modes{display:flex;flex-direction:column;gap:10px}
.mn-mode-btn{display:flex;align-items:center;gap:14px;padding:14px 16px;background:linear-gradient(180deg,rgba(244,234,213,0.04) 0%,rgba(244,234,213,0.01) 100%);border:1px solid rgba(201,169,97,0.4);border-radius:6px;color:#f4ead5;cursor:pointer;text-align:left;transition:all 0.3s cubic-bezier(0.4,0,0.2,1);font-family:inherit;width:100%}
.mn-mode-btn:hover,.mn-mode-btn:active{border-color:#c9a961;background:linear-gradient(180deg,rgba(201,169,97,0.18) 0%,rgba(201,169,97,0.05) 100%);transform:translateX(4px);box-shadow:-4px 0 0 0 #c9a961}
.mn-mode-btn.master{border-color:rgba(201,169,97,0.7);background:linear-gradient(180deg,rgba(201,169,97,0.15) 0%,rgba(140,30,40,0.1) 100%)}
.mn-mode-btn.mic{border-color:rgba(140,30,40,0.6);background:linear-gradient(180deg,rgba(140,30,40,0.15) 0%,rgba(201,169,97,0.06) 100%)}
.mn-mode-btn.mic:hover{box-shadow:-4px 0 0 0 #aa3237}
.mn-mode-btn.mic .mn-mode-icon{background:rgba(140,30,40,0.25);border-color:rgba(140,30,40,0.6);color:#f0d6da}
.mn-mode-icon{width:40px;height:40px;flex-shrink:0;border-radius:50%;display:flex;align-items:center;justify-content:center;background:rgba(201,169,97,0.15);border:1px solid rgba(201,169,97,0.4);color:#c9a961}
.mn-mode-text{flex:1;min-width:0}
.mn-mode-name{font-size:17px;font-weight:600;line-height:1.2}
.mn-mode-desc{font-size:13px;opacity:0.7;font-style:italic;margin-top:2px}

.mn-playing-header{display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;gap:10px}
.mn-exit-btn{background:rgba(10,14,31,0.5);border:1px solid rgba(201,169,97,0.35);color:#c9a961;padding:7px 14px;border-radius:50px;font-family:inherit;font-size:11px;font-weight:500;letter-spacing:0.18em;text-transform:uppercase;cursor:pointer;display:flex;align-items:center;gap:6px;transition:all 0.2s}
.mn-exit-btn:hover{background:rgba(201,169,97,0.15);border-color:#c9a961}
.mn-mode-tag{flex:1;text-align:center;font-size:11px;font-style:italic;color:rgba(201,169,97,0.7);letter-spacing:0.15em;text-transform:uppercase}

.mn-hud{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-bottom:16px}
.mn-hud-cell{text-align:center;padding:8px 6px;border:1px solid rgba(201,169,97,0.25);border-radius:4px;background:rgba(10,14,31,0.5)}
.mn-hud-label{font-size:9px;letter-spacing:0.2em;text-transform:uppercase;color:#c9a961;opacity:0.85}
.mn-hud-value{font-size:20px;font-weight:600;margin-top:2px;display:flex;align-items:center;justify-content:center;gap:6px}
.mn-question{text-align:center;padding:20px 14px;margin-bottom:16px;border:1px solid rgba(201,169,97,0.4);border-radius:8px;background:radial-gradient(ellipse at center,rgba(201,169,97,0.08) 0%,transparent 70%),linear-gradient(180deg,rgba(244,234,213,0.04) 0%,rgba(244,234,213,0.01) 100%)}
.mn-prompt{font-size:13px;letter-spacing:0.18em;text-transform:uppercase;color:#c9a961;margin-bottom:12px;font-style:italic}
.mn-note-display{font-family:'Cormorant Unicase',serif;font-size:clamp(56px,13vw,92px);font-weight:700;line-height:1;background:linear-gradient(180deg,#f3d99a 0%,#c9a961 60%,#8b6f3a 100%);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;margin:4px 0;letter-spacing:0.02em}
.mn-target-display{font-family:'Cormorant Unicase',serif;font-size:clamp(38px,9vw,56px);font-weight:700;line-height:1;color:#f3d99a;margin:6px 0 8px;letter-spacing:0.03em}
.mn-listen-btn{display:inline-flex;align-items:center;gap:10px;padding:14px 22px;background:linear-gradient(180deg,#c9a961 0%,#8b6f3a 100%);color:#0a0e1f;border:none;border-radius:50px;font-family:inherit;font-size:16px;font-weight:600;cursor:pointer;margin:8px 4px;transition:transform 0.2s,box-shadow 0.2s;box-shadow:0 8px 20px -8px rgba(201,169,97,0.6)}
.mn-listen-btn:hover{transform:translateY(-2px)}
.mn-listen-btn.ghost{background:transparent;color:#c9a961;border:1px solid rgba(201,169,97,0.5);box-shadow:none}
.mn-listen-btn.ghost:hover{background:rgba(201,169,97,0.1)}
.mn-question-meta{font-size:12px;font-style:italic;color:rgba(244,234,213,0.6);letter-spacing:0.08em;text-transform:uppercase;margin-top:8px}

/* Mic UI */
.mn-mic-panel{margin:12px 0 6px;padding:14px 12px;border-radius:8px;border:1px solid rgba(201,169,97,0.3);background:rgba(10,14,31,0.55)}
.mn-mic-status{display:flex;align-items:center;justify-content:center;gap:10px;font-size:13px;letter-spacing:0.15em;text-transform:uppercase;font-style:italic;color:#c9a961;margin-bottom:10px}
.mn-mic-dot{width:10px;height:10px;border-radius:50%;background:#aa3237;box-shadow:0 0 8px #aa3237;animation:mn-mic-pulse 1.2s ease-in-out infinite}
@keyframes mn-mic-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:0.5;transform:scale(1.3)}}
.mn-mic-dot.silent{background:rgba(244,234,213,0.4);box-shadow:none;animation:none}
.mn-detected-row{display:flex;align-items:baseline;justify-content:center;gap:10px;margin-bottom:8px}
.mn-detected-note{font-family:'Cormorant Unicase',serif;font-size:42px;font-weight:700;line-height:1;color:#f3d99a;letter-spacing:0.02em;min-width:80px;text-align:center}
.mn-detected-note.match{background:linear-gradient(180deg,#a8e0b3,#6fb87f);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent}
.mn-detected-note.silent{color:rgba(244,234,213,0.25)}
.mn-detected-cents{font-size:14px;color:rgba(244,234,213,0.6);font-style:italic;min-width:60px;text-align:left}
.mn-cents-meter{position:relative;height:8px;background:rgba(10,14,31,0.7);border:1px solid rgba(201,169,97,0.25);border-radius:4px;margin:6px auto 0;max-width:280px;overflow:hidden}
.mn-cents-meter::before{content:'';position:absolute;left:50%;top:-3px;bottom:-3px;width:1px;background:rgba(244,234,213,0.5)}
.mn-cents-needle{position:absolute;top:0;bottom:0;width:3px;background:#c9a961;border-radius:2px;transition:left 0.08s ease, background 0.2s ease;transform:translateX(-50%);box-shadow:0 0 6px rgba(201,169,97,0.6)}
.mn-cents-needle.match{background:#6fb87f;box-shadow:0 0 6px rgba(111,184,127,0.8)}
.mn-cents-labels{display:flex;justify-content:space-between;max-width:280px;margin:4px auto 0;font-size:10px;color:rgba(244,234,213,0.4);letter-spacing:0.1em}
.mn-mic-controls{display:flex;gap:8px;margin-top:10px;justify-content:center;flex-wrap:wrap}
.mn-mic-btn{background:transparent;border:1px solid rgba(201,169,97,0.4);color:#c9a961;padding:7px 14px;border-radius:50px;font-family:inherit;font-size:12px;letter-spacing:0.1em;cursor:pointer;transition:all 0.2s;display:flex;align-items:center;gap:6px}
.mn-mic-btn:hover{background:rgba(201,169,97,0.1)}
.mn-mic-error{padding:14px;background:rgba(170,50,55,0.15);border:1px solid rgba(215,101,112,0.5);border-radius:6px;color:#f0d6da;font-size:14px;font-style:italic;line-height:1.4;display:flex;gap:10px;align-items:flex-start}
.mn-mic-error svg{flex-shrink:0;margin-top:2px;color:#d76570}
.mn-mic-warn{padding:12px 14px;background:rgba(201,169,97,0.12);border:1px solid rgba(201,169,97,0.4);border-radius:6px;color:#f4ead5;font-size:13px;font-style:italic;line-height:1.5;display:flex;gap:10px;align-items:flex-start;text-align:left}
.mn-mic-warn svg{flex-shrink:0;margin-top:2px;color:#c9a961}
.mn-mic-warn strong{color:#f3d99a;font-style:normal}
.mn-or-divider{display:flex;align-items:center;gap:12px;margin:18px 0 12px;color:rgba(201,169,97,0.6);font-size:11px;letter-spacing:0.3em;text-transform:uppercase;font-style:italic}
.mn-or-divider::before,.mn-or-divider::after{content:'';flex:1;height:1px;background:linear-gradient(90deg,transparent,rgba(201,169,97,0.3),transparent)}

/* Manual mode buttons during play */
.mn-manual-panel{margin:14px 0 6px;padding:14px 12px;border-radius:8px;border:1px solid rgba(201,169,97,0.3);background:rgba(10,14,31,0.55);text-align:center}
.mn-manual-hint{font-size:13px;font-style:italic;color:rgba(244,234,213,0.75);margin:0 0 14px;line-height:1.45}
.mn-manual-buttons{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.mn-manual-btn{padding:14px 8px;border-radius:6px;font-family:inherit;font-size:15px;font-weight:600;cursor:pointer;transition:transform 0.15s,box-shadow 0.15s;display:flex;align-items:center;justify-content:center;gap:8px;border:1.5px solid;letter-spacing:0.04em}
.mn-manual-btn.ok{background:linear-gradient(180deg,rgba(76,154,90,0.3),rgba(76,154,90,0.15));border-color:#6fb87f;color:#d6f0d8}
.mn-manual-btn.ok:hover,.mn-manual-btn.ok:active{background:linear-gradient(180deg,rgba(76,154,90,0.5),rgba(76,154,90,0.25));transform:translateY(-2px)}
.mn-manual-btn.fail{background:rgba(10,14,31,0.6);border-color:rgba(201,169,97,0.4);color:#f4ead5}
.mn-manual-btn.fail:hover,.mn-manual-btn.fail:active{background:rgba(201,169,97,0.15);border-color:#c9a961}

.mn-chain-track{display:flex;align-items:center;justify-content:center;gap:5px;margin:12px 0 6px;flex-wrap:nowrap}
.mn-chain-slot{min-width:36px;height:38px;border:1.5px solid rgba(201,169,97,0.3);border-radius:4px;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:600;background:rgba(10,14,31,0.5);padding:0 4px;flex-shrink:0}
.mn-chain-slot.start{border-color:#c9a961;background:rgba(201,169,97,0.18);color:#f3d99a;font-style:italic}
.mn-chain-slot.filled{border-color:rgba(111,184,127,0.7);background:rgba(76,154,90,0.18);color:#d6f0d8}
.mn-chain-slot.error{border-color:rgba(215,101,112,0.7);background:rgba(170,50,55,0.18);color:#f0d6da}
.mn-chain-slot.current{border-color:#c9a961;background:rgba(201,169,97,0.08);color:#c9a961;animation:mn-blink 1.4s ease-in-out infinite}
@keyframes mn-blink{0%,100%{box-shadow:0 0 0 0 rgba(201,169,97,0.35)}50%{box-shadow:0 0 0 5px rgba(201,169,97,0)}}

.mn-options{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.mn-option{padding:16px 10px;background:rgba(10,14,31,0.6);border:1.5px solid rgba(201,169,97,0.35);border-radius:6px;color:#f4ead5;font-family:inherit;font-size:22px;font-weight:600;cursor:pointer;transition:all 0.25s cubic-bezier(0.4,0,0.2,1);position:relative}
.mn-option:hover:not(:disabled),.mn-option:active:not(:disabled){background:rgba(201,169,97,0.18);border-color:#c9a961;transform:translateY(-2px)}
.mn-option:disabled{cursor:not-allowed}
.mn-option.correct{background:linear-gradient(180deg,rgba(76,154,90,0.35) 0%,rgba(76,154,90,0.18) 100%);border-color:#6fb87f;color:#d6f0d8;animation:mn-pulse 0.6s ease}
.mn-option.wrong{background:linear-gradient(180deg,rgba(170,50,55,0.35) 0%,rgba(170,50,55,0.18) 100%);border-color:#d76570;color:#f0d6da;animation:mn-shk 0.5s ease}
.mn-option.reveal{background:linear-gradient(180deg,rgba(76,154,90,0.2) 0%,rgba(76,154,90,0.08) 100%);border-color:rgba(111,184,127,0.7);color:#d6f0d8}
@keyframes mn-pulse{0%{box-shadow:0 0 0 0 rgba(111,184,127,0.6)}100%{box-shadow:0 0 0 16px rgba(111,184,127,0)}}
@keyframes mn-shk{0%,100%{transform:translateX(0)}25%{transform:translateX(-6px)}75%{transform:translateX(6px)}}

.mn-progress{height:3px;background:rgba(244,234,213,0.1);border-radius:2px;overflow:hidden;margin-bottom:16px}
.mn-progress-fill{height:100%;background:linear-gradient(90deg,#8b6f3a,#c9a961,#f3d99a);transition:width 0.5s cubic-bezier(0.4,0,0.2,1)}
.mn-result-score{font-family:'Cormorant Unicase',serif;text-align:center;margin:22px 0 12px}
.mn-result-big{font-size:clamp(56px,14vw,84px);font-weight:700;line-height:1;background:linear-gradient(180deg,#f3d99a 0%,#c9a961 60%,#8b6f3a 100%);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent}
.mn-result-of{font-size:22px;color:rgba(244,234,213,0.6);font-style:italic}
.mn-result-msg{text-align:center;font-style:italic;font-size:16px;margin-bottom:18px;color:#c9a961;letter-spacing:0.04em}
.mn-btn-primary{width:100%;padding:16px;background:linear-gradient(180deg,#c9a961 0%,#8b6f3a 100%);color:#0a0e1f;border:none;border-radius:6px;font-family:inherit;font-size:16px;font-weight:600;letter-spacing:0.1em;text-transform:uppercase;cursor:pointer;margin-top:18px;transition:transform 0.2s,box-shadow 0.2s;box-shadow:0 8px 24px -8px rgba(201,169,97,0.5);display:flex;align-items:center;justify-content:center;gap:10px}
.mn-btn-primary:hover{transform:translateY(-2px)}
.mn-btn-secondary{width:100%;padding:12px;background:transparent;color:#c9a961;border:1px solid rgba(201,169,97,0.5);border-radius:6px;font-family:inherit;font-size:13px;font-weight:500;letter-spacing:0.18em;text-transform:uppercase;cursor:pointer;margin-top:10px;transition:all 0.2s;display:flex;align-items:center;justify-content:center;gap:8px}
.mn-btn-secondary:hover{background:rgba(201,169,97,0.1)}
.mn-tip{margin-top:12px;padding:10px 12px;background:rgba(201,169,97,0.08);border-left:2px solid #c9a961;border-radius:4px;font-size:12px;font-style:italic;color:rgba(244,234,213,0.75);display:flex;gap:8px;align-items:flex-start}
.mn-tip svg{flex-shrink:0;margin-top:2px;color:#c9a961}

/* Mic permission screen */
.mn-mic-perm{text-align:center;padding:30px 22px}
.mn-mic-big-icon{width:96px;height:96px;border-radius:50%;background:radial-gradient(circle at 35% 30%,rgba(201,169,97,0.4),rgba(140,30,40,0.25) 60%,transparent);border:2px solid rgba(201,169,97,0.5);display:flex;align-items:center;justify-content:center;color:#f3d99a;margin:0 auto 20px;box-shadow:0 0 30px -8px rgba(201,169,97,0.5),inset 0 0 20px rgba(0,0,0,0.3);animation:mn-mic-glow 2.4s ease-in-out infinite}
@keyframes mn-mic-glow{0%,100%{box-shadow:0 0 30px -8px rgba(201,169,97,0.5),inset 0 0 20px rgba(0,0,0,0.3)}50%{box-shadow:0 0 50px -8px rgba(201,169,97,0.8),inset 0 0 20px rgba(0,0,0,0.3)}}
.mn-mic-perm h2{font-family:'Cormorant Unicase',serif;font-size:26px;font-weight:700;letter-spacing:0.04em;margin:0 0 10px;color:#f4ead5}
.mn-mic-perm h2 .gold{background:linear-gradient(180deg,#f3d99a 0%,#c9a961 50%,#8b6f3a 100%);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;font-style:italic}
.mn-mic-explain{font-size:16px;line-height:1.5;color:#f4ead5;margin:0 0 8px;max-width:440px;margin-left:auto;margin-right:auto}
.mn-mic-explain-sm{font-size:13px;font-style:italic;color:rgba(244,234,213,0.65);margin:0 0 4px;line-height:1.4}
.mn-mic-explain-sm strong{color:#c9a961;font-style:normal;font-weight:600}
.mn-perm-list{list-style:none;padding:0;margin:18px auto 0;max-width:380px;text-align:left}
.mn-perm-list li{display:flex;gap:10px;align-items:flex-start;font-size:14px;color:rgba(244,234,213,0.85);padding:8px 0;border-bottom:1px solid rgba(201,169,97,0.12)}
.mn-perm-list li:last-child{border-bottom:none}
.mn-perm-num{flex-shrink:0;width:22px;height:22px;border-radius:50%;background:rgba(201,169,97,0.2);border:1px solid rgba(201,169,97,0.5);color:#c9a961;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700}
.mn-btn-primary:disabled{opacity:0.7;cursor:wait}
.mn-fade-in{animation:mn-fade 0.45s ease}
@keyframes mn-fade{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}
@media (max-width:380px){.mn-fb{grid-template-columns:30px repeat(13,32px)}.mn-fb-numbers{grid-template-columns:30px repeat(13,32px)}.mn-fb-pos{width:21px;height:21px;font-size:9px}.mn-fb-cell,.mn-fb-label{height:28px}}
`;

// ═══════════════ COMPONENTE ═══════════════

export default function MusicNotesGame() {
  const [screen, setScreen] = useState('start');
  const [mode, setMode] = useState(null);
  const [notation, setNotation] = useState('es');
  const [refTab, setRefTab] = useState('piano');
  const [showFlats, setShowFlats] = useState(false);
  const [pianoSound, setPianoSound] = useState('classic');
  const [guitarSound, setGuitarSound] = useState('acoustic');
  const [pianoStatus, setPianoStatus] = useState('loading');
  const [guitarStatus, setGuitarStatus] = useState('loading');
  const [question, setQuestion] = useState(null);
  const [chainState, setChainState] = useState(null);
  const [selected, setSelected] = useState(null);
  const [tapped, setTapped] = useState(null);
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [qIndex, setQIndex] = useState(0);
  const [flashKey, setFlashKey] = useState(null);

  // Mic state
  const [micState, setMicState] = useState('idle'); // idle | requesting | listening | denied | error | unsupported
  const [manualMode, setManualMode] = useState(false); // modo sin mic, autovalidación
  const [micErrorMsg, setMicErrorMsg] = useState(null);
  const [detectedNote, setDetectedNote] = useState(null);

  // Refs
  const synthRef = useRef(null);
  const guitarRef = useRef(null);
  const audioReady = useRef(false);
  const micStreamRef = useRef(null);
  const audioCtxRef = useRef(null);
  const analyserRef = useRef(null);
  const intervalRef = useRef(null);
  const targetRef = useRef(null);
  const pitchHistoryRef = useRef([]);
  const detectedRefVal = useRef(null);
  const selectedRef = useRef(null);
  const micPausedRef = useRef(false);

  useEffect(() => { selectedRef.current = selected; }, [selected]);

  // Crea / recrea el instrumento de piano cuando cambia el preset elegido.
  useEffect(() => {
    let inst;
    let removeListener;
    setPianoStatus('loading');
    try {
      const preset = PIANO_PRESETS[pianoSound] || PIANO_PRESETS.classic;
      inst = preset.build();
      synthRef.current = inst;
      if (inst.addStatusListener) {
        removeListener = inst.addStatusListener(setPianoStatus);
      }
    } catch (e) { console.error('Piano init error', e); setPianoStatus('failed'); }
    return () => {
      try { removeListener && removeListener(); } catch {}
      try { inst?.dispose(); } catch {}
    };
  }, [pianoSound]);

  // Crea / recrea el instrumento de guitarra cuando cambia el preset elegido.
  useEffect(() => {
    let inst;
    let removeListener;
    setGuitarStatus('loading');
    try {
      const preset = GUITAR_PRESETS[guitarSound] || GUITAR_PRESETS.acoustic;
      inst = preset.build();
      guitarRef.current = inst;
      if (inst.addStatusListener) {
        removeListener = inst.addStatusListener(setGuitarStatus);
      }
    } catch (e) { console.error('Guitar init error', e); setGuitarStatus('failed'); }
    return () => {
      try { removeListener && removeListener(); } catch {}
      try { inst?.dispose(); } catch {}
    };
  }, [guitarSound]);

  // Limpieza del micrófono al desmontar el componente.
  useEffect(() => {
    return () => { stopMic(); };
    // eslint-disable-next-line
  }, []);

  const initAudio = async () => {
    if (!audioReady.current) {
      try { await Tone.start(); audioReady.current = true; } catch {}
    }
    // En iOS a veces el contexto vuelve a 'suspended' tras inactividad
    try {
      const ctx = Tone.getContext().rawContext;
      if (ctx && ctx.state === 'suspended') await ctx.resume();
    } catch {}
  };
  const playPiano = async (freq, label) => {
    await initAudio();
    try { synthRef.current?.play(freq); } catch {}
    if (label) { setFlashKey(label); setTimeout(() => setFlashKey(null), 250); }
  };
  const playGuitar = async (freq) => {
    await initAudio();
    pauseMicBriefly(1100);
    try {
      guitarRef.current?.play(freq);
    } catch (e) {
      // Fallback: si el preset de guitarra falla por la razón que sea, usa el del piano
      try { synthRef.current?.play(freq); } catch {}
    }
  };
  const playScale = async () => {
    await initAudio();
    CHROMATIC.forEach((n, i) => setTimeout(() => {
      try { synthRef.current?.play(n.freq); } catch {}
      setFlashKey(n.es); setTimeout(() => setFlashKey(null), 200);
    }, i * 280));
  };
  const playStrings = async () => {
    await initAudio();
    [5,4,3,2,1,0].forEach((sIdx, i) => setTimeout(() => {
      try { guitarRef.current?.play(freqAtPos(sIdx, 0)); } catch {}
    }, i * 480));
  };

  // ═══ Mic ═══

  const isMicMode = (m) => m === 'gtr-mic-play' || m === 'gtr-mic-pos';

  const pauseMicBriefly = (ms = 800) => {
    micPausedRef.current = true;
    setTimeout(() => { micPausedRef.current = false; }, ms);
  };

  async function startMic() {
    // Comprobaciones previas
    if (typeof window === 'undefined' || !window.isSecureContext) {
      setMicState('unsupported');
      setMicErrorMsg('Necesitas una conexión segura (HTTPS) para usar el micrófono. Esta función no funciona en http:// salvo en localhost.');
      return false;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicState('unsupported');
      setMicErrorMsg('Tu navegador no soporta el acceso al micrófono. Prueba con Chrome, Safari o Firefox actualizado.');
      return false;
    }
    setMicState('requesting');
    setMicErrorMsg(null);
    try {
      // Esta llamada DEBE ejecutarse directamente desde un toque del usuario
      // (sin setTimeout, sin awaits previos largos) para que el navegador móvil
      // muestre el diálogo nativo de permiso.
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        }
      });
      micStreamRef.current = stream;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = new Ctx();
      // En iOS hace falta resume() explícito tras un user gesture
      if (ctx.state === 'suspended') {
        try { await ctx.resume(); } catch {}
      }
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.8;
      source.connect(analyser);
      analyserRef.current = analyser;
      pitchHistoryRef.current = [];
      setMicState('listening');
      intervalRef.current = setInterval(detectPitch, 50);
      return true;
    } catch (err) {
      console.error('Mic error', err);
      const name = err && err.name;
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
        setMicState('denied');
        setMicErrorMsg('Has denegado o bloqueado el acceso al micrófono. Para activarlo: en el navegador móvil, abre los ajustes del sitio (icono del candado en la barra de direcciones) y permite el micrófono. Después vuelve a pulsar el botón.');
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        setMicState('error');
        setMicErrorMsg('No se ha encontrado ningún micrófono en tu dispositivo.');
      } else if (name === 'NotReadableError') {
        setMicState('error');
        setMicErrorMsg('Otra aplicación está usando el micrófono. Ciérrala e inténtalo otra vez.');
      } else {
        setMicState('error');
        setMicErrorMsg('No se ha podido acceder al micrófono: ' + (err?.message || 'error desconocido'));
      }
      return false;
    }
  }

  function stopMic() {
    if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; }
    if (micStreamRef.current) {
      try { micStreamRef.current.getTracks().forEach(t => t.stop()); } catch {}
      micStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      try { audioCtxRef.current.close(); } catch {}
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    pitchHistoryRef.current = [];
    detectedRefVal.current = null;
    targetRef.current = null;
    micPausedRef.current = false;
    setDetectedNote(null);
    setMicState('idle');
  }

  function detectPitch() {
    if (!analyserRef.current || !audioCtxRef.current) return;
    if (micPausedRef.current) { setDetectedNote(null); return; }
    const buf = new Float32Array(analyserRef.current.fftSize);
    analyserRef.current.getFloatTimeDomainData(buf);
    const freq = autoCorrelate(buf, audioCtxRef.current.sampleRate);

    if (freq > 70 && freq < 1500) {
      const note = freqToNote(freq);
      detectedRefVal.current = note;
      setDetectedNote(note);
      checkTargetMatch(note);
    } else {
      detectedRefVal.current = null;
      setDetectedNote(null);
      // Reset stability when silent
      pitchHistoryRef.current = [];
    }
  }

  function checkTargetMatch(note) {
    const target = targetRef.current;
    if (!target || selectedRef.current) return;

    let matches = false;
    if (target.type === 'class') {
      matches = note.noteIdx === target.noteIdx && Math.abs(note.cents) <= MIC_TOLERANCE_CENTS;
    } else if (target.type === 'exact') {
      matches = note.midi === target.midi && Math.abs(note.cents) <= MIC_TOLERANCE_CENTS;
    }

    pitchHistoryRef.current.push(matches);
    if (pitchHistoryRef.current.length > 8) pitchHistoryRef.current.shift();
    const matchCount = pitchHistoryRef.current.filter(Boolean).length;
    if (matchCount >= STABILITY_FRAMES) {
      pitchHistoryRef.current = [];
      handleMicSuccess();
    }
  }

  function handleMicSuccess() {
    if (selectedRef.current) return;
    setSelected({ isCorrect: true, micAuto: true });
    targetRef.current = null;
    advanceAfter(true);
  }

  function skipMicQuestion() {
    if (selectedRef.current) return;
    setSelected({ isCorrect: false, skipped: true });
    targetRef.current = null;
    advanceAfter(false);
  }

  // ═══ Generadores ═══

  function genQuestion(m) {
    if (m === 'nat-es-en')   return makeMatch(NATURALS, 'es-to-en', false);
    if (m === 'nat-en-es')   return makeMatch(NATURALS, 'en-to-es', false);
    if (m === 'nat-listen')  return makeListen(NATURALS);
    if (m === 'chrom')       return makeMatch(CHROMATIC, pick(['es-to-en','en-to-es']), true);
    if (m === 'enharm')      return makeEnharmonic();
    if (m === 'chrom-listen')return makeListen(CHROMATIC);
    if (m === 'next')        return makeNext();
    if (m === 'gtr-open')    return makeGtrOpen();
    if (m === 'gtr-fret')    return makeGtrFret();
    if (m === 'gtr-find')    return makeGtrFind();
    if (m === 'gtr-mic-play') return makeGtrMicPlay();
    if (m === 'gtr-mic-pos') return makeGtrMicPos();
    if (m === 'master') {
      const sub = pick(['nat-es-en','nat-en-es','nat-listen','chrom','enharm','chrom-listen','next','gtr-open','gtr-fret']);
      return genQuestion(sub);
    }
  }

  function makeMatch(pool, dir, allowFlat) {
    const note = pick(pool);
    const useFlat = allowFlat && note.acc && Math.random() < 0.5;
    const distractors = shuffle(pool.filter(n => n.idx !== note.idx)).slice(0, 3);
    const options = shuffle([note, ...distractors]);
    return {
      kind: 'match',
      prompt: dir === 'es-to-en' ? '¿Equivalente en inglés?' : '¿Equivalente en español?',
      display: dir === 'es-to-en' ? labelEs(note, useFlat) : labelEn(note, useFlat),
      note, options,
      labelOpt: (o) => dir === 'es-to-en' ? labelEn(o, useFlat) : labelEs(o, useFlat),
      isCorrect: (o) => o.idx === note.idx,
      meta: useFlat ? '— notación con bemol —' : (note.acc ? '— notación con sostenido —' : null),
    };
  }

  function makeListen(pool) {
    const note = pick(pool);
    const useFlat = note.acc && Math.random() < 0.5;
    const distractors = shuffle(pool.filter(n => n.idx !== note.idx)).slice(0, 3);
    const options = shuffle([note, ...distractors]);
    return {
      kind: 'listen',
      prompt: notation === 'es' ? '¿Qué nota suena? (en español)' : '¿Qué nota suena? (en inglés)',
      note, options,
      labelOpt: (o) => noteLabel(o, notation, useFlat),
      isCorrect: (o) => o.idx === note.idx,
      autoPlay: true, instrument: 'piano',
      meta: pool === NATURALS ? '— sólo notas naturales —' : null,
    };
  }

  function makeEnharmonic() {
    const note = pick(ACCIDENTALS);
    const lang = pick(['es','en']);
    const askingFlat = Math.random() < 0.5;
    const display = askingFlat
      ? (lang === 'es' ? note.es : note.en)
      : (lang === 'es' ? note.esB : note.enB);
    const distractors = shuffle(ACCIDENTALS.filter(n => n.idx !== note.idx)).slice(0, 3);
    const options = shuffle([note, ...distractors]);
    return {
      kind: 'match',
      prompt: askingFlat ? '¿Misma nota expresada con bemol?' : '¿Misma nota expresada con sostenido?',
      display, note, options,
      labelOpt: (o) => askingFlat ? (lang === 'es' ? o.esB : o.enB) : (lang === 'es' ? o.es : o.en),
      isCorrect: (o) => o.idx === note.idx,
      meta: '— nota enarmónica (mismo sonido) —',
    };
  }

  function makeNext() {
    const note = pick(CHROMATIC);
    const dir = pick(['asc','desc']);
    const useFlat = dir === 'desc';
    const correct = CHROMATIC[wrap(note.idx + (dir === 'asc' ? 1 : -1))];
    const wrongDir = CHROMATIC[wrap(note.idx + (dir === 'asc' ? -1 : 1))];
    const others = shuffle(CHROMATIC.filter(n => n.idx !== correct.idx && n.idx !== wrongDir.idx && n.idx !== note.idx)).slice(0, 2);
    const options = shuffle([correct, wrongDir, ...others]);
    return {
      kind: 'next',
      prompt: dir === 'asc' ? 'Siguiente nota ↑' : 'Nota anterior ↓',
      display: noteLabel(note, notation, useFlat),
      note, correct, options,
      labelOpt: (o) => noteLabel(o, notation, useFlat),
      isCorrect: (o) => o.idx === correct.idx,
      meta: useFlat ? '— en descenso usamos bemoles —' : '— en ascenso usamos sostenidos —',
    };
  }

  function startChain(isGuitar = false) {
    const dir = pick(['asc','desc']);
    const useFlat = dir === 'desc';
    if (isGuitar) {
      const sIdx = Math.floor(Math.random() * 6);
      const startFret = dir === 'asc' ? Math.floor(Math.random() * 7) : 6 + Math.floor(Math.random() * 7);
      const start = noteAtPos(sIdx, startFret);
      const newChain = { isGuitar:true, string:sIdx, startFret, start, dir, useFlat, position:0, answers:[] };
      setChainState(newChain);
      return chainQuestion(newChain);
    } else {
      const start = pick(CHROMATIC);
      const newChain = { isGuitar:false, start, dir, useFlat, position:0, answers:[] };
      setChainState(newChain);
      return chainQuestion(newChain);
    }
  }

  function chainQuestion(chain) {
    const step = chain.dir === 'asc' ? 1 : -1;
    const correctIdx = wrap(chain.start.idx + step * (chain.position + 1));
    const correct = CHROMATIC[correctIdx];
    const wrongDir = CHROMATIC[wrap(correctIdx - step * 2)];
    const others = shuffle(CHROMATIC.filter(n => n.idx !== correct.idx && n.idx !== wrongDir.idx)).slice(0, 2);
    const options = shuffle([correct, wrongDir, ...others]);
    const startLabel = noteLabel(chain.start, notation, chain.useFlat);
    const arrow = chain.dir === 'asc' ? 'subiendo ↑' : 'bajando ↓';
    let prompt;
    if (chain.isGuitar) {
      prompt = chain.position === 0
        ? `Cuerda ${ord(TUNING[chain.string].num)} · desde ${startLabel} ${arrow}`
        : 'Continúa el recorrido…';
    } else {
      prompt = chain.position === 0 ? `Empieza desde ${startLabel} ${arrow}` : 'Continúa la cadena…';
    }
    return {
      kind: 'chain', prompt,
      note: chain.start, correct, options, chain,
      labelOpt: (o) => noteLabel(o, notation, chain.useFlat),
      isCorrect: (o) => o.idx === correct.idx,
    };
  }

  function makeGtrOpen() {
    const sIdx = Math.floor(Math.random() * 6);
    const correct = CHROMATIC[TUNING[sIdx].openIdx];
    const distractors = shuffle(NATURALS.filter(n => n.idx !== correct.idx)).slice(0, 3);
    const options = shuffle([correct, ...distractors]);
    return {
      kind: 'gtr-open',
      prompt: '¿Qué nota es esta cuerda al aire?',
      string: sIdx, fret: 0, note: correct, freq: freqAtPos(sIdx, 0),
      options,
      labelOpt: (o) => noteLabel(o, notation),
      isCorrect: (o) => o.idx === correct.idx,
      autoPlay: true, instrument: 'guitar',
      meta: `cuerda ${ord(TUNING[sIdx].num)}`,
    };
  }

  function makeGtrFret() {
    const sIdx = Math.floor(Math.random() * 6);
    const fret = 1 + Math.floor(Math.random() * 12);
    const correct = noteAtPos(sIdx, fret);
    const useFlat = correct.acc && Math.random() < 0.5;
    const distractors = shuffle(CHROMATIC.filter(n => n.idx !== correct.idx)).slice(0, 3);
    const options = shuffle([correct, ...distractors]);
    return {
      kind: 'gtr-fret',
      prompt: '¿Qué nota está en esta posición?',
      string: sIdx, fret, note: correct, freq: freqAtPos(sIdx, fret),
      options,
      labelOpt: (o) => noteLabel(o, notation, useFlat),
      isCorrect: (o) => o.idx === correct.idx,
      autoPlay: true, instrument: 'guitar',
      meta: `cuerda ${ord(TUNING[sIdx].num)} · traste ${fret}`,
      useFlat,
    };
  }

  function makeGtrFind() {
    const sIdx = Math.floor(Math.random() * 6);
    const target = pick(CHROMATIC);
    const useFlat = target.acc && Math.random() < 0.5;
    return {
      kind: 'gtr-find',
      prompt: 'Encuentra esta nota',
      string: sIdx, target, useFlat,
      isCorrect: (s, f) => s === sIdx && noteAtPos(s, f).idx === target.idx,
      meta: `en la cuerda ${ord(TUNING[sIdx].num)} · pulsa el traste`,
    };
  }

  // Mic: tocar la nota (cualquier octava/posición)
  function makeGtrMicPlay() {
    const target = pick(CHROMATIC);
    const useFlat = target.acc && Math.random() < 0.5;
    return {
      kind: 'gtr-mic-play',
      prompt: 'Toca esta nota en tu guitarra',
      target, useFlat,
      // Reference: tocar al traste 0 de la cuerda en la que cae naturalmente, o usa C4/etc
      refFreq: target.freq,
      meta: 'cualquier cuerda · cualquier octava',
    };
  }

  // Mic: tocar exactamente una posición concreta
  function makeGtrMicPos() {
    const sIdx = Math.floor(Math.random() * 6);
    const fret = Math.floor(Math.random() * 13); // 0-12
    const note = noteAtPos(sIdx, fret);
    const useFlat = note.acc && Math.random() < 0.5;
    const midi = TUNING[sIdx].midi + fret;
    return {
      kind: 'gtr-mic-pos',
      prompt: 'Toca exactamente esta posición',
      string: sIdx, fret, note, useFlat, midi,
      refFreq: freqAtPos(sIdx, fret),
      meta: `cuerda ${ord(TUNING[sIdx].num)} · traste ${fret}`,
    };
  }

  // ═══ Configurar el target del micrófono cuando cambia la pregunta ═══
  useEffect(() => {
    if (!question) { targetRef.current = null; return; }
    if (question.kind === 'gtr-mic-play') {
      targetRef.current = { type: 'class', noteIdx: question.target.idx };
      pitchHistoryRef.current = [];
    } else if (question.kind === 'gtr-mic-pos') {
      targetRef.current = { type: 'exact', midi: question.midi };
      pitchHistoryRef.current = [];
    } else {
      targetRef.current = null;
    }
  }, [question]);

  // ═══ Flujo ═══

  const startGame = async (m) => {
    stopMic(); // por si venía de un modo anterior con mic
    setMode(m);
    setScore(0); setStreak(0); setBestStreak(0); setQIndex(0);
    setSelected(null); setTapped(null);
    setQuestion(null);

    if (isMicMode(m)) {
      // No pedimos el micrófono aún. Vamos primero a la pantalla de permiso,
      // donde el usuario tocará un botón explícito. Eso es CLAVE en móvil:
      // getUserMedia debe llamarse directamente desde un toque del usuario.
      setMicState('idle');
      setMicErrorMsg(null);
      setScreen('mic-permission');
      return;
    }

    await initAudio();
    if (m === 'chain') setQuestion(startChain(false));
    else if (m === 'gtr-walk') setQuestion(startChain(true));
    else setQuestion(genQuestion(m));
    setScreen('playing');
  };

  // Llamado DIRECTAMENTE desde el botón "Permitir micrófono".
  // No debe haber `setTimeout` ni esperas largas antes del getUserMedia,
  // porque el navegador móvil exige user gesture para el diálogo de permiso.
  const grantMicAndStart = async () => {
    setManualMode(false);
    // 1) Pedir permiso del mic PRIMERO (dentro del gesto)
    const ok = await startMic();
    if (!ok) return; // queda en la pantalla de permiso con el error visible
    // 2) Inicializar el audio de salida (Tone) ahora que ya tenemos el gesto
    await initAudio();
    // 3) Generar pregunta y entrar al juego
    setQuestion(genQuestion(mode));
    setScreen('playing');
  };

  // Modo manual: sin mic, el usuario confirma él mismo si tocó bien
  const startManualMode = async () => {
    await initAudio();
    setManualMode(true);
    setQuestion(genQuestion(mode));
    setScreen('playing');
  };

  const exitToMenu = () => {
    stopMic();
    setManualMode(false);
    setScreen('start');
    setMode(null);
    setQuestion(null);
    setSelected(null);
    setTapped(null);
    setChainState(null);
  };

  useEffect(() => {
    if (!question?.autoPlay) return;
    const t = setTimeout(() => {
      if (question.instrument === 'guitar') playGuitar(question.freq || question.note.freq);
      else playPiano(question.note.freq);
    }, 400);
    return () => clearTimeout(t);
  }, [question]);

  const handleAnswer = (option) => {
    if (selected || !question) return;
    const isCorrect = question.isCorrect(option);
    setSelected({ option, isCorrect });
    if (question.kind === 'gtr-fret' || question.kind === 'gtr-open') {
      playGuitar(question.freq);
    } else if (question.kind === 'chain' && question.chain.isGuitar) {
      const step = question.chain.dir === 'asc' ? 1 : -1;
      const fret = question.chain.startFret + step * (question.chain.position + 1);
      playGuitar(freqAtPos(question.chain.string, fret));
    } else if (question.kind !== 'listen') {
      playPiano(question.note.freq);
    }
    advanceAfter(isCorrect);
  };

  const handleFretTap = (sIdx, fret) => {
    if (selected || !question || question.kind !== 'gtr-find') return;
    const isCorrect = question.isCorrect(sIdx, fret);
    setTapped({ string: sIdx, fret, isCorrect });
    setSelected({ isCorrect });
    playGuitar(freqAtPos(sIdx, fret));
    advanceAfter(isCorrect);
  };

  function advanceAfter(isCorrect) {
    if (isCorrect) {
      setScore(s => s + 1);
      setStreak(s => { const ns = s + 1; setBestStreak(b => Math.max(b, ns)); return ns; });
    } else setStreak(0);

    setTimeout(() => {
      const isChainMode = mode === 'chain' || mode === 'gtr-walk';
      if (isChainMode && question.kind === 'chain') {
        const updated = {
          ...chainState,
          position: chainState.position + 1,
          answers: [...chainState.answers, { correct: question.correct, userCorrect: isCorrect }]
        };
        if (qIndex + 1 >= TOTAL) { setScreen('results'); return; }
        if (updated.position >= CHAIN_LEN) {
          setQIndex(i => i + 1); setSelected(null); setTapped(null);
          setQuestion(startChain(mode === 'gtr-walk'));
        } else {
          setChainState(updated); setQIndex(i => i + 1);
          setSelected(null); setTapped(null);
          setQuestion(chainQuestion(updated));
        }
      } else {
        if (qIndex + 1 >= TOTAL) {
          if (isMicMode(mode)) stopMic();
          setScreen('results');
        } else {
          setQIndex(i => i + 1); setSelected(null); setTapped(null);
          setQuestion(genQuestion(mode));
        }
      }
    }, 1700);
  }

  // ═══ Renderers ═══

  // Selector de sonido reutilizable para piano y guitarra
  const SoundSelector = ({ presets, value, onChange, status }) => {
    const current = presets[value] || presets[Object.keys(presets)[0]];
    let statusEl = null;
    if (status === 'loading') {
      statusEl = <div className="mn-sound-status loading">⏳ Cargando muestras de audio…</div>;
    } else if (status === 'loaded') {
      statusEl = <div className="mn-sound-status loaded">✓ Sonido real (samples)</div>;
    } else if (status === 'failed') {
      statusEl = <div className="mn-sound-status failed">⚠ Samples no disponibles · usando síntesis local</div>;
    }
    // status === 'synth' no muestra nada (es lo esperado para presets sin samples)
    return (
      <div className="mn-sound-selector">
        <div className="mn-sound-label">Sonido</div>
        <div className="mn-sound-pills">
          {Object.entries(presets).map(([key, preset]) => (
            <button
              key={key}
              className={value === key ? 'active' : ''}
              onClick={() => onChange(key)}
            >
              {preset.name}
            </button>
          ))}
        </div>
        {current?.desc && <div className="mn-sound-desc">{current.desc}</div>}
        {statusEl}
      </div>
    );
  };

  const Piano = () => (
    <>
      <SoundSelector
        presets={PIANO_PRESETS}
        value={pianoSound}
        onChange={setPianoSound}
        status={pianoStatus}
      />
      <div className="mn-acc-toggle">
        <button className={!showFlats ? 'active' : ''} onClick={() => setShowFlats(false)}>♯ Sostenidos</button>
        <button className={showFlats ? 'active' : ''} onClick={() => setShowFlats(true)}>♭ Bemoles</button>
      </div>
      <div className="mn-piano" key={`piano-${showFlats ? 'b' : 's'}-${notation}`}>
        {NATURALS.map(n => (
          <button key={n.es} className={`mn-key-white ${flashKey === n.es ? 'flash' : ''}`} onClick={() => playPiano(n.freq, n.es)}>
            <span className="mn-ke-es">{notation === 'es' ? n.es : n.en}</span>
            <span className="mn-ke-en">{notation === 'es' ? n.en : n.es}</span>
          </button>
        ))}
        {ACCIDENTALS.map(n => {
          const label = showFlats
            ? (notation === 'es' ? n.esB : n.enB)
            : (notation === 'es' ? n.es  : n.en);
          return (
            <button key={n.es} className={`mn-key-black ${flashKey === n.es ? 'flash' : ''}`}
                    style={{ left: `${BLACK_POS[n.es]}%` }}
                    onClick={() => playPiano(n.freq, n.es)}>
              <span className="mn-bk-es mn-fade-label">{label}</span>
            </button>
          );
        })}
      </div>
      <div className="mn-hint">Toca cualquier tecla — cambia ♯/♭ arriba</div>
    </>
  );

  const Fretboard = ({ showLabels = false, highlightPos = null, markedPositions = [], onCellClick = null, singleString = null, useFlat = false }) => {
    // Orden visual: Mi GRAVE arriba (cuerda 6ª), Mi AGUDO abajo (cuerda 1ª).
    // Es la perspectiva del guitarrista mirando su mástil mientras toca,
    // y coincide con cómo se muestra el diapasón en la mayoría de manuales.
    const stringIndices = singleString != null ? [singleString] : [5, 4, 3, 2, 1, 0];
    const handleCellTap = (e, sIdx, fret) => {
      if (!onCellClick) return;
      const el = e.currentTarget;
      el.classList.remove('tap-flash');
      // eslint-disable-next-line no-unused-expressions
      el.offsetWidth;
      el.classList.add('tap-flash');
      setTimeout(() => el.classList.remove('tap-flash'), 500);
      onCellClick(sIdx, fret);
    };
    return (
      <div className="mn-fb-wrap">
        <div className="mn-fb" style={{ gridTemplateRows: `repeat(${stringIndices.length}, 30px)` }}>
          {stringIndices.map((sIdx) => (
            <React.Fragment key={`row-${sIdx}`}>
              <div className="mn-fb-label">{noteLabel(noteAtPos(sIdx, 0), notation)}</div>
              {Array.from({ length: FRET_COUNT }, (_, fret) => {
                const isHi = highlightPos && highlightPos.string === sIdx && highlightPos.fret === fret;
                const mark = markedPositions.find(m => m.string === sIdx && m.fret === fret);
                const cls = `mn-fb-cell mn-fb-row-${TUNING[sIdx].num} fret-${fret} ${onCellClick ? 'clickable' : ''}`;
                let inner = null;
                if (mark) inner = <div className={`mn-fb-pos ${mark.type}`}>{mark.label || ''}</div>;
                else if (isHi) inner = <div className="mn-fb-pos highlight">?</div>;
                else if (showLabels) inner = <div className="mn-fb-pos">{noteLabel(noteAtPos(sIdx, fret), notation, useFlat)}</div>;
                return (
                  <div
                    key={`c-${sIdx}-${fret}`}
                    className={cls}
                    onClick={onCellClick ? (e) => handleCellTap(e, sIdx, fret) : undefined}
                  >
                    {inner}
                  </div>
                );
              })}
            </React.Fragment>
          ))}
          {/* Inlays (puntos de los trastes) — posicionados ABSOLUTAMENTE
              encima de la rejilla, así no desplazan ninguna celda */}
          {singleString == null && SINGLE_DOTS.map(f => (
            <div key={`inlay-${f}`} className="mn-fb-inlay" style={{ left: `calc(34px + ${f} * 38px + 19px)` }} />
          ))}
          {singleString == null && (
            <>
              <div className="mn-fb-inlay dbl-top" style={{ left: `calc(34px + ${DOUBLE_DOT} * 38px + 19px)` }} />
              <div className="mn-fb-inlay dbl-bot" style={{ left: `calc(34px + ${DOUBLE_DOT} * 38px + 19px)` }} />
            </>
          )}
        </div>
        <div className="mn-fb-numbers">
          <div></div>
          {Array.from({ length: FRET_COUNT }, (_, f) => (
            <div key={f} className={SINGLE_DOTS.includes(f) || f === DOUBLE_DOT ? 'marked' : ''}>{f}</div>
          ))}
        </div>
      </div>
    );
  };

  const ReferenceFretboard = () => (
    <>
      <SoundSelector
        presets={GUITAR_PRESETS}
        value={guitarSound}
        onChange={setGuitarSound}
        status={guitarStatus}
      />
      <div className="mn-acc-toggle">
        <button className={!showFlats ? 'active' : ''} onClick={() => setShowFlats(false)}>♯ Sostenidos</button>
        <button className={showFlats ? 'active' : ''} onClick={() => setShowFlats(true)}>♭ Bemoles</button>
      </div>
      <Fretboard showLabels useFlat={showFlats} onCellClick={(s, f) => playGuitar(freqAtPos(s, f))} />
      <div className="mn-hint">Afinación estándar · toca cualquier traste</div>
    </>
  );

  const renderStart = () => (
    <div className="mn-fade-in">
      <h1 className="mn-title">Do <span className="gold">·</span> Re <span className="gold">·</span> Mi</h1>
      <p className="mn-subtitle">Piano · Guitarra real · Micrófono</p>

      <div className="mn-not-toggle">
        <span className="mn-not-toggle-label"><Globe size={12} /> Notación</span>
        <div className="mn-not-pill">
          <button className={notation === 'es' ? 'active' : ''} onClick={() => setNotation('es')}>Español</button>
          <button className={notation === 'en' ? 'active' : ''} onClick={() => setNotation('en')}>English</button>
        </div>
      </div>

      <div className="mn-card">
        <div className="mn-tabs">
          <button className={`mn-tab ${refTab === 'piano' ? 'active' : ''}`} onClick={() => setRefTab('piano')}>
            <Music size={12} /> Piano
          </button>
          <button className={`mn-tab ${refTab === 'guitar' ? 'active' : ''}`} onClick={() => setRefTab('guitar')}>
            <Guitar size={12} /> Guitarra
          </button>
        </div>
        {refTab === 'piano' ? <Piano /> : <ReferenceFretboard />}
        <button className="mn-btn-secondary" onClick={refTab === 'piano' ? playScale : playStrings} style={{ marginTop: 14 }}>
          <Volume2 size={14} /> {refTab === 'piano' ? 'Escuchar las 12 notas' : 'Escuchar las 6 cuerdas'}
        </button>
      </div>

      <div className="mn-section">Naturales</div>
      <div className="mn-modes">
        <button className="mn-mode-btn" onClick={() => startGame('nat-es-en')}>
          <div className="mn-mode-icon"><Music size={18} /></div>
          <div className="mn-mode-text"><div className="mn-mode-name">Español → Inglés</div><div className="mn-mode-desc">Te muestro Do, eliges C</div></div>
        </button>
        <button className="mn-mode-btn" onClick={() => startGame('nat-en-es')}>
          <div className="mn-mode-icon"><Music size={18} /></div>
          <div className="mn-mode-text"><div className="mn-mode-name">Inglés → Español</div><div className="mn-mode-desc">Te muestro C, eliges Do</div></div>
        </button>
        <button className="mn-mode-btn" onClick={() => startGame('nat-listen')}>
          <div className="mn-mode-icon"><Volume2 size={18} /></div>
          <div className="mn-mode-text"><div className="mn-mode-name">Auditivo</div><div className="mn-mode-desc">Escucha y nombra la nota</div></div>
        </button>
      </div>

      <div className="mn-section">Sostenidos &amp; Bemoles</div>
      <div className="mn-modes">
        <button className="mn-mode-btn" onClick={() => startGame('chrom')}>
          <div className="mn-mode-icon"><Layers size={18} /></div>
          <div className="mn-mode-text"><div className="mn-mode-name">Cromáticas</div><div className="mn-mode-desc">Do# ↔ C#, Mib ↔ Eb</div></div>
        </button>
        <button className="mn-mode-btn" onClick={() => startGame('enharm')}>
          <div className="mn-mode-icon"><ArrowRight size={18} /></div>
          <div className="mn-mode-text"><div className="mn-mode-name">Enarmónicos</div><div className="mn-mode-desc">Do# = Reb (mismo sonido)</div></div>
        </button>
        <button className="mn-mode-btn" onClick={() => startGame('chrom-listen')}>
          <div className="mn-mode-icon"><Volume2 size={18} /></div>
          <div className="mn-mode-text"><div className="mn-mode-name">Auditivo cromático</div><div className="mn-mode-desc">Identifica las 12 notas de oído</div></div>
        </button>
      </div>

      <div className="mn-section">Secuencias</div>
      <div className="mn-modes">
        <button className="mn-mode-btn" onClick={() => startGame('next')}>
          <div className="mn-mode-icon"><ChevronUp size={18} /></div>
          <div className="mn-mode-text"><div className="mn-mode-name">¿Cuál sigue?</div><div className="mn-mode-desc">Una nota arriba o abajo</div></div>
        </button>
        <button className="mn-mode-btn" onClick={() => startGame('chain')}>
          <div className="mn-mode-icon"><Sparkles size={18} /></div>
          <div className="mn-mode-text"><div className="mn-mode-name">Cadena de 5</div><div className="mn-mode-desc">Recita 5 notas desde cualquier punto</div></div>
        </button>
      </div>

      <div className="mn-section">Guitarra · pulsando</div>
      <div className="mn-modes">
        <button className="mn-mode-btn" onClick={() => startGame('gtr-open')}>
          <div className="mn-mode-icon"><Guitar size={18} /></div>
          <div className="mn-mode-text"><div className="mn-mode-name">Cuerdas al aire</div><div className="mn-mode-desc">Identifica la nota de cada cuerda</div></div>
        </button>
        <button className="mn-mode-btn" onClick={() => startGame('gtr-fret')}>
          <div className="mn-mode-icon"><Guitar size={18} /></div>
          <div className="mn-mode-text"><div className="mn-mode-name">Nota en el traste</div><div className="mn-mode-desc">Marco una posición, dame el nombre</div></div>
        </button>
        <button className="mn-mode-btn" onClick={() => startGame('gtr-find')}>
          <div className="mn-mode-icon"><Search size={18} /></div>
          <div className="mn-mode-text"><div className="mn-mode-name">Encuentra la nota</div><div className="mn-mode-desc">Te doy una nota, pulsa el traste correcto</div></div>
        </button>
        <button className="mn-mode-btn" onClick={() => startGame('gtr-walk')}>
          <div className="mn-mode-icon"><ArrowRight size={18} /></div>
          <div className="mn-mode-text"><div className="mn-mode-name">Recorrido por la cuerda</div><div className="mn-mode-desc">Cadena de notas a lo largo del mástil</div></div>
        </button>
      </div>

      <div className="mn-section">Guitarra real · con micrófono</div>
      <div className="mn-modes">
        <button className="mn-mode-btn mic" onClick={() => startGame('gtr-mic-play')}>
          <div className="mn-mode-icon"><Mic size={18} /></div>
          <div className="mn-mode-text"><div className="mn-mode-name">Toca la nota</div><div className="mn-mode-desc">Te digo "Sol", lo tocas en cualquier cuerda</div></div>
        </button>
        <button className="mn-mode-btn mic" onClick={() => startGame('gtr-mic-pos')}>
          <div className="mn-mode-icon"><Mic size={18} /></div>
          <div className="mn-mode-text"><div className="mn-mode-name">Posición exacta</div><div className="mn-mode-desc">Cuerda y traste concretos · debe sonar la octava correcta</div></div>
        </button>
        <div className="mn-tip">
          <Headphones size={14} />
          <span>Para mejor detección: guitarra afinada, ambiente silencioso y, si puedes, usa auriculares.</span>
        </div>
      </div>

      <div className="mn-section">Examen</div>
      <div className="mn-modes">
        <button className="mn-mode-btn master" onClick={() => startGame('master')}>
          <div className="mn-mode-icon"><Trophy size={18} /></div>
          <div className="mn-mode-text"><div className="mn-mode-name">Maestro Universal</div><div className="mn-mode-desc">Todos los modos mezclados al azar</div></div>
        </button>
      </div>
    </div>
  );

  const renderChainTrack = () => {
    if (!chainState) return null;
    const slots = [];
    for (let i = 0; i < CHAIN_LEN; i++) {
      const ans = chainState.answers[i];
      let cls = 'mn-chain-slot', txt = '';
      if (ans) { cls += ans.userCorrect ? ' filled' : ' error'; txt = noteLabel(ans.correct, notation, chainState.useFlat); }
      else if (i === chainState.position) { cls += ' current'; txt = '?'; }
      slots.push(<div key={i} className={cls}>{txt}</div>);
    }
    return (
      <div className="mn-chain-track">
        <div className="mn-chain-slot start">{noteLabel(chainState.start, notation, chainState.useFlat)}</div>
        {slots}
      </div>
    );
  };

  const renderGuitarChainFretboard = () => {
    if (!chainState) return null;
    const step = chainState.dir === 'asc' ? 1 : -1;
    const currentFret = chainState.startFret + step * (chainState.position + 1);
    const marks = [];
    marks.push({
      string: chainState.string, fret: chainState.startFret, type: 'start',
      label: noteLabel(chainState.start, notation, chainState.useFlat)
    });
    chainState.answers.forEach((ans, i) => {
      const fret = chainState.startFret + step * (i + 1);
      marks.push({
        string: chainState.string, fret,
        type: ans.userCorrect ? 'correct' : 'wrong',
        label: noteLabel(ans.correct, notation, chainState.useFlat),
      });
    });
    return (
      <Fretboard
        singleString={chainState.string}
        highlightPos={{ string: chainState.string, fret: currentFret }}
        markedPositions={marks}
      />
    );
  };

  const renderMicPanel = () => {
    // Modo manual: el usuario confirma él mismo
    if (manualMode) {
      const handleManualOk = () => {
        if (selected) return;
        setSelected({ isCorrect: true, manual: true });
        advanceAfter(true);
      };
      const handleManualFail = () => {
        if (selected) return;
        setSelected({ isCorrect: false, manual: true });
        advanceAfter(false);
      };
      return (
        <div className="mn-manual-panel">
          <p className="mn-manual-hint">
            Toca la nota en tu guitarra y luego dime si ha salido bien
          </p>
          <div className="mn-manual-buttons">
            <button className="mn-manual-btn ok" onClick={handleManualOk} disabled={!!selected}>
              ✓ Lo he tocado
            </button>
            <button className="mn-manual-btn fail" onClick={handleManualFail} disabled={!!selected}>
              ✗ Otra vez
            </button>
          </div>
          <div className="mn-mic-controls" style={{ marginTop: 10 }}>
            {question?.refFreq && (
              <button className="mn-mic-btn" onClick={() => playGuitar(question.refFreq)}>
                <Volume2 size={12} /> Oír referencia
              </button>
            )}
          </div>
        </div>
      );
    }

    if (micState === 'denied' || micState === 'error' || micState === 'unsupported') {
      return (
        <div className="mn-mic-panel">
          <div className="mn-mic-error">
            <AlertCircle size={18} />
            <div>
              <strong>Micrófono no disponible.</strong><br />
              {micErrorMsg}
            </div>
          </div>
          <div className="mn-mic-controls">
            <button className="mn-mic-btn" onClick={startMic}>
              <Mic size={12} /> Reintentar
            </button>
            <button className="mn-mic-btn" onClick={() => setManualMode(true)}>
              <Guitar size={12} /> Modo manual
            </button>
            <button className="mn-mic-btn" onClick={skipMicQuestion}>Saltar</button>
          </div>
        </div>
      );
    }

    const isListening = micState === 'listening';
    const isRequesting = micState === 'requesting';
    const target = targetRef.current;
    let isMatching = false;
    if (detectedNote && target) {
      if (target.type === 'class') {
        isMatching = detectedNote.noteIdx === target.noteIdx && Math.abs(detectedNote.cents) <= MIC_TOLERANCE_CENTS;
      } else {
        isMatching = detectedNote.midi === target.midi && Math.abs(detectedNote.cents) <= MIC_TOLERANCE_CENTS;
      }
    }
    const cents = detectedNote?.cents ?? 0;
    const needlePct = 50 + Math.max(-50, Math.min(50, cents));
    const detectedLabel = detectedNote
      ? noteLabel(CHROMATIC[detectedNote.noteIdx], notation, false) + (detectedNote.octave != null ? detectedNote.octave : '')
      : '—';

    return (
      <div className="mn-mic-panel">
        <div className="mn-mic-status">
          <div className={`mn-mic-dot ${detectedNote ? '' : 'silent'}`}></div>
          {isRequesting && 'Solicitando permiso…'}
          {isListening && (detectedNote ? 'Escuchando…' : 'En silencio')}
        </div>
        {isListening && (
          <>
            <div className="mn-detected-row">
              <div className={`mn-detected-note ${isMatching ? 'match' : ''} ${!detectedNote ? 'silent' : ''}`}>
                {detectedLabel}
              </div>
              <div className="mn-detected-cents">
                {detectedNote ? `${cents > 0 ? '+' : ''}${cents} cents` : ''}
              </div>
            </div>
            <div className="mn-cents-meter">
              {detectedNote && (
                <div className={`mn-cents-needle ${isMatching ? 'match' : ''}`} style={{ left: `${needlePct}%` }} />
              )}
            </div>
            <div className="mn-cents-labels">
              <span>−50¢</span><span>0</span><span>+50¢</span>
            </div>
          </>
        )}
        <div className="mn-mic-controls">
          {question?.refFreq && (
            <button className="mn-mic-btn" onClick={() => playGuitar(question.refFreq)}>
              <Volume2 size={12} /> Oír referencia
            </button>
          )}
          <button className="mn-mic-btn" onClick={skipMicQuestion}>Saltar</button>
        </div>
      </div>
    );
  };

  const renderMicPermission = () => {
    const isError = micState === 'denied' || micState === 'error' || micState === 'unsupported';
    const isRequesting = micState === 'requesting';
    const buttonLabel = isError ? 'Reintentar permiso' : 'Permitir micrófono';
    // Detectamos si estamos dentro de un iframe (típico en Claude.ai artifacts)
    const inIframe = typeof window !== 'undefined' && window.self !== window.top;

    return (
      <div className="mn-fade-in">
        <div className="mn-playing-header">
          <button className="mn-exit-btn" onClick={exitToMenu}>
            <X size={14} /> Volver
          </button>
          <div className="mn-mode-tag">{modeLabel(mode)}</div>
          <div style={{ width: 70 }}></div>
        </div>

        <div className="mn-card mn-mic-perm">
          <div className="mn-mic-big-icon">
            <Mic size={48} />
          </div>
          <h2><span className="gold">Permiso</span> de micrófono</h2>
          <p className="mn-mic-explain">
            Para escuchar tu guitarra y verificar las notas, la app necesita acceso al micrófono.
          </p>
          <p className="mn-mic-explain-sm">
            El audio se procesa <strong>solo en tu dispositivo</strong> — no se graba ni se envía a ningún servidor.
          </p>

          {inIframe && !isError && (
            <div className="mn-mic-warn" style={{ marginTop: 14 }}>
              <AlertCircle size={18} />
              <div>
                <strong>Aviso:</strong> esta app se está ejecutando dentro de un iframe (probablemente un artifact de Claude.ai).
                Por seguridad, los navegadores bloquean el micrófono en iframes que no tienen permiso explícito,
                así que es muy probable que el botón de abajo falle.
              </div>
            </div>
          )}

          {isError && (
            <div className="mn-mic-error" style={{ marginTop: 16, textAlign: 'left' }}>
              <AlertCircle size={18} />
              <div>
                <strong>
                  {micState === 'denied' ? 'Acceso al micrófono bloqueado' :
                   micState === 'unsupported' ? 'Navegador no compatible' :
                   'Error de micrófono'}
                </strong>
                <div style={{ marginTop: 6 }}>{micErrorMsg}</div>
                {inIframe && micState === 'denied' && (
                  <div style={{ marginTop: 10, fontSize: 13, opacity: 0.9, lineHeight: 1.5 }}>
                    <strong style={{ color: '#f3d99a' }}>Causa más probable:</strong> estás dentro de un artifact de Claude.ai.
                    Los iframes no reciben permisos de mic por defecto y el navegador bloquea la petición sin preguntarte.
                    <br /><br />
                    <strong style={{ color: '#f3d99a' }}>Para usar el mic de verdad:</strong>
                    <ul style={{ paddingLeft: 18, marginTop: 6 }}>
                      <li>Copia el código a CodeSandbox / StackBlitz / un proyecto Vite local</li>
                      <li>Despliégalo en Vercel o Netlify y ábrelo desde tu móvil como una webapp normal</li>
                    </ul>
                  </div>
                )}
                {!inIframe && micState === 'denied' && (
                  <div style={{ marginTop: 10, fontSize: 13, opacity: 0.9, lineHeight: 1.5 }}>
                    En <strong>Chrome móvil</strong>: toca el icono 🔒 junto a la URL → Permisos → Micrófono → Permitir.<br />
                    En <strong>Safari iOS</strong>: Ajustes → Safari → Cámara y micrófono.
                  </div>
                )}
              </div>
            </div>
          )}

          <button
            className="mn-btn-primary"
            onClick={grantMicAndStart}
            disabled={isRequesting}
            style={{ marginTop: 18 }}
          >
            {isRequesting ? (
              <>Solicitando permiso…</>
            ) : (
              <><Mic size={18} /> {buttonLabel}</>
            )}
          </button>

          <div className="mn-or-divider"><span>o</span></div>

          <button className="mn-btn-secondary" onClick={startManualMode} style={{ marginTop: 0 }}>
            <Guitar size={14} /> Continuar en modo manual (sin mic)
          </button>
          <p className="mn-mic-explain-sm" style={{ marginTop: 8 }}>
            Te diré la nota, la tocas en tu guitarra, y tú confirmas si lo has hecho bien.
          </p>

          <div className="mn-tip" style={{ marginTop: 14, textAlign: 'left' }}>
            <Headphones size={14} />
            <span>
              <strong>Tip:</strong> si el mic funciona, usa auriculares para que no escuche su propio sonido.
            </span>
          </div>
        </div>
      </div>
    );
  };

  const renderPlaying = () => {
    if (!question) return null;
    const isListen = question.kind === 'listen';
    const isGtrSimple = question.kind === 'gtr-open' || question.kind === 'gtr-fret';
    const isGtrFind = question.kind === 'gtr-find';
    const isChain = question.kind === 'chain';
    const isGuitarChain = isChain && question.chain.isGuitar;
    const isMicPlay = question.kind === 'gtr-mic-play';
    const isMicPos = question.kind === 'gtr-mic-pos';
    const isMicQ = isMicPlay || isMicPos;

    let findMarks = [];
    if (isGtrFind && tapped) {
      if (tapped.isCorrect) {
        findMarks.push({ string: tapped.string, fret: tapped.fret, type: 'correct',
          label: noteLabel(question.target, notation, question.useFlat) });
      } else {
        findMarks.push({ string: tapped.string, fret: tapped.fret, type: 'wrong', label: '✕' });
        for (let f = 0; f < FRET_COUNT; f++) {
          if (noteAtPos(question.string, f).idx === question.target.idx) {
            findMarks.push({ string: question.string, fret: f, type: 'reveal',
              label: noteLabel(question.target, notation, question.useFlat) });
            break;
          }
        }
      }
    }

    return (
      <div className="mn-fade-in">
        <div className="mn-playing-header">
          <button className="mn-exit-btn" onClick={exitToMenu}>
            <X size={14} /> Salir
          </button>
          <div className="mn-mode-tag">{modeLabel(mode)}</div>
          <div style={{ width: 70 }}></div>
        </div>

        <div className="mn-progress">
          <div className="mn-progress-fill" style={{ width: `${(qIndex / TOTAL) * 100}%` }} />
        </div>
        <div className="mn-hud">
          <div className="mn-hud-cell">
            <div className="mn-hud-label">Pregunta</div>
            <div className="mn-hud-value">{qIndex + 1}<span style={{ opacity: 0.4, fontSize: '0.7em' }}>/{TOTAL}</span></div>
          </div>
          <div className="mn-hud-cell">
            <div className="mn-hud-label">Aciertos</div>
            <div className="mn-hud-value"><Trophy size={16} color="#c9a961" />{score}</div>
          </div>
          <div className="mn-hud-cell">
            <div className="mn-hud-label">Racha</div>
            <div className="mn-hud-value"><Flame size={16} color={streak >= 3 ? '#ff8c42' : '#c9a961'} />{streak}</div>
          </div>
        </div>

        <div className="mn-question" key={qIndex}>
          <div className="mn-prompt">{question.prompt}</div>

          {isListen && (
            <button className="mn-listen-btn" onClick={() => playPiano(question.note.freq)}>
              <Volume2 size={20} /> Reproducir
            </button>
          )}

          {isGtrSimple && (
            <>
              <Fretboard highlightPos={{ string: question.string, fret: question.fret }} />
              <button className="mn-listen-btn" onClick={() => playGuitar(question.freq)} style={{ padding: '10px 18px', fontSize: 14 }}>
                <Volume2 size={16} /> Reproducir
              </button>
            </>
          )}

          {isGtrFind && (
            <>
              <div className="mn-target-display">{noteLabel(question.target, notation, question.useFlat)}</div>
              <Fretboard
                singleString={question.string}
                onCellClick={!selected ? handleFretTap : null}
                markedPositions={findMarks}
              />
            </>
          )}

          {isMicPlay && (
            <div className="mn-target-display">
              {noteLabel(question.target, notation, question.useFlat)}
            </div>
          )}

          {isMicPos && (
            <>
              <div className="mn-target-display" style={{ fontSize: 'clamp(28px,7vw,40px)' }}>
                {noteLabel(question.note, notation, question.useFlat)}
              </div>
              <Fretboard
                singleString={question.string}
                highlightPos={{ string: question.string, fret: question.fret }}
              />
            </>
          )}

          {isChain && !isGuitarChain && renderChainTrack()}
          {isGuitarChain && renderGuitarChainFretboard()}

          {!isListen && !isGtrSimple && !isGtrFind && !isChain && !isMicQ && (
            <div className="mn-note-display">{question.display}</div>
          )}

          {isMicQ && renderMicPanel()}

          {question.meta && <div className="mn-question-meta">{question.meta}</div>}
        </div>

        {!isGtrFind && !isMicQ && (
          <div className="mn-options">
            {question.options.map((opt, i) => {
              const label = question.labelOpt(opt);
              const isCorrectOpt = question.isCorrect(opt);
              const isSelectedOpt = selected && selected.option && selected.option.idx === opt.idx;
              let cls = 'mn-option';
              if (selected && selected.option) {
                if (isSelectedOpt && selected.isCorrect) cls += ' correct';
                else if (isSelectedOpt && !selected.isCorrect) cls += ' wrong';
                else if (!selected.isCorrect && isCorrectOpt) cls += ' reveal';
              }
              return (
                <button key={i} className={cls} onClick={() => handleAnswer(opt)} disabled={!!selected}>
                  {label}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const modeLabel = (m) => ({
    'nat-es-en':'Español → Inglés','nat-en-es':'Inglés → Español','nat-listen':'Auditivo',
    'chrom':'Cromáticas','enharm':'Enarmónicos','chrom-listen':'Auditivo cromático',
    'next':'¿Cuál sigue?','chain':'Cadena de 5',
    'gtr-open':'Cuerdas al aire','gtr-fret':'Nota en traste','gtr-find':'Encuentra la nota','gtr-walk':'Recorrido',
    'gtr-mic-play':'Toca la nota (mic)','gtr-mic-pos':'Posición exacta (mic)',
    'master':'Maestro Universal'
  }[m] || m);

  const renderResults = () => {
    const pct = Math.round((score / TOTAL) * 100);
    let title, msg;
    if (pct === 100) { title = '¡Maestro!'; msg = 'Una interpretación impecable. Bravissimo.'; }
    else if (pct >= 80) { title = 'Virtuoso'; msg = 'Casi perfecto. Se nota el oído fino.'; }
    else if (pct >= 60) { title = 'En afinación'; msg = 'Buen ritmo. Sigue practicando.'; }
    else if (pct >= 40) { title = 'Calentando'; msg = 'Vas tomando el tempo. ¡Otra vuelta!'; }
    else { title = 'Primer ensayo'; msg = 'Toda gran sinfonía empieza por una nota.'; }
    return (
      <div className="mn-fade-in">
        <div className="mn-playing-header">
          <button className="mn-exit-btn" onClick={exitToMenu}>
            <X size={14} /> Salir
          </button>
          <div className="mn-mode-tag">Resultados</div>
          <div style={{ width: 70 }}></div>
        </div>
        <h1 className="mn-title"><span className="gold">{title}</span></h1>
        <div className="mn-card" style={{ padding: '22px 18px' }}>
          <div className="mn-result-score">
            <span className="mn-result-big">{score}</span>
            <span className="mn-result-of"> / {TOTAL}</span>
          </div>
          <div className="mn-result-msg">"{msg}"</div>
          <div className="mn-hud" style={{ marginBottom: 0 }}>
            <div className="mn-hud-cell">
              <div className="mn-hud-label">Precisión</div>
              <div className="mn-hud-value">{pct}<span style={{ fontSize: '0.6em', opacity: 0.6 }}>%</span></div>
            </div>
            <div className="mn-hud-cell">
              <div className="mn-hud-label">Mejor racha</div>
              <div className="mn-hud-value"><Flame size={16} color="#ff8c42" />{bestStreak}</div>
            </div>
            <div className="mn-hud-cell">
              <div className="mn-hud-label">Modo</div>
              <div className="mn-hud-value" style={{ fontSize: 12, fontStyle: 'italic' }}>{modeLabel(mode)}</div>
            </div>
          </div>
        </div>
        <button className="mn-btn-primary" onClick={() => startGame(mode)}>
          <Play size={18} /> Otra ronda
        </button>
        <button className="mn-btn-secondary" onClick={exitToMenu}>
          <RotateCcw size={14} /> Cambiar de modo
        </button>
      </div>
    );
  };

  return (
    <>
      <style>{STYLES}</style>
      <div className="mn-root">
        <div className="mn-staff" />
        <div className="mn-grain" />
        <div className="mn-clef" aria-hidden="true">𝄞</div>
        <div className="mn-container">
          {screen === 'start' && renderStart()}
          {screen === 'mic-permission' && renderMicPermission()}
          {screen === 'playing' && renderPlaying()}
          {screen === 'results' && renderResults()}
        </div>
      </div>
    </>
  );
}
