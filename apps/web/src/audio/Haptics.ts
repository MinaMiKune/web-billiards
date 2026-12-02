class HapticsEngine {
  private supported = typeof navigator !== "undefined" && "vibrate" in navigator;
  private lastCollision = 0;
  enabled = this.readSetting();

  vibrateShot(power: number): void {
    this.vibrate(Math.round(10 + power * 22));
  }

  vibrateCollision(impulse: number): void {
    const now = performance.now();
    if (now - this.lastCollision < 90) return;
    this.lastCollision = now;
    this.vibrate(Math.min(24, Math.round(5 + impulse * 3)));
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    try {
      localStorage.setItem("billiards:haptics", String(enabled));
    } catch {
      // 设置仅在当前会话生效。
    }
  }

  private vibrate(duration: number): void {
    if (!this.enabled || !this.supported || document.hidden) return;
    try {
      navigator.vibrate(duration);
    } catch {
      this.supported = false;
    }
  }

  private readSetting(): boolean {
    try {
      return localStorage.getItem("billiards:haptics") !== "false";
    } catch {
      return true;
    }
  }
}

export const haptics = new HapticsEngine();
