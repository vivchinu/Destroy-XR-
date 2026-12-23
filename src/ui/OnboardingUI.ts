import type { OnboardingProgress, PowerMode, XRCapabilities } from '../types/xr';

export interface OnboardingUICallbacks {
  onEnterXR: (options: { enableVoice: boolean; enableCamera: boolean }) => void;
  onEnterSandbox: (options: { enableVoice: boolean; enableCamera: boolean }) => void;
  onSelectMode: (mode: PowerMode) => void;
  onSemanticCommand: (cmd: 'crack-window' | 'destroy-wall' | 'destroy-ceiling' | 'restore-room' | 'rescan-room') => void;
  onToggleVoice: () => void;
  onToggleMute: () => void;
}

/**
 * Manages the Launch Studio overlay, accessible 4-step `<dialog>` onboarding,
 * slim single-line Smart Onboarding Cue pill, zero-thrash reticle readout,
 * and streamlined single-row floating spatial dock.
 */
export class OnboardingUI {
  private launchScreen = document.getElementById('launch-screen') as HTMLElement;
  private activeHud = document.getElementById('active-hud') as HTMLElement;
  private announcer = document.getElementById('sr-announcer') as HTMLElement;

  private capXr = document.getElementById('cap-xr') as HTMLElement;
  private capAnchors = document.getElementById('cap-anchors') as HTMLElement;
  private capVoice = document.getElementById('cap-voice') as HTMLElement;
  private launchStatus = document.getElementById('launch-status') as HTMLElement;

  private optVoice = document.getElementById('opt-voice') as HTMLInputElement;
  private optCamera = document.getElementById('opt-camera') as HTMLInputElement;

  private btnEnterXr = document.getElementById('btn-enter-xr') as HTMLButtonElement;
  private btnEnterSandbox = document.getElementById('btn-enter-sandbox') as HTMLButtonElement;
  private btnHudXr = document.getElementById('btn-hud-xr') as HTMLButtonElement;
  private btnScanRoom = document.getElementById('btn-scan-room') as HTMLButtonElement;
  private btnVoiceToggle = document.getElementById('btn-voice-toggle') as HTMLButtonElement;
  private voiceLabel = document.getElementById('voice-label') as HTMLElement;
  private btnMuteToggle = document.getElementById('btn-mute-toggle') as HTMLButtonElement;
  private btnRestoreRoom = document.getElementById('btn-restore-room') as HTMLButtonElement;
  private btnFinaleRestore = document.getElementById('btn-finale-restore') as HTMLButtonElement;

  private hudModeBadge = document.getElementById('hud-mode-badge') as HTMLElement;
  private hudAnchorCount = document.getElementById('hud-anchor-count') as HTMLElement;
  private reticleRing = document.getElementById('reticle-ring') as HTMLElement;
  private reticleTarget = document.getElementById('reticle-target') as HTMLElement;
  private toastBanner = document.getElementById('toast-banner') as HTMLElement;
  private finaleBanner = document.getElementById('finale-banner') as HTMLElement;

  private missionPanel = document.getElementById('mission-panel') as HTMLElement;
  private cueText = document.getElementById('cue-text') as HTMLElement;
  private btnDismissMission = document.getElementById('btn-dismiss-mission') as HTMLButtonElement;

  private dialog = document.getElementById('onboarding-dialog') as HTMLDialogElement;
  private slides = Array.from(document.querySelectorAll<HTMLElement>('.ob-slide'));
  private btnObPrev = document.getElementById('btn-ob-prev') as HTMLButtonElement;
  private btnObNext = document.getElementById('btn-ob-next') as HTMLButtonElement;
  private obCounter = document.getElementById('ob-step-counter') as HTMLElement;
  private obProgress = document.getElementById('onboarding-progress') as HTMLElement;

  private railButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.rail-btn[data-mode]'));

  private currentStep = 0;
  private toastTimer: number | null = null;
  private lastReticleText = '';

  constructor(private readonly callbacks: OnboardingUICallbacks) {
    this.setupDialogFallbacks();
    this.bindEvents();
    this.renderStep(0);
  }

