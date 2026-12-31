"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import {
  createClient,
  AnamEvent,
  ConnectionClosedCode,
} from "@anam-ai/js-sdk";
import type { AnamClient, Message } from "@anam-ai/js-sdk";

type ConnectionState = "idle" | "connecting" | "connected" | "error";

async function fetchSessionToken(): Promise<string> {
  const response = await fetch("/api/session-token", { method: "POST" });
  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || "Failed to get session token");
  }
  const { sessionToken } = await response.json();
  return sessionToken;
}

async function streamLLMResponse(
  messages: Message[],
  signal: AbortSignal
): Promise<ReadableStream<Uint8Array>> {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages }),
    signal,
  });

  if (!response.ok || !response.body) {
    throw new Error("Failed to get LLM response");
  }

  return response.body;
}

function setupEventListeners(
  client: AnamClient,
  handlers: {
    onConnected: () => void;
    onDisconnected: () => void;
    onError: (message: string) => void;
    onMessagesUpdated: (messages: Message[]) => void;
    onUserSpeechStarted: () => void;
    onReplyInterrupted: (correlationId: string) => void;
    onReplyNotDelivered: (correlationId: string) => void;
  }
) {
  client.addListener(AnamEvent.CONNECTION_ESTABLISHED, handlers.onConnected);

  client.addListener(AnamEvent.MESSAGE_HISTORY_UPDATED, handlers.onMessagesUpdated);

  client.addListener(AnamEvent.USER_SPEECH_STARTED, handlers.onUserSpeechStarted);

  client.addListener(AnamEvent.TALK_STREAM_INTERRUPTED, handlers.onReplyInterrupted);

  // This can arrive up to a few seconds after the last chunk was sent
  client.addListener(AnamEvent.MESSAGE_DELIVERY_FAILED, ({ correlationId }) =>
    handlers.onReplyNotDelivered(correlationId)
  );

  client.addListener(AnamEvent.CONNECTION_CLOSED, (reason, details) => {
    if (reason !== ConnectionClosedCode.NORMAL) {
      handlers.onError(details || `Connection closed: ${reason}`);
    } else {
      handlers.onDisconnected();
    }
  });
}

// The LLM reply on its way to the avatar. It has a correlation ID once the avatar has some of it.
type Reply = { controller: AbortController; correlationId?: string };

async function speakReply(client: AnamClient, messages: Message[], reply: Reply) {
  const { signal } = reply.controller;
  const responseStream = await streamLLMResponse(messages, signal);
  const reader = responseStream.getReader();
  const decoder = new TextDecoder();

  // Create a talk stream to send chunks to the avatar
  const talkStream = client.createTalkMessageStream();

  while (true) {
    const { done, value } = await reader.read();
    signal.throwIfAborted();
    if (done) break;

    reply.correlationId = talkStream.getCorrelationId();
    await talkStream.streamMessageChunk(decoder.decode(value, { stream: true }), false);
  }

  if (!reply.correlationId) throw new Error("The LLM returned no text");
  await talkStream.endMessage();
}

