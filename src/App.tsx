import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { audio } from './audio/audio.ts';
import { botUsesWorker, installBotController } from './game/botController.ts';
import { displayTurn, useGameStore } from './game/gameState.ts';
import { isValidLobbyCode } from './net/lobbyProtocol.ts';
import { cancelLobby, createLobby, joinLobby, lobbyDebugInfo, readSavedSeat, resetLobby, resumeSavedLobby, setJoinCode, useLobbyStore } from './net/lobby.ts';
import { battleDebug } from './scene/BattleDirector.tsx';
import { timeControl } from './scene/timeControl.ts';
import { GameCanvas } from './scene/GameCanvas.tsx';
import { sceneRefs } from './scene/sceneRefs.ts';
import { useAssetPreloader } from './scene/useAssetPreloader.ts';
import { squareToWorld } from './utils/boardCoordinates.ts';
import { Hud } from './ui/Hud.tsx';
import { LoadingScreen } from './ui/LoadingScreen.tsx';
import { MainMenu } from './ui/MainMenu.tsx';
import { readInviteCode } from './ui/MenuPanels.tsx';
import { ModalHost } from './ui/Modals.tsx';
import { NoticeBanner } from './ui/NoticeBanner.tsx';
import { PromotionModal } from './ui/PromotionModal.tsx';
import { useUiStore } from './ui/uiState.ts';
import { VictoryOverlay } from './ui/VictoryOverlay.tsx';

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/** Publishes a read-only snapshot and a few actions for automated play-testing. */
function installDebugHandle() {
  const w = window as unknown as Record<string, unknown>;
  const snapshot = () => {
    const s = useGameStore.getState();
    return {
      phase: s.phase,
      turn: s.status.turn,
      displayTurn: displayTurn(s),
      history: s.history.map((h) => h.san),
      fen: s.chess.fen(),
      selected: s.selected,
      legalTargets: s.legalTargets,
      activeSequence: s.activeSequence
        ? {
            id: s.activeSequence.id,
            kind: s.activeSequence.kind,
            duration: s.activeSequence.duration,
            move: s.activeSequence.move.san,
            t: battleDebug.id === s.activeSequence.id ? battleDebug.t : 0,
            phase: battleDebug.id === s.activeSequence.id ? battleDebug.phase : 'action',
            anim: {
              attacker: battleDebug.id === s.activeSequence.id ? battleDebug.attackerAnim : '',
              defender: battleDebug.id === s.activeSequence.id ? battleDebug.defenderAnim : '',
              secondary: battleDebug.id === s.activeSequence.id ? battleDebug.secondaryAnim : '',
              king: battleDebug.id === s.activeSequence.id ? battleDebug.kingAnim : '',
            },
            phases: s.activeSequence.phases,
            camera: s.activeSequence.camera,
            secondary: Boolean(s.activeSequence.secondary),
          }
        : null,
      cameraView: s.cameraView,
      cameraPreset: s.cameraPreset,
      showVictory: s.showVictory,
      notice: s.notice ? { kind: s.notice.kind, text: s.notice.text } : null,
      pendingPromotion: s.pendingPromotion,
      status: {
        inCheck: s.status.inCheck,
        isCheckmate: s.status.isCheckmate,
        isStalemate: s.status.isStalemate,
        isDraw: s.status.isDraw,
        isGameOver: s.status.isGameOver,
        reason: s.status.reason,
        winner: s.status.winner,
      },
      captured: s.captured,
      settings: s.settings,
      modal: useUiStore.getState().modal,
      panel: useUiStore.getState().panel,
      mode: s.mode,
      botLevel: s.botLevel,
      playerColor: s.playerColor,
      onlineColor: s.onlineColor,
      botThinking: s.botThinking,
      botWorker: botUsesWorker(),
      rematchRequested: s.rematchRequested,
      lobby: lobbyDebugInfo(),
    };
  };
  w.__WOK_DEBUG = snapshot();
  w.__WOK_SNAPSHOT = snapshot;
  w.__WOK_ACTIONS = {
    start: () => useGameStore.getState().startGame(),
    restart: () => useGameStore.getState().restart(),
    menu: () => useGameStore.getState().returnToMenu(),
    move: (from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n') => useGameStore.getState().attemptMove(from, to, promotion),
    select: (square: string) => useGameStore.getState().selectSquare(square),
    /** Resolve a SAN like "Qxd7+" against the live position and play it (used for long scripted lines). */
    moveSan: (san: string) => {
      const s = useGameStore.getState();
      const verbose = s.chess.moves({ verbose: true }) as unknown as Array<{ san: string; from: string; to: string; promotion?: string }>;
      const bare = (x: string) => x.replace(/[+#]$/, '');
      const m = verbose.find((x) => x.san === san || bare(x.san) === bare(san));
      if (!m) return 'illegal';
      return s.attemptMove(m.from as never, m.to as never, m.promotion as never);
    },
    choosePromotion: (piece: 'q' | 'r' | 'b' | 'n') => useGameStore.getState().choosePromotion(piece),
    cancelPromotion: () => useGameStore.getState().cancelPromotion(),
    /** Debug-only slow motion (1 = normal) so tests can capture mid-cinematic frames. */
    setTimeScale: (scale: number) => {
      timeControl.scale = Math.max(0.1, Math.min(1, Number(scale) || 1));
      return timeControl.scale;
    },
    skipSequence: () => {
      const s = useGameStore.getState();
      if (s.activeSequence) s.completeSequence(s.activeSequence.id);
    },
    undo: () => useGameStore.getState().undo(),
    setSetting: (key: string, value: unknown) => (useGameStore.getState().setSetting as (k: string, v: unknown) => void)(key, value),
    setCameraPreset: (preset: 'default' | 'tactical' | 'dramatic') => useGameStore.getState().setCameraPreset(preset),
    setCameraView: (view: 'board' | 'combat' | 'victory' | 'menu', focus?: [number, number]) => useGameStore.getState().setCameraView(view, focus),
    openModal: (modal: 'howto' | 'settings' | 'credits') => useUiStore.getState().openModal(modal),
    closeModal: () => useUiStore.getState().closeModal(),
    openPanel: (panel: 'solo' | 'lobby') => useUiStore.getState().openPanel(panel),
    closePanel: () => useUiStore.getState().closePanel(),
    /** Solo mode against the bot. */
    startSolo: (level: 'low' | 'medium' | 'expert', color: 'w' | 'b' = 'w') => useGameStore.getState().startSolo(level, color),
    /** Online lobby controls (used by the automated tests; the UI calls the same functions). */
    lobbyCreate: (name?: string) => {
      useUiStore.getState().openPanel('lobby');
      createLobby(name);
    },
    lobbyJoin: (code: string, name?: string) => {
      useUiStore.getState().openPanel('lobby');
      return joinLobby(code, name);
    },
    lobbyCancel: () => cancelLobby(),
    lobbyReset: () => resetLobby(),
    lobbyResume: () => resumeSavedLobby(),
    requestRematch: () => useGameStore.getState().requestRematch(),
    acceptRematch: () => useGameStore.getState().acceptRematch(),
    /** Projects a board square to viewport pixels so tests can click the real canvas. */
    squareToScreen: (square: string, y = 0.06) => {
      const cam = sceneRefs.camera;
      const canvas = sceneRefs.canvas;
      if (!cam || !canvas) return null;
      const [x, , z] = squareToWorld(square, y);
      const v = new THREE.Vector3(x, y, z).project(cam);
      const rect = canvas.getBoundingClientRect();
      return { x: rect.left + (v.x * 0.5 + 0.5) * rect.width, y: rect.top + (-v.y * 0.5 + 0.5) * rect.height, ndcZ: v.z };
    },
  };
  const update = () => {
    w.__WOK_DEBUG = snapshot();
  };
  const unsubGame = useGameStore.subscribe(update);
  const unsubUi = useUiStore.subscribe(update);
  const unsubLobby = useLobbyStore.subscribe(update);
  return () => {
    unsubGame();
    unsubUi();
    unsubLobby();
  };
}

export default function App() {
  const phase = useGameStore((s) => s.phase);
  const settings = useGameStore((s) => s.settings);
  const historyLength = useGameStore((s) => s.history.length);
  const assets = useAssetPreloader();

  const [minElapsed, setMinElapsed] = useState(false);
  const [loadingVisible, setLoadingVisible] = useState(true);
  const startedAtRef = useRef(Date.now());

  // Keep the loading screen up long enough to read, then fade it out.
  useEffect(() => {
    const t = window.setTimeout(() => setMinElapsed(true), 1200);
    return () => window.clearTimeout(t);
  }, []);

  const ready = assets.ready && minElapsed;

  useEffect(() => {
    if (ready) {
      const t = window.setTimeout(() => setLoadingVisible(false), 700);
      return () => window.clearTimeout(t);
    }
    setLoadingVisible(true);
    return undefined;
  }, [ready]);

  // Audio: push settings, pick the music scene, unlock on the first user gesture.
  useEffect(() => {
    audio.setSettings({ sound: settings.sound, music: settings.music, sfxVolume: settings.sfxVolume, musicVolume: settings.musicVolume });
  }, [settings.sound, settings.music, settings.sfxVolume, settings.musicVolume]);

  useEffect(() => {
    audio.setMusicScene(phase === 'menu' ? 'menu' : 'battle');
  }, [phase]);

  useEffect(() => {
    const unlock = () => {
      void audio.unlock();
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    window.addEventListener('touchstart', unlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      window.removeEventListener('touchstart', unlock);
    };
  }, []);

  // Track when a fresh battle begins so the victory screen can report its length.
  useEffect(() => {
    if (phase === 'playing' && historyLength === 0) startedAtRef.current = Date.now();
  }, [phase, historyLength]);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const ui = useUiStore.getState();
      const game = useGameStore.getState();

      if (event.key === 'Escape') {
        if (ui.modal) {
          ui.closeModal();
          return;
        }
        if (game.pendingPromotion) {
          game.cancelPromotion();
          return;
        }
        if (game.selected) game.selectSquare(game.selected);
        return;
      }
      if (ui.modal) return;
      if (game.pendingPromotion) return;

      const key = event.key.toLowerCase();
      if (key === 'u') {
        event.preventDefault();
        game.undo();
      } else if (key === 'r') {
        if (game.phase === 'playing' || game.phase === 'gameover') {
          event.preventDefault();
          game.restart();
        }
      } else if (key === 'm') {
        game.setSetting('sound', !game.settings.sound);
      } else if (key === '1' || key === '2' || key === '3') {
        if (game.phase === 'playing' && !game.activeSequence) {
          game.setCameraPreset(key === '1' ? 'default' : key === '2' ? 'tactical' : 'dramatic');
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => installDebugHandle(), []);

  // Solo mode: the bot watches for its turn and replies through a Web Worker engine.
  useEffect(() => installBotController(), []);

  // Invite links (?lobby=CODE) and reload recovery: open the Lobby panel prefilled, and silently
  // rejoin the seat saved for this tab before the reload.
  const inviteHandled = useRef(false);
  useEffect(() => {
    if (!ready || phase !== 'menu' || inviteHandled.current) return;
    inviteHandled.current = true;
    const invite = readInviteCode();
    const seat = readSavedSeat();
    const resumeSeat = seat && (!invite || seat.code === invite) ? seat : null;
    if (resumeSeat) {
      useUiStore.getState().openPanel('lobby');
      setJoinCode(resumeSeat.code);
      resumeSavedLobby();
    } else if (invite && isValidLobbyCode(invite)) {
      useUiStore.getState().openPanel('lobby');
      setJoinCode(invite);
    }
    if (invite) {
      // Drop the query parameter so a later reload does not reopen the panel unexpectedly.
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('lobby');
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      } catch {
        // ignore
      }
    }
  }, [ready, phase]);

  return (
    <div className={`app phase-${phase}`} data-phase={phase}>
      <GameCanvas />
      <div className="vignette" aria-hidden="true" />

      {phase === 'menu' && ready ? <MainMenu /> : null}
      {phase !== 'menu' ? <Hud /> : null}

      <NoticeBanner />
      {phase !== 'menu' ? <PromotionModal /> : null}
      <VictoryOverlay startedAt={startedAtRef.current} />
      <ModalHost />

      {loadingVisible ? (
        <LoadingScreen
          leaving={ready}
          loaded={assets.loaded}
          total={assets.total}
          current={assets.current}
          glbCount={assets.glbCount}
          placeholderCount={assets.placeholderCount}
        />
      ) : null}
    </div>
  );
}
