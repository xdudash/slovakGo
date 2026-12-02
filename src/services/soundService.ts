export type SoundCue = "correct" | "wrong" | "complete";
import { playHaptic } from './hapticsService';

type Tone = { frequency: number; delay: number; duration: number; gain: number };

// Phone speakers barely reproduce anything under ~300 Hz, so every tone sits
// above that, and the triangle wave adds overtones a small speaker can carry.
const cues: Record<SoundCue, Tone[]> = {
  correct: [
    { frequency: 659.25, delay: 0, duration: 0.09, gain: 0.16 },
    { frequency: 880, delay: 0.08, duration: 0.14, gain: 0.14 },
  ],
  wrong: [
    { frequency: 392, delay: 0, duration: 0.11, gain: 0.16 },
    { frequency: 311.13, delay: 0.1, duration: 0.16, gain: 0.15 },
  ],
  complete: [
    { frequency: 523.25, delay: 0, duration: 0.1, gain: 0.15 },
    { frequency: 659.25, delay: 0.09, duration: 0.1, gain: 0.15 },
    { frequency: 783.99, delay: 0.18, duration: 0.2, gain: 0.14 },
  ],
};

// Scheduling a little ahead keeps the first milliseconds of a tone from being
// lost while the audio output wakes up.
const LEAD = 0.03;

let context: AudioContext | undefined;

function audioContext(): AudioContext | undefined {
  if (typeof window === "undefined" || !window.AudioContext) return undefined;
  // A context iOS closed (e.g. after an audio-session change) cannot restart.
  if (!context || context.state === "closed") context = new window.AudioContext();
  return context;
}

function schedule(ctx: AudioContext, cue: SoundCue): void {
  const start = ctx.currentTime + LEAD;
  for (const tone of cues[cue]) {
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    const toneStart = start + tone.delay;
    const toneEnd = toneStart + tone.duration;

    oscillator.type = "triangle";
    oscillator.frequency.setValueAtTime(tone.frequency, toneStart);
    gain.gain.setValueAtTime(0.0001, toneStart);
    gain.gain.exponentialRampToValueAtTime(tone.gain, toneStart + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, toneEnd);
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.start(toneStart);
    oscillator.stop(toneEnd + 0.01);
  }
}

export const soundService = {
  play(cue: SoundCue, enabled = true, hapticsEnabled = false): void {
    playHaptic(cue, hapticsEnabled);
    if (!enabled) return;
    const ctx = audioContext();
    if (!ctx) return;
    // iOS suspends the context when idle and marks it "interrupted" after
    // calls or app switches. Tones scheduled before it runs again were lost,
    // which made sounds play only every other time: wait for it to resume.
    if (ctx.state === "running") {
      schedule(ctx, cue);
      return;
    }
    ctx.resume().then(() => schedule(ctx, cue)).catch(() => undefined);
  },
};
