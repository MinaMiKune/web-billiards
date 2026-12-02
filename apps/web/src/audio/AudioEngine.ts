type AudioContextConstructor = typeof AudioContext;

class ClubAudioEngine {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private effects: GainNode | null = null;
  private music: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private scheduler = 0;
  private nextBarAt = 0;
  private bar = 0;
  private lastCollisionAt = 0;
  musicVolume = this.readVolume("music", 0.24);
  effectsVolume = this.readVolume("effects", 0.72);

  get unlocked(): boolean {
    return Boolean(this.context && this.context.state === "running");
  }

  async unlock(): Promise<void> {
    try {
      if (!this.context) {
        const Context = (window.AudioContext || (window as unknown as { webkitAudioContext?: AudioContextConstructor }).webkitAudioContext);
        if (!Context) return;
        this.context = new Context();
        this.master = this.context.createGain();
        this.effects = this.context.createGain();
        this.music = this.context.createGain();
        this.master.gain.value = 0.9;
        this.effects.gain.value = this.effectsVolume;
        this.music.gain.value = this.musicVolume;
        this.effects.connect(this.master);
        this.music.connect(this.master);
        this.master.connect(this.context.destination);
        this.nextBarAt = this.context.currentTime + 0.08;
        this.startMusicScheduler();
      }
      if (this.context.state === "suspended") await this.context.resume();
    } catch {
      // 音频不可用时游戏保持完全可玩。
    }
  }

  setMusicVolume(value: number): void {
    this.musicVolume = Math.min(1, Math.max(0, value));
    if (this.music && this.context) this.music.gain.setTargetAtTime(this.musicVolume, this.context.currentTime, 0.03);
    this.saveVolume("music", this.musicVolume);
  }

  setEffectsVolume(value: number): void {
    this.effectsVolume = Math.min(1, Math.max(0, value));
    if (this.effects && this.context) this.effects.gain.setTargetAtTime(this.effectsVolume, this.context.currentTime, 0.03);
    this.saveVolume("effects", this.effectsVolume);
  }

  ui(): void {
    this.tone(520, 0.035, 0.035, "sine");
  }

  shoot(power: number): void {
    this.tone(105 + power * 45, 0.085, 0.12 + power * 0.13, "triangle");
    this.noiseBurst(0.045, 0.08 + power * 0.09, 950);
  }

  collision(impulse: number): void {
    const now = performance.now();
    if (now - this.lastCollisionAt < 36) return;
    this.lastCollisionAt = now;
    const strength = Math.min(1, Math.max(0.08, impulse / 5));
    this.tone(330 + strength * 260, 0.035 + strength * 0.025, 0.035 + strength * 0.13, "sine");
  }

  rail(strength = 0.5): void {
    this.tone(125 + strength * 55, 0.055, 0.04 + strength * 0.05, "triangle");
  }

  pocket(): void {
    if (!this.context || !this.effects) return;
    const now = this.context.currentTime;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(210, now);
    oscillator.frequency.exponentialRampToValueAtTime(68, now + 0.2);
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    oscillator.connect(gain).connect(this.effects);
    oscillator.start(now);
    oscillator.stop(now + 0.25);
  }

  private tone(frequency: number, duration: number, volume: number, type: OscillatorType): void {
    if (!this.context || !this.effects || this.context.state !== "running") return;
    const now = this.context.currentTime;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    oscillator.connect(gain).connect(this.effects);
    oscillator.start(now);
    oscillator.stop(now + duration + 0.01);
  }

  private noiseBurst(duration: number, volume: number, cutoff: number): void {
    if (!this.context || !this.effects) return;
    if (!this.noise) {
      this.noise = this.context.createBuffer(1, this.context.sampleRate, this.context.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let index = 0; index < data.length; index += 1) data[index] = Math.random() * 2 - 1;
    }
    const now = this.context.currentTime;
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const gain = this.context.createGain();
    source.buffer = this.noise;
    filter.type = "lowpass";
    filter.frequency.value = cutoff;
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    source.connect(filter).connect(gain).connect(this.effects);
    source.start(now);
    source.stop(now + duration);
  }

  private startMusicScheduler(): void {
    window.clearInterval(this.scheduler);
    this.scheduler = window.setInterval(() => this.scheduleMusic(), 300);
  }

  private scheduleMusic(): void {
    if (!this.context || !this.music || this.context.state !== "running") return;
    const chords = [
      [130.81, 164.81, 196, 246.94],
      [110, 130.81, 164.81, 196],
      [87.31, 130.81, 174.61, 220],
      [98, 146.83, 196, 246.94]
    ];
    while (this.nextBarAt < this.context.currentTime + 1.2) {
      const chord = chords[this.bar % chords.length];
      chord.forEach((frequency, index) => this.musicNote(frequency, this.nextBarAt + index * 0.09, 2.8, index === 0 ? 0.055 : 0.028));
      this.musicNote(chord[0] / 2, this.nextBarAt, 1.6, 0.05);
      this.nextBarAt += 3.2;
      this.bar += 1;
    }
  }

  private musicNote(frequency: number, start: number, duration: number, volume: number): void {
    if (!this.context || !this.music) return;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    const filter = this.context.createBiquadFilter();
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    filter.type = "lowpass";
    filter.frequency.value = 900;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.12);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(filter).connect(gain).connect(this.music);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.02);
  }

  private readVolume(name: string, fallback: number): number {
    try {
      const value = Number(localStorage.getItem(`billiards:${name}-volume`));
      return Number.isFinite(value) && value >= 0 && value <= 1 ? value : fallback;
    } catch {
      return fallback;
    }
  }

  private saveVolume(name: string, value: number): void {
    try {
      localStorage.setItem(`billiards:${name}-volume`, String(value));
    } catch {
      // 音量仅在当前会话生效。
    }
  }
}

export const audioEngine = new ClubAudioEngine();
