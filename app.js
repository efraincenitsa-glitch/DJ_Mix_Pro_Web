'use strict';

const $ = (id) => document.getElementById(id);
const fmt = (seconds) => {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const m = Math.floor(seconds / 60).toString().padStart(2, '0');
  const s = Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
};

let audioCtx;
let masterInput, dryGain, masterGain, mediaDest, masterAnalyser;
let echoDelay, echoFeedback, echoWet;
let reverbConvolver, reverbWet;
let flangerDelay, flangerWet, flangerOsc, flangerDepth;
let bitCrusher, bitWet;
let stutterGain, stutterWet;
let recorder, recordedChunks = [];
const fxState = { echo:false, reverb:false, flanger:false, bitcrush:false, stutter:false };
let lastAutomixPair = '';
let deferredInstallPrompt = null;

function setupAudio(){
  if (audioCtx) return;
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  masterInput = audioCtx.createGain();
  dryGain = audioCtx.createGain();
  masterGain = audioCtx.createGain();
  mediaDest = audioCtx.createMediaStreamDestination();
  masterAnalyser = audioCtx.createAnalyser();
  masterAnalyser.fftSize = 512;

  masterInput.connect(dryGain).connect(masterGain);

  echoDelay = audioCtx.createDelay(1.2);
  echoDelay.delayTime.value = 0.28;
  echoFeedback = audioCtx.createGain();
  echoFeedback.gain.value = 0.32;
  echoWet = audioCtx.createGain();
  echoWet.gain.value = 0;
  masterInput.connect(echoDelay).connect(echoFeedback).connect(echoDelay);
  echoDelay.connect(echoWet).connect(masterGain);

  reverbConvolver = audioCtx.createConvolver();
  reverbConvolver.buffer = makeImpulse(2.6, 2.3);
  reverbWet = audioCtx.createGain();
  reverbWet.gain.value = 0;
  masterInput.connect(reverbConvolver).connect(reverbWet).connect(masterGain);

  flangerDelay = audioCtx.createDelay(0.02);
  flangerDelay.delayTime.value = 0.004;
  flangerWet = audioCtx.createGain();
  flangerWet.gain.value = 0;
  flangerOsc = audioCtx.createOscillator();
  flangerOsc.frequency.value = 0.22;
  flangerDepth = audioCtx.createGain();
  flangerDepth.gain.value = 0.0035;
  flangerOsc.connect(flangerDepth).connect(flangerDelay.delayTime);
  flangerOsc.start();
  masterInput.connect(flangerDelay).connect(flangerWet).connect(masterGain);

  bitCrusher = audioCtx.createScriptProcessor(1024, 2, 2);
  bitCrusher.bits = 5;
  bitCrusher.normfreq = 0.18;
  bitCrusher.onaudioprocess = crushProcess;
  bitWet = audioCtx.createGain();
  bitWet.gain.value = 0;
  masterInput.connect(bitCrusher).connect(bitWet).connect(masterGain);

  stutterGain = audioCtx.createGain();
  stutterWet = audioCtx.createGain();
  stutterWet.gain.value = 0;
  masterInput.connect(stutterGain).connect(stutterWet).connect(masterGain);

  masterGain.connect(masterAnalyser);
  masterAnalyser.connect(audioCtx.destination);
  masterGain.connect(mediaDest);
  $('masterVolume').addEventListener('input', e => masterGain.gain.value = Number(e.target.value));
  $('fxAmount').addEventListener('input', updateFxLevels);
}

function makeImpulse(duration, decay){
  const rate = audioCtx.sampleRate;
  const length = rate * duration;
  const impulse = audioCtx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch++){
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
  }
  return impulse;
}

function crushProcess(e){
  const amount = Number($('fxAmount').value);
  const bits = Math.max(3, Math.round(9 - amount * 6));
  const step = Math.pow(0.5, bits);
  const normfreq = 0.05 + amount * 0.38;
  for (let ch = 0; ch < e.inputBuffer.numberOfChannels; ch++){
    const input = e.inputBuffer.getChannelData(ch);
    const output = e.outputBuffer.getChannelData(ch);
    let phaser = 0, last = 0;
    for (let i = 0; i < input.length; i++){
      phaser += normfreq;
      if (phaser >= 1.0){ phaser -= 1.0; last = step * Math.floor(input[i] / step + 0.5); }
      output[i] = last;
    }
  }
}

