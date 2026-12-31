"use client";

import {
  createContext,
  useContext,
  useRef,
  useState,
  useCallback,
  useEffect,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import {
  createClient,
  AnamEvent,
  ConnectionClosedCode,
} from "@anam-ai/js-sdk";
import type { AnamClient, ToolCallStartedPayload } from "@anam-ai/js-sdk";

type ConnectionState = "idle" | "connecting" | "connected" | "error";

interface AnamContextValue {
  connectionState: ConnectionState;
  error: string | null;
  lastToolCall: string | null;
  startSession: () => Promise<void>;
  stopSession: () => void;
}

const AnamContext = createContext<AnamContextValue | null>(null);

export function useAnam() {
  const context = useContext(AnamContext);
  if (!context) {
    throw new Error("useAnam must be used within an AnamProvider");
  }
  return context;
}

const VALID_PAGES = ["home", "pricing", "features", "contact"] as const;
type ValidPage = (typeof VALID_PAGES)[number];

function isValidPage(page: string): page is ValidPage {
  return VALID_PAGES.includes(page as ValidPage);
}

async function fetchSessionToken(): Promise<string> {
  const response = await fetch("/api/session-token", { method: "POST" });
  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || "Failed to get session token");
  }
  const { sessionToken } = await response.json();
  return sessionToken;
}

interface AnamProviderProps {
  children: ReactNode;
}

export function AnamProvider({ children }: AnamProviderProps) {
  const router = useRouter();
  const [connectionState, setConnectionState] =
    useState<ConnectionState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [lastToolCall, setLastToolCall] = useState<string | null>(null);
  const clientRef = useRef<AnamClient | null>(null);
  const attemptRef = useRef(0);

  // Also cancels a start that is still waiting for its token
  const closeClient = useCallback(() => {
    attemptRef.current += 1;
    const client = clientRef.current;
    clientRef.current = null;
    client?.stopStreaming().catch(console.error);
  }, []);

  const handleToolEvent = useCallback(
    async ({ arguments: args }: ToolCallStartedPayload) => {
      const page = String(args.page);

      if (!isValidPage(page)) {
        throw new Error(`Invalid page: ${page}`);
      }

      setLastToolCall(`Navigating to ${page}...`);

      // Navigate after a brief delay so the user sees the feedback
      setTimeout(() => {
        const path = page === "home" ? "/" : `/${page}`;
        router.push(path);
        // Clear the tool call message after navigation
        setTimeout(() => setLastToolCall(null), 1000);
      }, 500);
    },
    [router]
  );

  const startSession = useCallback(async () => {
    closeClient();
    const attempt = attemptRef.current;
    const isCurrent = () => attemptRef.current === attempt;
    setConnectionState("connecting");
    setError(null);
    setLastToolCall(null);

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

      client.registerToolCallHandler("navigate_to_page", {
        onStart: handleToolEvent,
      });

      client.addListener(AnamEvent.CONNECTION_CLOSED, (reason, details) => {
        if (!isCurrent()) return;
        closeClient();
        if (reason !== ConnectionClosedCode.NORMAL) {
          setError(details || `Connection closed: ${reason}`);
          setConnectionState("error");
        } else {
          setConnectionState("idle");
        }
      });

      await client.streamToVideoElement("avatar-video");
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
  }, [closeClient, handleToolEvent]);

  const stopSession = useCallback(() => {
    closeClient();
    setConnectionState("idle");
    setLastToolCall(null);
  }, [closeClient]);

  // Cleanup on unmount (only when the entire app unmounts, not on navigation)
  useEffect(() => closeClient, [closeClient]);

  return (
    <AnamContext.Provider
      value={{
        connectionState,
        error,
        lastToolCall,
        startSession,
        stopSession,
      }}
    >
      {children}
    </AnamContext.Provider>
  );
}
