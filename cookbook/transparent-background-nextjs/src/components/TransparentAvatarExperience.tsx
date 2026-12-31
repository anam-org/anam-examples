"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AnamEvent,
  ConnectionClosedCode,
  createClient,
} from "@anam-ai/js-sdk";
import type {
  AnamClient,
  ToolCallStartedPayload,
  Message,
} from "@anam-ai/js-sdk";
import {
  GreenScreenCanvas,
  type KeySettings,
} from "@/components/GreenScreenCanvas";

type ConnectionState = "idle" | "connecting" | "connected" | "error";
type SceneId = "docs" | "studio" | "product";

const videoElementId = "anam-hidden-video";

const scenes: Record<
  SceneId,
  {
    label: string;
    title: string;
    subtitle: string;
    className: string;
    style?: React.CSSProperties;
  }
> = {
  docs: {
    label: "Docs",
    title: "Transparent avatar on docs",
    subtitle: "A live avatar can sit inside the page instead of inside a box.",
    className: "scene-docs",
    style: {
      backgroundImage:
        "linear-gradient(90deg, rgba(0,0,0,.66), rgba(0,0,0,.18)), url('/anam-docs-background.jpg')",
    },
  },
  studio: {
    label: "Studio",
    title: "Drop into a live launch room",
    subtitle: "The same keyed stream can float over editorial or event pages.",
    className: "scene-studio",
  },
  product: {
    label: "Product",
    title: "Guide users through the interface",
    subtitle: "Client tools can change the page while the avatar keeps talking.",
    className: "scene-product",
  },
};

const defaultKeySettings: KeySettings = {
  minGreen: 36,
  greenBias: 0.96,
  softness: 28,
  spill: 0.45,
};

async function fetchSessionToken(): Promise<string> {
  const response = await fetch("/api/session-token", { method: "POST" });
  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Failed to get session token");
  }

  return data.sessionToken;
}

function isSceneId(value: unknown): value is SceneId {
  return value === "docs" || value === "studio" || value === "product";
}