class Deck{
  constructor(letter){
    this.letter = letter;
    this.buffer = null;
    this.source = null;
    this.fileName = '';
    this.offset = 0;
    this.startedAt = 0;
    this.cue = 0;
    this.isPlaying = false;
    this.isDragging = false;
    this.autoFading = false;
    this.title = $(`title${letter}`);
    this.wave = $(`wave${letter}`);
    this.wctx = this.wave.getContext('2d');
    this.seek = $(`seek${letter}`);
    this.elapsed = $(`elapsed${letter}`);
    this.duration = $(`duration${letter}`);
    this.platter = $(`platter${letter}`);
    this.playBtn = $(`play${letter}`);
    this.analyser = null;
    this.output = null;
    this.channelGain = null;
  }
  initNodes(){
    setupAudio();
    if (this.output) return;
    this.volume = audioCtx.createGain();
    this.gain = audioCtx.createGain();
    this.low = audioCtx.createBiquadFilter(); this.low.type='lowshelf'; this.low.frequency.value=320;
    this.mid = audioCtx.createBiquadFilter(); this.mid.type='peaking'; this.mid.frequency.value=1200; this.mid.Q.value=0.9;
    this.high = audioCtx.createBiquadFilter(); this.high.type='highshelf'; this.high.frequency.value=3200;
    this.filter = audioCtx.createBiquadFilter(); this.filter.type='allpass';
    this.pan = audioCtx.createStereoPanner();
    this.analyser = audioCtx.createAnalyser(); this.analyser.fftSize=512;
    this.channelGain = audioCtx.createGain();
    this.output = this.volume;
    this.volume.connect(this.gain).connect(this.low).connect(this.mid).connect(this.high).connect(this.filter).connect(this.pan).connect(this.analyser).connect(this.channelGain).connect(masterInput);
  }
  async loadFile(file){
    if (!file) return;
    this.initNodes();
    this.stop(false);
    this.fileName = file.name;
    this.title.textContent = file.name.replace(/\.[^/.]+$/, '');
    const array = await file.arrayBuffer();
    this.buffer = await audioCtx.decodeAudioData(array);
    this.offset = 0; this.cue = 0;
    this.duration.textContent = fmt(this.buffer.duration);
    this.seek.value = 0;
    drawWaveform(this);
  }
  createSource(){
    const src = audioCtx.createBufferSource();
    src.buffer = this.buffer;
    src.playbackRate.value = Number($(`pitch${this.letter}`).value);
    src.connect(this.output);
    src.onended = () => {
      if (this.isPlaying && this.currentTime() >= this.buffer.duration - 0.15){
        this.stop(false); this.offset = 0; this.seek.value = 0;
      }
    };
    return src;
  }
  play(){
    if (!this.buffer) return flash(this.title, 'Carga primero un audio');
    setupAudio();
    audioCtx.resume();
    if (this.isPlaying) return this.pause();
    this.source = this.createSource();
    this.startedAt = audioCtx.currentTime;
    this.source.start(0, Math.min(this.offset, this.buffer.duration - 0.05));
    this.isPlaying = true;
    this.playBtn.textContent = 'Pause';
    this.platter.classList.add('playing');
  }
  pause(){
    if (!this.isPlaying) return;
    this.offset = this.currentTime();
    this.stopSource();
    this.isPlaying = false;
    this.playBtn.textContent = 'Play';
    this.platter.classList.remove('playing');
  }
  stop(reset=true){
    this.stopSource();
    this.isPlaying = false;
    if (reset) this.offset = 0;
    this.playBtn.textContent = 'Play';
    this.platter.classList.remove('playing');
  }
  stopSource(){ try{ if(this.source){ this.source.onended=null; this.source.stop(); this.source.disconnect(); }}catch{} this.source=null; }
  currentTime(){
    if (!this.buffer) return 0;
    if (!this.isPlaying) return Math.min(this.offset, this.buffer.duration);
    const rate = Number($(`pitch${this.letter}`).value);
    return Math.min(this.offset + (audioCtx.currentTime - this.startedAt) * rate, this.buffer.duration);
  }
  seekTo(seconds){
    if (!this.buffer) return;
    const wasPlaying = this.isPlaying;
    this.stop(false);
    this.offset = Math.max(0, Math.min(seconds, this.buffer.duration - 0.03));
    if (wasPlaying) this.play();
  }
  jump(delta){ this.seekTo(this.currentTime() + delta); }
  setCue(){ this.cue = this.currentTime(); flash(this.title, `Cue guardado ${fmt(this.cue)}`); }
  goCue(){ this.seekTo(this.cue); if(this.isPlaying) this.pause(); }
  setPitch(value){
    const was = this.isPlaying;
    if (was) { const t=this.currentTime(); this.stop(false); this.offset=t; }
    if (was) this.play();
  }
  brake(){
    if (!this.isPlaying || !this.source) return;
    const now = audioCtx.currentTime;
    const current = Number($(`pitch${this.letter}`).value);
    this.source.playbackRate.cancelScheduledValues(now);
    this.source.playbackRate.setValueAtTime(current, now);
    this.source.playbackRate.exponentialRampToValueAtTime(0.05, now + 1.25);
    setTimeout(()=>this.pause(), 1300);
  }
}

