# Getting Started with Anam AI - Next.js Example

A simple Next.js application that demonstrates how to integrate an Anam AI persona into your web application.

## Prerequisites

- Node.js 22 or later, and [pnpm](https://pnpm.io/installation) 10 or later
- An Anam account with API access ([sign up at lab.anam.ai](https://lab.anam.ai))

## Setup

1. Install dependencies:

```bash
pnpm install
```

2. Copy the environment file and add your API key:

```bash
cp .env.example .env.local
```

Get your API key from [Anam Lab](https://lab.anam.ai) and add it to `.env.local`.

3. Run the development server:

```bash
pnpm dev
```

4. Open [http://localhost:3000](http://localhost:3000) in your browser.

This is a local demo. The session-token endpoint has no authentication or usage limits. Do not expose it publicly until you add both; anyone who can reach it can create sessions charged to your Anam account.

## Customizing your persona

Edit `src/config/persona.ts` to customize your avatar:

```typescript
export const personaConfig = {
  // Avatar appearance - the visual character
  avatarId: "edf6fdcb-acab-44b8-b974-ded72665ee26",

  // Voice - how the avatar sounds
  voiceId: "6bfbe25a-979d-40f3-a92b-5394170af54b",

  // LLM - the AI model powering conversations
  llmId: "a7cf662c-2ace-4de1-a21e-ef0fbf144bb7",

  // System prompt - defines personality and behavior
  systemPrompt: `You are a friendly AI assistant.`,
};
```

Browse available avatars and voices at [Anam Lab](https://lab.anam.ai).

## How it works

This example uses an **ephemeral persona** - the avatar configuration is defined entirely in code, so you don't need to create a persona in Anam Lab first.

### Session token generation (`src/app/api/session-token/route.ts`)

The API route generates a session token using your persona config. This keeps your API key private on the server.

### Avatar component (`src/components/PersonaPlayer.tsx`)

The component handles:
- Fetching a session token from the API route
- Creating an Anam client with `createClient(sessionToken)`
- Streaming the avatar video to a `<video>` element
- Listening for events (connection status, message updates)

## Key SDK methods

- `createClient(sessionToken)` - Create a new Anam client
- `client.streamToVideoElement('video-id')` - Start streaming to a video element
- `client.addListener(AnamEvent.X, callback)` - Listen for events
- `client.sendUserMessage(text)` - Send a text message to the avatar
- `client.stopStreaming()` - End the session

## Learn more

- [Anam Documentation](https://anam.ai/docs/introduction/overview)
- [JavaScript SDK Reference](https://anam.ai/docs/javascript-sdk/reference/basic-usage)
