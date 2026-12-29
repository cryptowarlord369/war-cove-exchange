/**
 * WebAudio-synthesized trade alert tones (NO audio files).
 * Respects browser autoplay rules by unlocking AudioContext on first user interaction.
 * Persists mute state in localStorage (ON by default).
 */
export type SoundKind = 'open' | 'close_profit' | 'close_loss' | 'liquidation';

const SOUND_PREF_KEY = 'wc_sound_enabled';

let audioCtx: AudioContext | null = null;
let listenersInstalled = false;

export function isSoundEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(SOUND_PREF_KEY);
    if (raw === null) return true; // ON by default
    return raw === 'true';
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(SOUND_PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  return audioCtx;
}

/**
 * Attach one-time user gesture listeners so browsers allow synthesized WebAudio playback.
 */
export function initSoundUnlock(): void {
  if (typeof window === 'undefined' || listenersInstalled) return;
  listenersInstalled = true;

  const unlock = () => {
    const ctx = getContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };

  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

function scheduleTone(
  ctx: AudioContext,
  opts: { freq: number; endFreq?: number; startOffset: number; duration: number; gain: number; type?: OscillatorType }
): void {
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = opts.type ?? 'sine';

  const t0 = ctx.currentTime + opts.startOffset;
  const t1 = t0 + opts.duration;

  osc.frequency.setValueAtTime(opts.freq, t0);
  if (opts.endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(opts.endFreq, t1);
  }

  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.linearRampToValueAtTime(opts.gain, t0 + 0.01);
  amp.gain.exponentialRampToValueAtTime(0.0001, t1);

  osc.connect(amp);
  amp.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t1 + 0.02);
}

/**
 * Play one of the four modest-volume synthesized trade alerts.
 * Also dispatches a lightweight `wc:sound` CustomEvent for clean verification/observability.
 */
export function playTradeSound(kind: SoundKind): void {
  if (typeof window === 'undefined') return;
  if (!isSoundEnabled()) return;

  window.dispatchEvent(
    new CustomEvent('wc:sound', { detail: { kind, timestamp: Date.now() } })
  );

  const ctx = getContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }

  if (kind === 'open') {
    // One short mid confirmation blip
    scheduleTone(ctx, { freq: 620, startOffset: 0, duration: 0.09, gain: 0.08, type: 'sine' });
    return;
  }

  if (kind === 'close_profit') {
    // Two rising tones
    scheduleTone(ctx, { freq: 523.25, startOffset: 0, duration: 0.09, gain: 0.085, type: 'triangle' });
    scheduleTone(ctx, { freq: 783.99, startOffset: 0.1, duration: 0.13, gain: 0.09, type: 'triangle' });
    return;
  }

  if (kind === 'close_loss') {
    // One low tone
    scheduleTone(ctx, { freq: 250, endFreq: 190, startOffset: 0, duration: 0.2, gain: 0.095, type: 'triangle' });
    return;
  }

  if (kind === 'liquidation') {
    // Three-pulse alert, clearly distinct from open/close tones
    scheduleTone(ctx, { freq: 440, endFreq: 310, startOffset: 0, duration: 0.12, gain: 0.1, type: 'sawtooth' });
    scheduleTone(ctx, { freq: 440, endFreq: 310, startOffset: 0.16, duration: 0.12, gain: 0.1, type: 'sawtooth' });
    scheduleTone(ctx, { freq: 440, endFreq: 280, startOffset: 0.32, duration: 0.18, gain: 0.11, type: 'sawtooth' });
  }
}
