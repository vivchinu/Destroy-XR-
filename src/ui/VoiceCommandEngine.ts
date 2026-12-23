export type VoiceIntent =
  | 'crack-window'
  | 'destroy-wall'
  | 'destroy-ceiling'
  | 'destroy-floor'
  | 'open-portal'
  | 'wind-slash'
  | 'black-hole'
  | 'wreck-room'
  | 'restore-room';

export interface VoiceCommandCallbacks {
  onCommand: (intent: VoiceIntent, rawTranscript: string) => void;
  onTranscript: (text: string) => void;
  onStateChange: (listening: boolean, statusText: string) => void;
}

interface SpeechRecognitionEventLike {
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: { transcript: string };
    };
  };
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  start: () => void;
  stop: () => void;
}

/**
 * Natural spoken command engine using the Web Speech API (`SpeechRecognition`).
 * Lets users speak directly in Quest 3 or desktop browsers:
 * "crack the window", "destroy my wall", "destroy my ceiling",
 * "open a portal", "wind slash", "black hole", "restore room".
 */
export class VoiceCommandEngine {
  private recognition: SpeechRecognitionLike | null = null;
  private listening = false;
  private wantedListening = false;
  private lastCommandTime = 0;
  private callbacks: VoiceCommandCallbacks | null = null;

  public isSupported(): boolean {
    const win = window as unknown as Record<string, unknown>;
    return Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
  }

  public isListening(): boolean {
    return this.listening;
  }

  public start(callbacks: VoiceCommandCallbacks): boolean {
    this.callbacks = callbacks;
    const win = window as unknown as Record<string, new () => SpeechRecognitionLike>;
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!Ctor) {
      callbacks.onStateChange(false, 'Voice commands unavailable in this browser — use hand gestures or command buttons.');
      return false;
    }

    if (!this.recognition) {
      this.recognition = new Ctor();
      this.recognition.continuous = true;
      this.recognition.interimResults = true;
      this.recognition.lang = 'en-US';

      this.recognition.onstart = () => {
        this.listening = true;
        this.callbacks?.onStateChange(true, 'Listening — say "crack the window", "destroy my wall", or "black hole"');
      };

      this.recognition.onresult = (event) => {
        const lastIdx = event.results.length - 1;
        if (lastIdx < 0) return;
        const result = event.results[lastIdx];
        const transcript = (result[0]?.transcript || '').trim();
        if (!transcript) return;

        this.callbacks?.onTranscript(transcript);

        const intent = this.parseIntent(transcript);
        const now = performance.now();
        if (intent && now - this.lastCommandTime > 1250) {
          this.lastCommandTime = now;
          this.callbacks?.onCommand(intent, transcript);
        }
      };

      this.recognition.onerror = (ev) => {
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          this.wantedListening = false;
          this.listening = false;
          this.callbacks?.onStateChange(false, 'Microphone permission denied — use hand gestures or quick commands.');
        }
      };

      this.recognition.onend = () => {
        this.listening = false;
        if (this.wantedListening) {
          window.setTimeout(() => {
            if (this.wantedListening && this.recognition) {
              try {
                this.recognition.start();
              } catch {
                this.wantedListening = false;
                this.callbacks?.onStateChange(false, 'Voice paused.');
              }
            }
          }, 320);
        } else {
          this.callbacks?.onStateChange(false, 'Voice commands off');
        }
      };
    }

    this.wantedListening = true;
    try {
      this.recognition.start();
      return true;
    } catch {
      return false;
    }
  }

  public stop(): void {
    this.wantedListening = false;
    if (this.recognition && this.listening) {
      try {
        this.recognition.stop();
      } catch {
        // noop
      }
    }
    this.listening = false;
    this.callbacks?.onStateChange(false, 'Voice commands off');
  }

  public toggle(callbacks: VoiceCommandCallbacks): boolean {
    if (this.wantedListening || this.listening) {
      this.stop();
      return false;
    }
    return this.start(callbacks);
  }

  public parseIntent(rawText: string): VoiceIntent | null {
    const t = rawText.toLowerCase().trim();

    if (/\b(restore|reset|repair|rebuild|heal)\b/.test(t)) return 'restore-room';
    if (/\b(black\s*hole|singularity|360|cosmic|end\s*world|suck\s*the\s*room)\b/.test(t)) return 'black-hole';
    if (/\b(wind\s*slash|slash|cleave|wind\s*cut|slice|air\s*blade)\b/.test(t)) return 'wind-slash';
    if (/\b(portal|rift|wormhole|dimension)\b/.test(t)) return 'open-portal';
    if (/\b(window|glass)\b/.test(t) && /\b(crack|break|shatter|smash|destroy|hit)\b/.test(t)) return 'crack-window';
    if (/\b(crack\s+the\s+window|break\s+window)\b/.test(t)) return 'crack-window';
    if (/\b(ceiling|roof|above|top)\b/.test(t) && /\b(destroy|break|collapse|smash|blast|drop)\b/.test(t)) return 'destroy-ceiling';
    if (/\b(wall|walls)\b/.test(t) && /\b(destroy|break|blast|smash|punch|blow)\b/.test(t)) return 'destroy-wall';
    if (/\b(floor|ground)\b/.test(t) && /\b(destroy|break|smash|crack)\b/.test(t)) return 'destroy-floor';
    if (/\b(wreck|destroy\s+(the\s+|my\s+)?room|destroy\s+everything|chaos)\b/.test(t)) return 'wreck-room';

    return null;
  }
}