const deckA = new Deck('A');
const deckB = new Deck('B');

function connectUI(deck){
  const L = deck.letter;
  $(`file${L}`).addEventListener('change', e => deck.loadFile(e.target.files[0]));
  $(`play${L}`).addEventListener('click', () => deck.play());
  $(`back${L}`).addEventListener('click', () => deck.jump(-10));
  $(`fwd${L}`).addEventListener('click', () => deck.jump(10));
  $(`setCue${L}`).addEventListener('click', () => deck.setCue());
  $(`cue${L}`).addEventListener('click', () => deck.goCue());
  $(`brake${L}`).addEventListener('click', () => deck.brake());
  deck.seek.addEventListener('input', () => { deck.isDragging = true; updateTimes(); });
  deck.seek.addEventListener('change', () => { if(deck.buffer) deck.seekTo(Number(deck.seek.value)/1000*deck.buffer.duration); deck.isDragging=false; });
  $(`volume${L}`).addEventListener('input', e => { deck.initNodes(); deck.volume.gain.value=Number(e.target.value); });
  $(`gain${L}`).addEventListener('input', e => { deck.initNodes(); deck.gain.gain.value=Number(e.target.value); });
  $(`pitch${L}`).addEventListener('input', e => deck.setPitch(Number(e.target.value)));
  $(`pan${L}`).addEventListener('input', e => { deck.initNodes(); deck.pan.pan.value=Number(e.target.value); });
  $(`low${L}`).addEventListener('input', e => { deck.initNodes(); deck.low.gain.value=Number(e.target.value); });
  $(`mid${L}`).addEventListener('input', e => { deck.initNodes(); deck.mid.gain.value=Number(e.target.value); });
  $(`high${L}`).addEventListener('input', e => { deck.initNodes(); deck.high.gain.value=Number(e.target.value); });
  $(`filter${L}`).addEventListener('input', e => setFilter(deck, Number(e.target.value)));
}
connectUI(deckA); connectUI(deckB);

function setFilter(deck, value){
  deck.initNodes();
  if (Math.abs(value) < 0.025){ deck.filter.type='allpass'; return; }
  if (value > 0){ deck.filter.type='highpass'; deck.filter.frequency.value = 40 + value * 1800; }
  else { deck.filter.type='lowpass'; deck.filter.frequency.value = 18000 + value * 16500; }
}

function drawWaveform(deck){
  const c = deck.wave, ctx = deck.wctx, w = c.width, h = c.height;
  ctx.clearRect(0,0,w,h);
  const grad = ctx.createLinearGradient(0,0,w,0);
  grad.addColorStop(0, deck.letter === 'A' ? '#ff2d95' : '#35d7ff');
  grad.addColorStop(1, '#43ff9b');
  ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.fillRect(0,0,w,h);
  if(!deck.buffer) return;
  const data = deck.buffer.getChannelData(0);
  const step = Math.ceil(data.length / w);
  const amp = h / 2;
  ctx.strokeStyle = grad; ctx.lineWidth = 2; ctx.beginPath();
  for (let x=0; x<w; x++){
    let min=1, max=-1;
    for (let j=0; j<step; j++){ const v = data[(x*step)+j] || 0; if(v<min)min=v; if(v>max)max=v; }
    ctx.moveTo(x, (1+min)*amp); ctx.lineTo(x, (1+max)*amp);
  }
  ctx.stroke();
}

