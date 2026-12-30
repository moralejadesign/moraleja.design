"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { ArrowLeft, Minus, Plus } from "lucide-react";
import { ImageViewer, type GalleryAsset } from "@/components/image-viewer";
import { ExploreEngine, type ExploreMode, type ScreenRect } from "./engine";

const MODES: { value: ExploreMode; label: string }[] = [
  { value: "wall", label: "Wall" },
  { value: "drift", label: "Drift" },
];

/** Longest wait for the full-size picture before showing the viewer anyway */
const VIEWER_TIMEOUT = 2500;

interface GalleryExploreProps {
  assets: GalleryAsset[];
  mode: ExploreMode;
  onModeChange: (mode: ExploreMode) => void;
  onExit: () => void;
  viewing: GalleryAsset | null;
  onOpen: (assetId: number) => void;
  onNavigate: (assetId: number) => void;
  onCloseViewer: () => void;
}

export function GalleryExplore({
  assets,
  mode,
  onModeChange,
  onExit,
  viewing,
  onOpen,
  onNavigate,
  onCloseViewer,
}: GalleryExploreProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const mediaRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<ExploreEngine | null>(null);

  const [progress, setProgress] = useState({ loaded: 0, total: assets.length });
  const [ready, setReady] = useState(false);
  const [hoveredId, setHoveredId] = useState<number | null>(null);
  // The viewer mounts hidden while the piece flies to its place. A direct link has no flight.
  const [revealed, setRevealed] = useState(true);
  const [aspect, setAspect] = useState<number>();
  const viewerLoaded = useRef<(() => void) | null>(null);
  const flying = useRef(false);

  // The engine lives as long as the overlay; it reads the latest callbacks through this ref
  const initial = useRef({ assets, mode });
  const callbacks = useRef({ onOpen, onExit });
  useEffect(() => {
    callbacks.current = { onOpen, onExit };
  });

  useEffect(() => {
    const container = stageRef.current;
    if (!container) return;
    let engine: ExploreEngine;
    try {
      engine = new ExploreEngine({
        container,
        assets: initial.current.assets,
        mode: initial.current.mode,
        onProgress: (loaded, total) => setProgress({ loaded, total }),
        onReady: () => setReady(true),
        onHover: setHoveredId,
        onSelect: (assetId) => {
          flying.current = true;
          setAspect(engine.getAspect(assetId));
          setRevealed(false);
          callbacks.current.onOpen(assetId);
        },
      });
    } catch (error) {
      console.warn("Explore needs WebGL:", error);
      callbacks.current.onExit();
      return;
    }
    engineRef.current = engine;
    return () => {
      engineRef.current = null;
      engine.dispose();
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setMode(mode);
  }, [mode]);

  // Hold the page still underneath, and give focus back on the way out
  useEffect(() => {
    const { documentElement } = document;
    const previousFocus = document.activeElement;
    const previousOverflow = documentElement.style.overflow;
    documentElement.style.overflow = "hidden";
    rootRef.current?.focus({ preventScroll: true });
    return () => {
      documentElement.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
    };
  }, []);

  // Fly out when a piece opens, back in when it closes
  const viewingId = viewing?.id ?? null;
  const lastViewed = useRef<{ id: number; rect: ScreenRect | null } | null>(null);
  useLayoutEffect(() => {
    const engine = engineRef.current;
    if (viewingId === null) {
      const last = lastViewed.current;
      lastViewed.current = null;
      flying.current = false;
      engine?.setPaused(false);
      if (last?.rect) engine?.hold(last.id, last.rect);
      engine?.land();
      return;
    }

    const rect = mediaRef.current?.getBoundingClientRect() ?? null;
    lastViewed.current = { id: viewingId, rect };
    if (!flying.current || !engine || !rect) return;
    flying.current = false;

    let cancelled = false;
    const loaded = new Promise<void>((resolve) => {
      viewerLoaded.current = resolve;
      setTimeout(resolve, VIEWER_TIMEOUT);
    });
    void Promise.all([engine.fly(viewingId, rect), loaded]).then(() => {
      if (!cancelled) setRevealed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [viewingId]);

  // Nothing to draw once the viewer covers the canvas
  useEffect(() => {
    if (viewingId === null || !revealed) return;
    const timer = setTimeout(() => engineRef.current?.setPaused(true), 300);
    return () => clearTimeout(timer);
  }, [viewingId, revealed]);

  const handleViewerLoad = useCallback(() => viewerLoaded.current?.(), []);

  const handleNavigate = (assetId: number) => {
    setAspect(engineRef.current?.getAspect(assetId));
    setRevealed(true);
    onNavigate(assetId);
  };

  const handleExiting = () => {
    const rect = mediaRef.current?.getBoundingClientRect();
    if (viewingId === null || !rect) return;
    lastViewed.current = { id: viewingId, rect };
    // Drawn underneath before the viewer fades, so the same piece shows through
    engineRef.current?.hold(viewingId, rect);
    engineRef.current?.setPaused(false);
  };

  useEffect(() => {
    if (viewingId !== null) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const engine = engineRef.current;
      switch (event.key) {
        case "Escape":
          return onExit();
        case "ArrowLeft":
          engine?.panBy(6, 0);
          break;
        case "ArrowRight":
          engine?.panBy(-6, 0);
          break;
        case "ArrowUp":
          engine?.panBy(0, -6);
          break;
        case "ArrowDown":
          engine?.panBy(0, 6);
          break;
        case "+":
        case "=":
          engine?.zoomBy(1.5);
          break;
        case "-":
          engine?.zoomBy(-1.5);
          break;
        default:
          return;
      }
      event.preventDefault();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [viewingId, onExit]);

  const placeLabel = (event: MouseEvent) => {
    const label = labelRef.current;
    if (!label) return;
    const x = Math.min(event.clientX + 14, window.innerWidth - label.offsetWidth - 12);
    const y = Math.min(event.clientY + 20, window.innerHeight - label.offsetHeight - 12);
    label.style.transform = `translate(${x}px, ${y}px)`;
  };

  const hovered = hoveredId === null ? null : assets.find((a) => a.id === hoveredId);
  const hoveredText = hovered?.title || hovered?.projectTitle;
  const chrome = "rounded-lg border border-border bg-background/80 text-sm backdrop-blur-md";
  const control =
    "flex h-8 items-center rounded-md transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

  return (
    <>
      <div
        ref={rootRef}
        role="dialog"
        aria-modal="true"
        aria-label="Explore the gallery"
        tabIndex={-1}
        // m-0!: the gallery's space-y margin would shorten the overlay
        className="fixed inset-0 z-[90] m-0! select-none overflow-hidden bg-background outline-none animate-in fade-in duration-300"
        onPointerMove={placeLabel}
        onWheel={placeLabel}
      >
        <div ref={stageRef} className="absolute inset-0" />

        {!ready && (
          <div
            role="status"
            className="pointer-events-none absolute inset-0 flex items-center justify-center font-mono text-xs text-muted-foreground"
          >
            Hanging the work {progress.loaded}/{progress.total}
          </div>
        )}

        <div
          ref={labelRef}
          aria-hidden="true"
          className={`pointer-events-none absolute left-0 top-0 flex max-w-[320px] gap-2 rounded-sm bg-background/90 px-2 py-1 text-xs transition-opacity duration-150 ${
            hoveredText && viewingId === null ? "opacity-100" : "opacity-0"
          }`}
        >
          <span className="truncate">{hoveredText}</span>
          {hovered?.title && hovered.projectTitle && hovered.projectTitle !== hovered.title && (
            <span className="shrink-0 text-muted-foreground">{hovered.projectTitle}</span>
          )}
        </div>

        <button
          type="button"
          onClick={onExit}
          className={`${chrome} ${control} absolute left-4 top-4 gap-1.5 px-3 text-muted-foreground`}
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Gallery
        </button>

        <div
          className={`${chrome} absolute bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 flex -translate-x-1/2 items-center gap-0.5 p-1 text-muted-foreground`}
        >
          {MODES.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onClick={() => onModeChange(value)}
              className={`${control} px-3 ${mode === value ? "bg-secondary text-foreground" : ""}`}
            >
              {label}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
          <button
            type="button"
            aria-label="Move closer"
            onClick={() => engineRef.current?.zoomBy(2)}
            className={`${control} w-8 justify-center`}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="Move away"
            onClick={() => engineRef.current?.zoomBy(-2)}
            className={`${control} w-8 justify-center`}
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {viewing && (
        <ImageViewer
          asset={viewing}
          assets={assets}
          onClose={onCloseViewer}
          onNavigate={handleNavigate}
          concealed={!revealed}
          aspect={aspect}
          mediaRef={mediaRef}
          onMediaLoad={handleViewerLoad}
          onExiting={handleExiting}
        />
      )}
    </>
  );
}
