import type { BotDeathReason } from "@/types/level";

const MUTE_KEY = "playswarm:audio-muted";

type Cue = "jump" | "death" | "clear" | "patch";

interface Mixer {
  context: AudioContext;
  output: GainNode;
  nextPlay: Partial<Record<Cue, number>>;
}

let mixer: Mixer | undefined;
let mutePreference: boolean | undefined;
const listeners = new Set<() => void>();

function isMuted(): boolean {
  if (typeof window === "undefined") return false;
  if (mutePreference !== undefined) return mutePreference;

  try {
    mutePreference = window.localStorage.getItem(MUTE_KEY) === "true";
  } catch {
    mutePreference = false;
  }
  return mutePreference;
}

function setMuted(muted: boolean): void {
  if (typeof window === "undefined" || muted === isMuted()) return;

  mutePreference = muted;
  if (mixer) {
    const now = mixer.context.currentTime;
    mixer.output.gain.cancelScheduledValues(now);
    mixer.output.gain.setTargetAtTime(muted ? 0 : 1, now, 0.004);
  }
  try {
    window.localStorage.setItem(MUTE_KEY, String(muted));
  } catch {
    // Muting remains available when the browser blocks storage.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function getMixer(): Mixer | undefined {
  if (typeof window === "undefined" || isMuted()) return;
  if (mixer && mixer.context.state !== "closed") return mixer;
  if (typeof window.AudioContext !== "function") return;

  try {
    const context = new window.AudioContext();
    const output = context.createGain();
    output.connect(context.destination);
    mixer = { context, output, nextPlay: {} };
    return mixer;
  } catch {
    // Audio is optional if the browser cannot open an output device.
  }
}

function unlock(): void {
  const audio = getMixer();
  if (audio && audio.context.state !== "running") {
    void audio.context.resume().catch(() => {});
  }
}

interface CueOptions {
  duration: number;
  wave: OscillatorType;
  volume: number;
  interval?: number;
  sweepTo?: number;
}

function play(cue: Cue, frequencies: readonly number[], options: CueOptions): void {
  const audio = getMixer();
  if (!audio || audio.context.state !== "running") return;

  const { context, output, nextPlay } = audio;
  const start = context.currentTime;
  if (start < (nextPlay[cue] ?? 0)) return;

  // Combine bursts within each cue's interval so a swarm cannot stack dozens of voices.
  nextPlay[cue] = start + (options.interval ?? options.duration);
  const noteDuration = options.duration / frequencies.length;

  for (const [index, frequency] of frequencies.entries()) {
    const noteStart = start + index * noteDuration;
    const noteEnd = noteStart + noteDuration;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();

    oscillator.type = options.wave;
    oscillator.frequency.setValueAtTime(frequency, noteStart);
    if (options.sweepTo !== undefined) {
      oscillator.frequency.exponentialRampToValueAtTime(options.sweepTo, noteEnd);
    }

    envelope.gain.setValueAtTime(0, noteStart);
    envelope.gain.linearRampToValueAtTime(options.volume, noteStart + 0.006);
    envelope.gain.exponentialRampToValueAtTime(0.001, noteEnd - 0.003);
    envelope.gain.linearRampToValueAtTime(0, noteEnd);

    oscillator.connect(envelope);
    envelope.connect(output);
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
    };
    oscillator.start(noteStart);
    oscillator.stop(noteEnd);
  }
}

const deathWaves: Record<BotDeathReason, OscillatorType> = {
  fall: "sine",
  spike: "square",
  timeout: "triangle",
};

export const soundEffects = {
  isMuted,
  setMuted,
  subscribe,
  unlock,
  playJump(): void {
    play("jump", [220], { duration: 0.06, wave: "triangle", volume: 0.04, sweepTo: 440 });
  },
  playDeath(reason: BotDeathReason): void {
    play("death", [160], { duration: 0.09, interval: 0.08, wave: deathWaves[reason], volume: 0.035, sweepTo: 70 });
  },
  playClear(): void {
    play("clear", [523, 784], { duration: 0.12, wave: "sine", volume: 0.045 });
  },
  playPatchApplied(): void {
    play("patch", [440, 554, 659], { duration: 0.18, wave: "triangle", volume: 0.04 });
  },
};