function updateWaveProgress(deck){
  if(!deck.buffer) return;
  drawWaveform(deck);
  const progress = deck.currentTime() / deck.buffer.duration;
  const x = deck.wave.width * progress;
  deck.wctx.fillStyle = 'rgba(255,255,255,.16)';
  deck.wctx.fillRect(0,0,x,deck.wave.height);
  deck.wctx.strokeStyle = '#ffffff'; deck.wctx.lineWidth = 3;
  deck.wctx.beginPath(); deck.wctx.moveTo(x,0); deck.wctx.lineTo(x,deck.wave.height); deck.wctx.stroke();
}

function updateCrossfader(){
  setupAudio();
  deckA.initNodes(); deckB.initNodes();
  const x = Number($('crossfader').value);
  deckA.channelGain.gain.value = Math.cos(x * Math.PI / 2);
  deckB.channelGain.gain.value = Math.sin(x * Math.PI / 2);
}
$('crossfader').addEventListener('input', updateCrossfader);

function updateFxLevels(){
  if (!audioCtx) return;
  const amount = Number($('fxAmount').value);
  echoWet.gain.value = fxState.echo ? amount * 0.75 : 0;
  reverbWet.gain.value = fxState.reverb ? amount * 0.65 : 0;
  flangerWet.gain.value = fxState.flanger ? amount * 0.75 : 0;
  bitWet.gain.value = fxState.bitcrush ? amount * 0.8 : 0;
  stutterWet.gain.value = fxState.stutter ? amount : 0;
  dryGain.gain.value = 1 - (fxState.bitcrush ? amount * 0.28 : 0);
}

document.querySelectorAll('.fx[data-fx]').forEach(btn => btn.addEventListener('click', () => {
  setupAudio();
  const fx = btn.dataset.fx;
  fxState[fx] = !fxState[fx];
  btn.classList.toggle('active', fxState[fx]);
  updateFxLevels();
}));
$('brakeBoth').addEventListener('click', () => { deckA.brake(); deckB.brake(); });
$('syncA').addEventListener('click', () => { $('pitchA').value = $('pitchB').value; deckA.setPitch(Number($('pitchA').value)); });
$('syncB').addEventListener('click', () => { $('pitchB').value = $('pitchA').value; deckB.setPitch(Number($('pitchB').value)); });
$('autoSeconds').addEventListener('input', e => $('autoSecondsLabel').textContent = `${e.target.value}s`);
$('unlockAudio').addEventListener('click', async () => { setupAudio(); await audioCtx.resume(); updateCrossfader(); $('unlockAudio').textContent = 'Audio activo'; });

function updateTimes(){
  [deckA, deckB].forEach(deck => {
    const t = deck.isDragging && deck.buffer ? Number(deck.seek.value)/1000*deck.buffer.duration : deck.currentTime();
    deck.elapsed.textContent = fmt(t);
    if(deck.buffer && !deck.isDragging) deck.seek.value = String(Math.round(t / deck.buffer.duration * 1000));
    updateWaveProgress(deck);
  });
}

function drawMeter(canvas, analyser){
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle = '#05050a'; ctx.fillRect(0,0,canvas.width,canvas.height);
  if(!analyser){ return; }
  const data = new Uint8Array(analyser.fftSize);
  analyser.getByteTimeDomainData(data);
  let sum = 0;
  for(const v of data){ const n=(v-128)/128; sum += n*n; }
  const rms = Math.sqrt(sum/data.length);
  const level = Math.min(1, rms * 2.8);
  const grad = ctx.createLinearGradient(0,canvas.height,0,0);
  grad.addColorStop(0,'#43ff9b'); grad.addColorStop(.72,'#ffd166'); grad.addColorStop(1,'#ff3d3d');
  ctx.fillStyle = grad;
  ctx.fillRect(8, canvas.height - level*canvas.height, canvas.width-16, level*canvas.height);
  ctx.strokeStyle = 'rgba(255,255,255,.28)'; ctx.strokeRect(8,8,canvas.width-16,canvas.height-16);
}

