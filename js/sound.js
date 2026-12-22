// All sounds are made in code with the Web Audio API. There are no sound files.
class Sound {
  constructor() { this.on = true; this.engines = []; }

  // Browsers only allow sound after a click or a key press
  start() {
    if (this.audio) { this.audio.resume(); return; }
    const A = window.AudioContext || window.webkitAudioContext;
    if (!A) return;
    const a = this.audio = new A();
    this.master = a.createGain(); this.master.gain.value = this.on ? 0.5 : 0; this.master.connect(a.destination);
    const noise = a.createBuffer(1, a.sampleRate * 2, a.sampleRate), d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = noise;
    for (let i = 0; i < 2; i++) {
      // Engine: two buzzing waves through a filter that opens with speed
      const low = a.createOscillator(), high = a.createOscillator(), filter = a.createBiquadFilter(), gain = a.createGain();
      low.type = 'sawtooth'; high.type = 'square'; filter.type = 'lowpass'; gain.gain.value = 0;
      low.connect(filter); high.connect(filter); filter.connect(gain); gain.connect(this.master); low.start(); high.start();
      this.engines.push({ low, high, filter, gain, tyres: this.hiss(1500, 3), wind: this.hiss(500, 0.6) });
    }
  }
  hiss(frequency, q) {
    const a = this.audio, s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
    s.buffer = this.noise; s.loop = true; f.type = 'bandpass'; f.frequency.value = frequency; f.Q.value = q; g.gain.value = 0;
    s.connect(f); f.connect(g); g.connect(this.master); s.start();
    return g;
  }
  setOn(on) { this.on = on; if (this.master) this.master.gain.value = on ? 0.5 : 0; }

  drive(i, car) {           // car is null when the game is paused or in the menu
    const e = this.engines[i]; if (!e) return;
    const t = this.audio.currentTime, set = (p, v) => p.setTargetAtTime(v, t, 0.05);
    if (!car) { set(e.gain.gain, 0); set(e.tyres.gain, 0); set(e.wind.gain, 0); return; }
    const v = Math.abs(car.speed), gear = Math.min(5, Math.floor(v / 10)), inGear = (v - gear * 10) / 10;
    const pitch = 55 + 62 * inGear + gear * 9 + (car.boosting ? 30 : 0);
    set(e.low.frequency, pitch); set(e.high.frequency, pitch * 0.503); set(e.filter.frequency, 300 + v * 28 + (car.boosting ? 900 : 0));
    set(e.gain.gain, 0.09 + v * 0.0012);
    set(e.tyres.gain, car.slide > 3 && !car.onGrass ? Math.min(0.16, car.slide * 0.012) : 0);
    set(e.wind.gain, v * 0.0018 + (car.boosting ? 0.18 : 0));
  }
  tone(frequency, seconds, type = 'square', volume = 0.18, slideTo = frequency, delay = 0) {
    const a = this.audio; if (!a) return;
    const o = a.createOscillator(), g = a.createGain(), t = a.currentTime + delay;
    o.type = type; o.frequency.setValueAtTime(frequency, t); o.frequency.exponentialRampToValueAtTime(slideTo, t + seconds);
    g.gain.setValueAtTime(volume, t); g.gain.exponentialRampToValueAtTime(0.001, t + seconds);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + seconds);
  }
  play(type) {
    if (type === 'count') this.tone(440, 0.18);
    if (type === 'go') this.tone(880, 0.5);
    if (type === 'lap') { this.tone(660, 0.12); this.tone(990, 0.25, 'square', 0.18, 990, 0.12); }
    if (type === 'momo') this.tone(520, 0.2, 'sine', 0.4, 1300);
    if (type === 'hit') this.tone(130, 0.2, 'triangle', 0.6, 40);
    if (type === 'finish') [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.3, 'square', 0.16, f, i * 0.13));
  }
}
