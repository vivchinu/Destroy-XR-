import type * as THREE from 'three';
import type { QuestXRSession, XRCapabilities } from '../types/xr';

export interface XRSessionCallbacks {
  onSessionStart: (session: QuestXRSession, isAR: boolean) => void;
  onSessionEnd: () => void;
  onStatus: (message: string) => void;
}

/**
 * Manages Meta Quest 3 WebXR capability detection, `immersive-ar` passthrough
 * session initialization with hand tracking, plane detection, mesh detection,
 * and spatial anchors, plus automatic `initiateRoomCapture()` invocation.
 */
export class XRSessionManager {
  private session: QuestXRSession | null = null;
  private isARSession = false;
  private roomCaptureAttempted = false;
  private sessionStartTime = 0;

  public async probeCapabilities(): Promise<XRCapabilities> {
    const ua = navigator.userAgent || '';
    const isQuestBrowser = /OculusBrowser|Quest|Meta/i.test(ua);
    const hasNavigatorXR = typeof navigator !== 'undefined' && 'xr' in navigator && navigator.xr != null;
    const isSecureContext = window.isSecureContext;

    let supportsImmersiveAR = false;
    let supportsImmersiveVR = false;

    if (hasNavigatorXR && navigator.xr) {
      try {
        supportsImmersiveAR = await navigator.xr.isSessionSupported('immersive-ar');
      } catch {
        supportsImmersiveAR = false;
      }
      try {
        supportsImmersiveVR = await navigator.xr.isSessionSupported('immersive-vr');
      } catch {
        supportsImmersiveVR = false;
      }
    }

    const win = window as unknown as Record<string, unknown>;
    const hasSpeechRecognition = Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
    const hasCameraAPI = Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

    return {
      hasNavigatorXR,
      supportsImmersiveAR,
      supportsImmersiveVR,
      isQuestBrowser,
      isSecureContext,
      hasSpeechRecognition,
      hasCameraAPI
    };
  }

  public getSession(): QuestXRSession | null {
    return this.session;
  }

  public isActive(): boolean {
    return this.session !== null;
  }

  public isPassthroughAR(): boolean {
    return this.isARSession;
  }

  /**
   * Starts a Meta Quest 3 Mixed Reality (`immersive-ar`) session with full
   * scene understanding (`plane-detection`, `mesh-detection`, `anchors`,
   * `hand-tracking`), falling back to `immersive-vr` if only VR is supported.
   */
  public async startSession(
    renderer: THREE.WebGLRenderer,
    callbacks: XRSessionCallbacks,
    preferredMode: 'immersive-ar' | 'immersive-vr' = 'immersive-ar'
  ): Promise<boolean> {
    if (!navigator.xr) {
      callbacks.onStatus('WebXR not detected — launching interactive 3D Experience.');
      return false;
    }

    const arSupported = await navigator.xr.isSessionSupported('immersive-ar').catch(() => false);
    const vrSupported = await navigator.xr.isSessionSupported('immersive-vr').catch(() => false);

    if (!arSupported && !vrSupported) {
      callbacks.onStatus('No XR headset detected — launching interactive 3D Experience.');
      return false;
    }

    let mode: XRSessionMode;
    if (preferredMode === 'immersive-vr' && vrSupported) {
      mode = 'immersive-vr';
    } else if (preferredMode === 'immersive-ar' && arSupported) {
      mode = 'immersive-ar';
    } else {
      mode = arSupported ? 'immersive-ar' : 'immersive-vr';
    }

    const isAR = mode === 'immersive-ar';
    const optionalFeatures = isAR
      ? [
          'local-floor',
          'bounded-floor',
          'hand-tracking',
          'plane-detection',
          'mesh-detection',
          'anchors',
          'hit-test',
          'depth-sensing'
        ]
      : ['local-floor', 'bounded-floor', 'hand-tracking'];

    try {
      const session = (await navigator.xr.requestSession(mode, {
        requiredFeatures: ['local-floor'],
        optionalFeatures
      })) as QuestXRSession;

      this.session = session;
      this.isARSession = isAR;
      this.roomCaptureAttempted = false;
      this.sessionStartTime = performance.now();

      renderer.xr.setReferenceSpaceType('local-floor');
      await renderer.xr.setSession(session);

      session.addEventListener('end', () => {
        this.session = null;
        this.isARSession = false;
        callbacks.onSessionEnd();
      });

      callbacks.onStatus(
        isAR
          ? 'Meta Quest 3 Passthrough MR active — scanning room planes & spatial anchors.'
          : 'Meta Quest 3 Immersive VR active — cel-shaded Anime Island ready.'
      );
      callbacks.onSessionStart(session, isAR);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onStatus(`Could not start XR session (${msg}). You can continue in Desktop Sandbox.`);
      return false;
    }
  }

  /**
   * Meta Quest Browser recommends waiting ~2.5s after session start before
   * checking `detectedPlanes`. If none exist, calling `initiateRoomCapture()`
   * launches Horizon OS Space Setup directly inside the MR session (once per session).
   */
  public maybeInitiateRoomCapture(detectedSurfaceCount: number, onStatus: (msg: string) => void): void {
    if (!this.session || !this.isARSession || this.roomCaptureAttempted) return;
    if (detectedSurfaceCount > 0) {
      this.roomCaptureAttempted = true;
      return;
    }

    const elapsed = performance.now() - this.sessionStartTime;
    if (elapsed < 2800) return;

    this.roomCaptureAttempted = true;
    if (typeof this.session.initiateRoomCapture === 'function') {
      onStatus('No scanned room detected yet — opening Quest Space Setup...');
      this.session.initiateRoomCapture().catch(() => {
        onStatus('Space Setup skipped — activating calibrated virtual room cage.');
      });
    }
  }

  public async triggerManualRoomCapture(onStatus: (msg: string) => void): Promise<void> {
    if (!this.session || typeof this.session.initiateRoomCapture !== 'function') {
      onStatus('Room rescan requested — refreshing spatial surfaces.');
      return;
    }
    try {
      this.roomCaptureAttempted = true;
      await this.session.initiateRoomCapture();
      onStatus('Quest 3 Room Capture complete.');
    } catch {
      onStatus('Room Capture is available once per Quest session.');
    }
  }

  public async endSession(): Promise<void> {
    if (this.session) {
      try {
        await this.session.end();
      } catch {
        this.session = null;
      }
    }
  }
}