function automixCheck(){
  if(!$('automix').checked || !deckA.buffer || !deckB.buffer) return;
  const trigger = Number($('autoSeconds').value);
  const active = deckA.isPlaying ? deckA : deckB.isPlaying ? deckB : null;
  const other = active === deckA ? deckB : active === deckB ? deckA : null;
  if(!active || !other || other.isPlaying) return;
  const remaining = active.buffer.duration - active.currentTime();
  const pair = `${active.letter}-${other.letter}-${Math.floor(active.currentTime())}`;
  if(remaining <= trigger && lastAutomixPair !== pair){
    lastAutomixPair = pair;
    other.offset = 0; other.play();
    const from = active === deckA ? 0 : 1;
    const to = active === deckA ? 1 : 0;
    smoothCrossfade(from, to, Math.min(trigger, 14));
  }
}
function smoothCrossfade(from, to, seconds){
  const start = performance.now();
  function step(now){
    const p = Math.min(1, (now-start)/(seconds*1000));
    const eased = p<.5 ? 2*p*p : 1 - Math.pow(-2*p+2,2)/2;
    $('crossfader').value = String(from + (to-from)*eased);
    updateCrossfader();
    if(p<1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

function animationLoop(){
  updateTimes();
  if(audioCtx){
    if(fxState.stutter){
      const a = Number($('fxAmount').value);
      const phase = Math.floor(audioCtx.currentTime * (6 + a*18)) % 2;
      stutterGain.gain.value = phase ? 0.05 : 1;
    } else if(stutterGain){ stutterGain.gain.value = 1; }
    drawMeter($('vuA'), deckA.analyser);
    drawMeter($('vuB'), deckB.analyser);
    drawMeter($('vuMaster'), masterAnalyser);
    automixCheck();
  }
  requestAnimationFrame(animationLoop);
}
animationLoop();

$('recordBtn').addEventListener('click', () => {
  setupAudio();
  if (!recorder || recorder.state === 'inactive'){
    recordedChunks = [];
    recorder = new MediaRecorder(mediaDest.stream, { mimeType: pickMimeType() });
    recorder.ondataavailable = e => { if(e.data.size) recordedChunks.push(e.data); };
    recorder.onstop = () => {
      const blob = new Blob(recordedChunks, { type: recorder.mimeType || 'audio/webm' });
      const url = URL.createObjectURL(blob);
      $('downloadRecord').href = url;
      $('downloadRecord').classList.remove('hidden');
    };
    recorder.start();
    $('recordBtn').textContent = 'Detener grabación';
    $('recordBtn').classList.add('danger');
  } else {
    recorder.stop();
    $('recordBtn').textContent = 'Iniciar grabación WebM';
    $('recordBtn').classList.remove('danger');
  }
});
function pickMimeType(){
  const types = ['audio/webm;codecs=opus','audio/webm','video/webm;codecs=opus','video/webm'];
  return types.find(t => MediaRecorder.isTypeSupported(t)) || '';
}

function flash(el, txt){ const old=el.textContent; el.textContent=txt; setTimeout(()=>{ el.textContent=old; }, 1250); }

window.addEventListener('keydown', e => {
  if(['INPUT','TEXTAREA'].includes(document.activeElement.tagName)) return;
  if(e.code === 'Space'){ e.preventDefault(); deckA.play(); }
  if(e.key.toLowerCase() === 'b') deckB.play();
  if(e.key === 'ArrowLeft'){ $('crossfader').value = Math.max(0, Number($('crossfader').value)-0.04); updateCrossfader(); }
  if(e.key === 'ArrowRight'){ $('crossfader').value = Math.min(1, Number($('crossfader').value)+0.04); updateCrossfader(); }
});

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault(); deferredInstallPrompt = e; $('installBtn').classList.remove('hidden');
});
$('installBtn').addEventListener('click', async () => {
  if(!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null; $('installBtn').classList.add('hidden');
});
if ('serviceWorker' in navigator){
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js'));
}