export function CustomLLMPlayer() {
  const [connectionState, setConnectionState] =
    useState<ConnectionState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [isResponding, setIsResponding] = useState(false);
  const clientRef = useRef<AnamClient | null>(null);
  const lastProcessedUserMessageId = useRef<string | null>(null);
  const currentReply = useRef<Reply | null>(null);
  const sessionNumber = useRef(0);

  const stopReply = useCallback(() => {
    currentReply.current?.controller.abort();
    currentReply.current = null;
    setIsResponding(false);
  }, []);

  const handleMessagesUpdated = useCallback(async (messages: Message[]) => {
    setMessages([...messages]);

    // Find the latest user message
    const latestUserMessage = [...messages].reverse().find((m) => m.role === "user");
    if (!latestUserMessage) return;

    // Skip if we've already processed this message
    if (latestUserMessage.id === lastProcessedUserMessageId.current) return;
    lastProcessedUserMessageId.current = latestUserMessage.id;

    const client = clientRef.current;
    if (!client) return;

    // Drop a reply to an earlier message if it's still on its way
    stopReply();
    const reply: Reply = { controller: new AbortController() };
    currentReply.current = reply;

    setError(null);
    setIsResponding(true);

    try {
      await speakReply(client, messages, reply);
    } catch (err) {
      // Stopped on purpose, or already reported
      if (reply.controller.signal.aborted) return;
      console.error("Error speaking the LLM response:", err);
      stopReply();
      setError("Failed to respond");
    } finally {
      // A newer message may already have a reply on the way
      if (currentReply.current === reply) setIsResponding(false);
    }
  }, [stopReply]);

  // Also stops a client whose connection failed, which would otherwise keep the microphone
  const closeClient = useCallback(() => {
    sessionNumber.current += 1;
    stopReply();
    const client = clientRef.current;
    clientRef.current = null;
    client?.stopStreaming().catch(console.error);
  }, [stopReply]);

  const startSession = useCallback(async () => {
    closeClient();
    const thisSession = sessionNumber.current;
    const isCurrent = () => sessionNumber.current === thisSession;
    setConnectionState("connecting");
    setError(null);
    setMessages([]);
    lastProcessedUserMessageId.current = null;

    let startedClient: AnamClient | null = null;
    try {
      const sessionToken = await fetchSessionToken();
      if (!isCurrent()) return;
      const client = createClient(sessionToken);
      clientRef.current = client;
      startedClient = client;

      // Ignore events from a session we've already closed
      const ifCurrent =
        <Args extends unknown[]>(handler: (...args: Args) => void) =>
        (...args: Args) => {
          if (isCurrent()) handler(...args);
        };

      setupEventListeners(client, {
        onConnected: ifCurrent(() => setConnectionState("connected")),
        onDisconnected: ifCurrent(() => {
          closeClient();
          setConnectionState("idle");
        }),
        onError: ifCurrent((message: string) => {
          closeClient();
          setError(message);
          setConnectionState("error");
        }),
        onMessagesUpdated: ifCurrent(handleMessagesUpdated),
        onUserSpeechStarted: ifCurrent(() => {
          const hadStarted = Boolean(currentReply.current?.correlationId);
          stopReply();
          // Anam interrupts the avatar itself, but can miss a first chunk that is still on its way
          if (hadStarted) client.interruptPersona();
        }),
        onReplyInterrupted: ifCurrent((correlationId: string) => {
          if (correlationId === currentReply.current?.correlationId) stopReply();
        }),
        onReplyNotDelivered: ifCurrent((correlationId: string) => {
          if (correlationId !== currentReply.current?.correlationId) return;
          stopReply();
          setError("Part of the reply wasn't delivered");
        }),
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
  }, [closeClient, handleMessagesUpdated, stopReply]);

  const stopSession = useCallback(() => {
    closeClient();
    setConnectionState("idle");
  }, [closeClient]);

  useEffect(() => closeClient, [closeClient]);

  return (
    <div className="flex flex-col gap-6 w-full max-w-4xl mx-auto">
      {/* Video container */}
      <div className="relative aspect-[3/2] bg-black rounded-lg overflow-hidden">
        <video
          id="avatar-video"
          autoPlay
          playsInline
          className="w-full h-full object-cover"
        />

        {connectionState === "idle" && (
          <div className="absolute inset-0 flex items-center justify-center bg-gray-900">
            <button
              onClick={startSession}
              className="px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors font-medium"
            >
              Start conversation
            </button>
          </div>
        )}

        {connectionState === "connecting" && (
          <div className="absolute inset-0 flex items-center justify-center bg-gray-900">
            <div className="text-white">Connecting...</div>
          </div>
        )}

        {connectionState === "error" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-gray-900 gap-4">
            <div className="text-red-400">{error}</div>
            <button
              onClick={startSession}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
            >
              Try again
            </button>
          </div>
        )}

        {connectionState === "connected" && (
          <div className="absolute top-4 right-4 flex items-center gap-2">
            {isResponding && (
              <span className="px-2 py-1 bg-yellow-600 text-white text-xs rounded">
                Thinking...
              </span>
            )}
            <button
              onClick={stopSession}
              className="px-3 py-1.5 bg-red-600 text-white text-sm rounded hover:bg-red-700 transition-colors"
            >
              End session
            </button>
          </div>
        )}
      </div>

      {/* Conversation history */}
      {connectionState === "connected" && (
        <div className="h-48 overflow-y-auto bg-white rounded-lg border p-4 space-y-3">
          {messages.length === 0 ? (
            <p className="text-gray-500 text-sm">
              Start speaking to have a conversation...
            </p>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`text-sm ${
                  msg.role === "user" ? "text-blue-700" : "text-gray-800"
                }`}
              >
                <span className="font-medium">
                  {msg.role === "user" ? "You" : "Assistant"}:
                </span>{" "}
                {msg.content}
              </div>
            ))
          )}
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        </div>
      )}
    </div>
  );
}
