import type { OnboardingProgress, PowerMode, WorldArena, XRCapabilities } from '../types/xr';
import type { OpenWorldPlace } from '../world/AnimeIslandWorld';

export interface OnboardingUICallbacks {
  onEnterXR: (options: { enableVoice: boolean; enableCamera: boolean }) => void;
  onEnterSandbox: (options: { enableVoice: boolean; enableCamera: boolean }) => void;
  onSelectMode: (mode: PowerMode) => void;
  onToggleArena: () => void;
  onToggleHands: () => boolean;
  onNewIslandOrRestore: () => void;
  onSemanticCommand: (cmd: 'crack-window' | 'destroy-wall' | 'destroy-ceiling' | 'restore-room' | 'rescan-room') => void;
  onToggleVoice: () => void;
  onToggleMute: () => void;
  onOpenPortalToPlace: (placeId: string) => void;
  onWarpToPlace: (placeId: string) => void;
  onImportGLBFile: (file: File) => void;
}

/**
 * Manages the Launch Studio, reel-inspired high-contrast HUD
 * (`HAND CONTROL: ON`, `PLACES 1/6`, `NEW ISLAND`, `ARENA: ANIME ISLAND` <-> `MY ROOM (AR)`),
 * live bottom `CHARGE` bar, single-line Smart Cue, Open-World Places & Sketchfab
 * GLB Importer popover, and 4-step Onboarding Dialog.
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
  private btnArenaSwitch = document.getElementById('btn-arena-switch') as HTMLButtonElement;
  private arenaLabel = document.getElementById('arena-label') as HTMLElement;
  private btnHandToggle = document.getElementById('btn-hand-toggle') as HTMLButtonElement;
  private btnPlacesPopover = document.getElementById('btn-places-popover') as HTMLButtonElement;
  private placesBadgeLabel = document.getElementById('places-badge-label') as HTMLElement;
  private placesPopover = document.getElementById('places-popover') as HTMLElement;
  private placesList = document.getElementById('places-list') as HTMLElement;
  private portalLinkStatus = document.getElementById('portal-link-status') as HTMLElement;
  private glbPackStatus = document.getElementById('glb-pack-status') as HTMLElement;
  private btnImportGlb = document.getElementById('btn-import-glb') as HTMLButtonElement;
  private inputGlbFile = document.getElementById('input-glb-file') as HTMLInputElement;
  private btnNewIsland = document.getElementById('btn-new-island') as HTMLButtonElement;
  private btnScanRoom = document.getElementById('btn-scan-room') as HTMLButtonElement;
  private btnVoiceToggle = document.getElementById('btn-voice-toggle') as HTMLButtonElement;
  private voiceLabel = document.getElementById('voice-label') as HTMLElement;
  private btnMuteToggle = document.getElementById('btn-mute-toggle') as HTMLButtonElement;
  private btnFinaleRestore = document.getElementById('btn-finale-restore') as HTMLButtonElement;

  private roomQuickDivider = document.getElementById('room-quick-divider') as HTMLElement;
  private roomQuickGroup = document.getElementById('room-quick-group') as HTMLElement;

  private hudAnchorCount = document.getElementById('hud-anchor-count') as HTMLElement;
  private reticleRing = document.getElementById('reticle-ring') as HTMLElement;
  private reticleTarget = document.getElementById('reticle-target') as HTMLElement;
  private chargeMeter = document.getElementById('charge-meter') as HTMLElement;
  private chargeLabel = document.getElementById('charge-label') as HTMLElement;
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
    this.btnArenaSwitch.addEventListener('click', () => this.callbacks.onToggleArena());
    this.btnNewIsland.addEventListener('click', () => this.callbacks.onNewIslandOrRestore());
    this.btnScanRoom.addEventListener('click', () => this.callbacks.onSemanticCommand('rescan-room'));

    this.btnHandToggle.addEventListener('click', () => {
      const isOn = this.callbacks.onToggleHands();
      this.btnHandToggle.setAttribute('aria-pressed', String(isOn));
      this.btnHandToggle.textContent = isOn ? 'HAND CONTROL: ON' : 'HAND CONTROL: OFF';
    });

    this.btnVoiceToggle.addEventListener('click', () => this.callbacks.onToggleVoice());
    this.btnMuteToggle.addEventListener('click', () => this.callbacks.onToggleMute());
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

    this.btnImportGlb.addEventListener('click', () => {
      this.inputGlbFile.click();
    });

    this.inputGlbFile.addEventListener('change', () => {
      const file = this.inputGlbFile.files?.[0];
      if (file) {
        this.callbacks.onImportGLBFile(file);
        this.hidePlacesPopover();
      }
      this.inputGlbFile.value = '';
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

  public hidePlacesPopover(): void {
    try {
      (this.placesPopover as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
    } catch {
      // noop
    }
  }

  public setGLBPackStatus(loadedCount: number): void {
    this.glbPackStatus.textContent = `${loadedCount} Free CC0 Stylized .GLB Models Active (Quaternius CC0)`;
  }

  public setPortalLinkStatus(statusText: string): void {
    this.portalLinkStatus.textContent = `PORTAL LINK · ${statusText.toUpperCase()}`;
  }

  public renderPlaces(places: OpenWorldPlace[]): void {
    const discoveredCount = places.filter((p) => p.discovered).length;
    this.placesBadgeLabel.textContent = `PLACES ${discoveredCount}/${places.length}`;

    this.placesList.innerHTML = '';
    for (const p of places) {
      const card = document.createElement('div');
      card.className = 'place-card';
      card.dataset.discovered = String(p.discovered);

      const meta = document.createElement('div');
      meta.className = 'place-meta';

      const titleRow = document.createElement('div');
      titleRow.className = 'place-title-row';

      const nameEl = document.createElement('span');
      nameEl.textContent = p.name;
      const badgeEl = document.createElement('span');
      badgeEl.className = 'place-badge';
      badgeEl.textContent = p.discovered ? 'FOUND' : 'EXPLORE';
      titleRow.append(nameEl, badgeEl);

      const subEl = document.createElement('div');
      subEl.className = 'place-sub';
      subEl.textContent = p.subtitle;

      meta.append(titleRow, subEl);

      const actions = document.createElement('div');
      actions.className = 'place-actions';

      const btnPortal = document.createElement('button');
      btnPortal.type = 'button';
      btnPortal.className = 'place-btn';
      btnPortal.textContent = 'Open Portal';
      btnPortal.dataset.placePortal = p.id;
      btnPortal.addEventListener('click', () => {
        this.callbacks.onOpenPortalToPlace(p.id);
        this.hidePlacesPopover();
      });

      const btnWarp = document.createElement('button');
      btnWarp.type = 'button';
      btnWarp.className = 'place-btn place-btn-warp';
      btnWarp.textContent = 'Warp';
      btnWarp.dataset.placeWarp = p.id;
      btnWarp.addEventListener('click', () => {
        this.callbacks.onWarpToPlace(p.id);
        this.hidePlacesPopover();
      });

      actions.append(btnPortal, btnWarp);
      card.append(meta, actions);
      this.placesList.append(card);
    }
  }

  private renderStep(stepIndex: number): void {
    this.currentStep = stepIndex;
    this.slides.forEach((slide, i) => {
      slide.hidden = i !== stepIndex;
    });
    this.btnObPrev.disabled = stepIndex === 0;
    this.btnObNext.textContent = stepIndex === this.slides.length - 1 ? 'Enter World' : 'Next';
    this.obCounter.textContent = `Step ${stepIndex + 1} of ${this.slides.length}`;
    this.obProgress.setAttribute('aria-valuenow', String(stepIndex + 1));
    this.obProgress.style.setProperty('--step-ratio', String((stepIndex + 1) / this.slides.length));
  }

  public applyCapabilities(caps: XRCapabilities): void {
    if (caps.supportsImmersiveAR || caps.supportsImmersiveVR) {
      this.capXr.textContent = caps.isQuestBrowser ? 'Quest 3 VR & AR Ready' : 'WebXR Ready';
      this.capXr.dataset.state = 'ready';
      this.btnEnterXr.textContent = 'Enter Meta Quest 3 WebXR';
      this.btnHudXr.hidden = false;
    } else {
      this.capXr.textContent = 'Desktop 3D Ready';
      this.capXr.dataset.state = 'fallback';
      this.btnEnterXr.textContent = 'Enter Quest 3 XR (Headset)';
    }

    this.capAnchors.textContent = caps.supportsImmersiveAR
      ? 'Anime VR · Spatial AR'
      : 'Anime Open World · Room Sim';
    this.capAnchors.dataset.state = caps.supportsImmersiveAR ? 'ready' : 'fallback';

    this.capVoice.textContent = caps.hasSpeechRecognition ? '25-Joint + Voice' : '25-Joint Hands';
    this.capVoice.dataset.state = caps.hasSpeechRecognition ? 'ready' : 'fallback';
    if (!caps.hasSpeechRecognition) {
      this.optVoice.checked = false;
      this.optVoice.disabled = true;
    }
  }

  public enterActiveView(arena: WorldArena): void {
    this.launchScreen.hidden = true;
    this.activeHud.hidden = false;
    this.setArenaUI(arena);
  }

  public setArenaUI(arena: WorldArena): void {
    const isIsland = arena === 'anime-island';
    this.arenaLabel.textContent = isIsland ? 'ARENA: OPEN WORLD' : 'ARENA: MY ROOM (AR)';
    this.btnNewIsland.textContent = isIsland ? 'NEW ISLAND' : 'RESTORE ROOM';
    this.btnPlacesPopover.hidden = !isIsland;
    this.btnScanRoom.hidden = isIsland;
    this.roomQuickDivider.hidden = isIsland;
    this.roomQuickGroup.hidden = isIsland;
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

  /** Shows and smoothly animates the reel-inspired bottom-center CHARGE bar! */
  public setChargeMeter(visible: boolean, ratio: number, label = 'CHARGE'): void {
    this.chargeMeter.hidden = !visible;
    if (!visible) return;
    this.chargeLabel.textContent = label;
    this.chargeMeter.style.setProperty('--charge', String(Math.max(0.04, Math.min(1, ratio))));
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

  public updateProgress(progress: OnboardingProgress, arena: WorldArena = 'anime-island'): void {
    document.getElementById('step-room')?.setAttribute('data-done', String(progress.roomLocked));
    document.getElementById('step-wind')?.setAttribute('data-done', String(progress.windSlashed));
    document.getElementById('step-damage')?.setAttribute('data-done', String(progress.surfaceDamaged));
    document.getElementById('step-portal')?.setAttribute('data-done', String(progress.portalOpened));
    document.getElementById('step-blackhole')?.setAttribute('data-done', String(progress.blackHoleTriggered));

    if (!progress.windSlashed) {
      this.cueText.innerHTML =
        arena === 'anime-island'
          ? 'Click repeatedly to <strong>Multi-Chop</strong> buildings, trees, warriors &amp; the sky — hold <kbd>E</kbd> for Triple Cleave'
          : 'Hold <kbd>E</kbd> (or 2-Hand Mid Pinch) to <strong>Straight Slice</strong> your room';
    } else if (!progress.surfaceDamaged) {
      this.cueText.innerHTML =
        'Hold <kbd>F</kbd> (or select <strong>Quake Fist</strong>) to fill CHARGE &amp; shatter the valley';
    } else if (!progress.portalOpened) {
      this.cueText.innerHTML = 'Select <strong>Portal</strong> &amp; click any cliff or wall to anchor a rift';
    } else if (!progress.blackHoleTriggered) {
      this.cueText.innerHTML = 'Press <kbd>B</kbd> (or tap <strong>Black Hole</strong>) to 360°-scan &amp; sink into space';
    } else {
      this.cueText.innerHTML =
        arena === 'anime-island'
          ? 'All moves mastered — tap <strong>NEW ISLAND</strong> or switch to <strong>MY ROOM (AR)</strong>'
          : 'All moves mastered — tap <strong>Scan Room</strong> or switch to <strong>ANIME ISLAND</strong>';
    }
  }

  public setFinaleBannerVisible(visible: boolean): void {
    this.finaleBanner.hidden = !visible;
  }

  public showToast(message: string, durationMs = 2800): void {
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