  private setupDialogFallbacks(): void {
    if (!('commandForElement' in HTMLButtonElement.prototype)) {
      document.querySelectorAll<HTMLButtonElement>('button[command="show-modal"][commandfor]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const targetId = btn.getAttribute('commandfor');
          if (!targetId) return;
          const target = document.getElementById(targetId);
          if (target instanceof HTMLDialogElement && !target.open) {
            target.showModal();
          }
        });
      });
    }

    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e: PointerEvent, dlg: HTMLDialogElement) => {
        const r = dlg.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      this.dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, this.dialog);
      });
      this.dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, this.dialog)) {
          this.dialog.close('backdrop');
        }
      });
    }

    this.dialog.addEventListener('close', () => {
      this.dialog.returnValue = '';
    });
  }

  private bindEvents(): void {
    const getOptions = () => ({
      enableVoice: this.optVoice.checked,
      enableCamera: this.optCamera.checked
    });

    this.btnEnterXr.addEventListener('click', () => this.callbacks.onEnterXR(getOptions()));
    this.btnHudXr.addEventListener('click', () => this.callbacks.onEnterXR(getOptions()));
    this.btnEnterSandbox.addEventListener('click', () => this.callbacks.onEnterSandbox(getOptions()));
    this.btnScanRoom.addEventListener('click', () => this.callbacks.onSemanticCommand('rescan-room'));

    this.btnVoiceToggle.addEventListener('click', () => this.callbacks.onToggleVoice());
    this.btnMuteToggle.addEventListener('click', () => this.callbacks.onToggleMute());
    this.btnRestoreRoom.addEventListener('click', () => this.callbacks.onSemanticCommand('restore-room'));
    this.btnFinaleRestore.addEventListener('click', () => this.callbacks.onSemanticCommand('restore-room'));

    this.btnDismissMission.addEventListener('click', () => {
      this.missionPanel.hidden = true;
    });

    this.railButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode as PowerMode;
        if (!mode) return;
        this.setActiveMode(mode);
        this.callbacks.onSelectMode(mode);
      });
    });

    document.getElementById('cmd-crack-window')?.addEventListener('click', () => {
      this.callbacks.onSemanticCommand('crack-window');
    });
    document.getElementById('cmd-destroy-wall')?.addEventListener('click', () => {
      this.callbacks.onSemanticCommand('destroy-wall');
    });
    document.getElementById('cmd-destroy-ceiling')?.addEventListener('click', () => {
      this.callbacks.onSemanticCommand('destroy-ceiling');
    });

    this.btnObPrev.addEventListener('click', () => {
      if (this.currentStep > 0) this.renderStep(this.currentStep - 1);
    });
    this.btnObNext.addEventListener('click', () => {
      if (this.currentStep < this.slides.length - 1) {
        this.renderStep(this.currentStep + 1);
      } else {
        this.dialog.close('completed');
      }
    });
  }

  private renderStep(stepIndex: number): void {
    this.currentStep = stepIndex;
    this.slides.forEach((slide, i) => {
      slide.hidden = i !== stepIndex;
    });
    this.btnObPrev.disabled = stepIndex === 0;
    this.btnObNext.textContent = stepIndex === this.slides.length - 1 ? 'Start Destroying' : 'Next';
    this.obCounter.textContent = `Step ${stepIndex + 1} of ${this.slides.length}`;
    this.obProgress.setAttribute('aria-valuenow', String(stepIndex + 1));
    this.obProgress.style.setProperty('--step-ratio', String((stepIndex + 1) / this.slides.length));
  }

  public applyCapabilities(caps: XRCapabilities): void {
    if (caps.supportsImmersiveAR) {
      this.capXr.textContent = caps.isQuestBrowser ? 'Quest 3 AR Ready' : 'WebXR AR Ready';
      this.capXr.dataset.state = 'ready';
      this.btnEnterXr.textContent = 'Enter Mixed Reality (Quest 3)';
      this.btnHudXr.hidden = false;
    } else if (caps.supportsImmersiveVR) {
      this.capXr.textContent = 'WebXR VR Ready';
      this.capXr.dataset.state = 'ready';
      this.btnEnterXr.textContent = 'Enter Immersive VR';
      this.btnHudXr.hidden = false;
    } else {
      this.capXr.textContent = 'Desktop Sandbox';
      this.capXr.dataset.state = 'fallback';
      this.btnEnterXr.classList.remove('btn-primary');
      this.btnEnterXr.classList.add('btn-secondary');
      this.btnEnterSandbox.classList.remove('btn-secondary');
      this.btnEnterSandbox.classList.add('btn-primary');
      this.launchStatus.textContent = caps.isSecureContext
        ? 'No headset detected here — launch the interactive 3D Room Sandbox now, or open this HTTPS URL in Meta Quest Browser.'
        : 'WebXR requires HTTPS on Quest 3 (`npm run dev:quest`). The 3D Room Sandbox is ready right here.';
    }

    this.capAnchors.textContent = caps.supportsImmersiveAR
      ? 'Planes · Meshes · Anchors'
      : 'Spatial Anchor Sim';
    this.capAnchors.dataset.state = caps.supportsImmersiveAR ? 'ready' : 'fallback';

    this.capVoice.textContent = caps.hasSpeechRecognition ? 'Web Speech Ready' : 'Gesture & Dock Mode';
    this.capVoice.dataset.state = caps.hasSpeechRecognition ? 'ready' : 'fallback';
    if (!caps.hasSpeechRecognition) {
      this.optVoice.checked = false;
      this.optVoice.disabled = true;
    }
  }

  public enterActiveView(modeLabel: string): void {
    this.launchScreen.hidden = true;
    this.activeHud.hidden = false;
    this.hudModeBadge.textContent = modeLabel;
  }

  public showLaunchView(status?: string): void {
    this.launchScreen.hidden = false;
    this.activeHud.hidden = true;
    if (status) this.launchStatus.textContent = status;
  }

  public setLaunchStatus(msg: string): void {
    this.launchStatus.textContent = msg;
  }

  public setActiveMode(mode: PowerMode): void {
    this.railButtons.forEach((btn) => {
      const match = btn.dataset.mode === mode;
      btn.classList.toggle('is-active', match);
      btn.setAttribute('aria-pressed', String(match));
    });
    this.reticleRing.dataset.mode = mode;
  }

  public setTargetReadout(text: string): void {
    if (text === this.lastReticleText) return;
    this.lastReticleText = text;
    this.reticleTarget.textContent = text;
  }

  public setAnchorCount(count: number): void {
    this.hudAnchorCount.textContent = `${count} Anchor${count === 1 ? '' : 's'}`;
  }

  public setVoiceState(listening: boolean): void {
    this.btnVoiceToggle.setAttribute('aria-pressed', String(listening));
    this.voiceLabel.textContent = listening ? 'Listening' : 'Voice';
  }

  public setMuteState(muted: boolean): void {
    this.btnMuteToggle.setAttribute('aria-pressed', String(muted));
    this.btnMuteToggle.textContent = muted ? 'Muted' : 'Audio';
  }

  /**
   * Updates the 5 sleek progress dots AND dynamically prompts only the next
   * uncompleted move in one clean line.
   */
  public updateProgress(progress: OnboardingProgress): void {
    document.getElementById('step-room')?.setAttribute('data-done', String(progress.roomLocked));
    document.getElementById('step-damage')?.setAttribute('data-done', String(progress.surfaceDamaged));
    document.getElementById('step-portal')?.setAttribute('data-done', String(progress.portalOpened));
    document.getElementById('step-wind')?.setAttribute('data-done', String(progress.windSlashed));
    document.getElementById('step-blackhole')?.setAttribute('data-done', String(progress.blackHoleTriggered));

    if (!progress.surfaceDamaged) {
      this.cueText.innerHTML = 'Next: Click a surface or tap <strong>Window / Wall / Ceiling</strong>';
    } else if (!progress.portalOpened) {
      this.cueText.innerHTML = 'Next: Select <strong>Portal</strong> &amp; click any wall to anchor a rift';
    } else if (!progress.windSlashed) {
      this.cueText.innerHTML = 'Next: Hold &amp; release <kbd>E</kbd> (or tap <strong>Slice</strong>) for a razor-straight Wind Slice';
    } else if (!progress.blackHoleTriggered) {
      this.cueText.innerHTML = 'Finale: Tap <strong>Black Hole</strong> (or press <kbd>B</kbd>) to 360°-scan &amp; sink your room';
    } else {
      this.cueText.innerHTML = 'All spatial powers mastered — wreck freely or hit <strong>Scan Room</strong>';
    }
  }

  public setFinaleBannerVisible(visible: boolean): void {
    this.finaleBanner.hidden = !visible;
  }

  public showToast(message: string, durationMs = 3000): void {
    this.toastBanner.textContent = message;
    this.toastBanner.hidden = false;
    this.announcer.textContent = message;

    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastBanner.hidden = true;
      this.toastTimer = null;
    }, durationMs);
  }
}