export function TransparentAvatarExperience() {
  const [connectionState, setConnectionState] =
    useState<ConnectionState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [scene, setScene] = useState<SceneId>("docs");
  const [messages, setMessages] = useState<Message[]>([]);
  const [settings, setSettings] = useState<KeySettings>(defaultKeySettings);
  const [showControls, setShowControls] = useState(true);
  const [showRestoreControl, setShowRestoreControl] = useState(false);
  const clientRef = useRef<AnamClient | null>(null);
  const attemptRef = useRef(0);
  const restoreTimerRef = useRef<number | null>(null);

  // Also cancels a start that is still waiting for its token
  const closeClient = useCallback(() => {
    attemptRef.current += 1;
    const client = clientRef.current;
    clientRef.current = null;
    client?.stopStreaming().catch(console.error);
  }, []);

  const handleSceneTool = useCallback(async (payload: ToolCallStartedPayload) => {
    const requestedScene = payload.arguments.scene;
    if (isSceneId(requestedScene)) {
      setScene(requestedScene);
    }
  }, []);

  const startSession = useCallback(async () => {
    closeClient();
    const attempt = attemptRef.current;
    const isCurrent = () => attemptRef.current === attempt;
    setConnectionState("connecting");
    setError(null);
    setMessages([]);

    let startedClient: AnamClient | null = null;
    try {
      const sessionToken = await fetchSessionToken();
      if (!isCurrent()) return;
      const client = createClient(sessionToken);
      clientRef.current = client;
      startedClient = client;

      client.addListener(AnamEvent.CONNECTION_ESTABLISHED, () => {
        if (isCurrent()) setConnectionState("connected");
      });
      client.addListener(AnamEvent.MESSAGE_HISTORY_UPDATED, (updated) => {
        if (isCurrent()) setMessages(updated);
      });
      client.registerToolCallHandler("set_showcase_scene", {
        onStart: handleSceneTool,
      });
      client.addListener(AnamEvent.CONNECTION_CLOSED, (reason, details) => {
        if (!isCurrent()) return;
        closeClient();
        if (reason === ConnectionClosedCode.NORMAL) {
          setConnectionState("idle");
          return;
        }

        setError(details || `Connection closed: ${reason}`);
        setConnectionState("error");
      });

      await client.streamToVideoElement(videoElementId);
      // The SDK can't stop a session that is still starting, so stop it now
      if (!isCurrent()) client.stopStreaming().catch(console.error);
    } catch (err) {
      if (!isCurrent()) {
        // Left while starting, and then the start failed: release this client too
        startedClient?.stopStreaming().catch(console.error);
        return;
      }
      closeClient();
      setError(err instanceof Error ? err.message : "Failed to start session");
      setConnectionState("error");
    }
  }, [closeClient, handleSceneTool]);

  const stopSession = useCallback(() => {
    closeClient();
    setConnectionState("idle");
    setMessages([]);
  }, [closeClient]);

  const hideRestoreControlLater = useCallback(() => {
    if (restoreTimerRef.current) {
      window.clearTimeout(restoreTimerRef.current);
    }

    restoreTimerRef.current = window.setTimeout(() => {
      setShowRestoreControl(false);
    }, 1600);
  }, []);

  const enterCleanView = useCallback(() => {
    setShowControls(false);
    setShowRestoreControl(true);
    hideRestoreControlLater();
  }, [hideRestoreControlLater]);

  const showControlDock = useCallback(() => {
    if (restoreTimerRef.current) {
      window.clearTimeout(restoreTimerRef.current);
    }

    setShowRestoreControl(false);
    setShowControls(true);
  }, []);

  const revealRestoreControl = useCallback(() => {
    if (showControls) return;

    setShowRestoreControl(true);
    hideRestoreControlLater();
  }, [hideRestoreControlLater, showControls]);

  useEffect(() => closeClient, [closeClient]);

  useEffect(() => {
    if (showControls) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        showControlDock();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showControlDock, showControls]);

  useEffect(() => {
    return () => {
      if (restoreTimerRef.current) {
        window.clearTimeout(restoreTimerRef.current);
      }
    };
  }, []);

  const currentScene = scenes[scene];
  const isStreaming =
    connectionState === "connecting" || connectionState === "connected";

  return (
    <main
      className={`experience ${currentScene.className} ${
        showControls ? "" : "controls-hidden"
      }`}
      onPointerMove={revealRestoreControl}
      style={currentScene.style}
    >
      <section className="hero-shell" aria-label={currentScene.title}>
        <div className="avatar-layer" aria-live="polite">
          <GreenScreenCanvas
            videoElementId={videoElementId}
            fallbackImageSrc="/greenscreen-david.jpg"
            isStreaming={isStreaming}
            settings={settings}
          />
          <video
            id={videoElementId}
            autoPlay
            playsInline
            className="hidden-video"
          />
        </div>
      </section>

      {showControls ? (
        <aside className="control-dock" aria-label="Avatar controls">
          <div className="session-actions">
            {connectionState === "connected" ? (
              <button className="button button-light" onClick={stopSession}>
                End session
              </button>
            ) : (
              <button
                className="button button-light"
                disabled={connectionState === "connecting"}
                onClick={startSession}
              >
                {connectionState === "connecting"
                  ? "Connecting..."
                  : "Start conversation"}
              </button>
            )}
            <button
              className="button button-secondary"
              onClick={enterCleanView}
            >
              Clean view
            </button>
          </div>

          {error && <p className="error-message">{error}</p>}

          <div className="scene-switcher">
            {Object.entries(scenes).map(([id, item]) => (
              <button
                key={id}
                className={
                  scene === id ? "scene-button active" : "scene-button"
                }
                onClick={() => setScene(id as SceneId)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="media-row">
            <Image
              src="/greenscreen-david.jpg"
              alt="Green-screen avatar source"
              width={72}
              height={48}
            />
            <div>
              <span>Source</span>
              <strong>Green-screen custom avatar</strong>
            </div>
          </div>

          <label className="range-control">
            <span>Key strength</span>
            <input
              type="range"
              min="28"
              max="120"
              value={settings.minGreen}
              onChange={(event) =>
                setSettings((current) => ({
                  ...current,
                  minGreen: Number(event.target.value),
                }))
              }
            />
          </label>

          <label className="range-control">
            <span>Edge softness</span>
            <input
              type="range"
              min="18"
              max="90"
              value={settings.softness}
              onChange={(event) =>
                setSettings((current) => ({
                  ...current,
                  softness: Number(event.target.value),
                }))
              }
            />
          </label>

          <div className="transcript">
            {messages.slice(-3).map((message) => (
              <p key={message.id}>
                <strong>{message.role === "user" ? "You" : "Avatar"}</strong>
                {message.content}
              </p>
            ))}
            {messages.length === 0 && (
              <p>Say: change the background to studio.</p>
            )}
          </div>
        </aside>
      ) : (
        <button
          className={`restore-controls ${
            showRestoreControl ? "is-visible" : ""
          }`}
          onClick={showControlDock}
        >
          Controls
        </button>
      )}
    </main>
  );
}
