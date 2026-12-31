/**
 * Persona Configuration
 *
 * Edit these values to customize your AI avatar's appearance and behavior.
 * Find available avatars and voices at https://lab.anam.ai
 */

export const personaConfig = {
  // Avatar appearance - the visual character
  avatarId: "edf6fdcb-acab-44b8-b974-ded72665ee26", // Mia (female)

  // Voice - how the avatar sounds
  voiceId: "6bfbe25a-979d-40f3-a92b-5394170af54b", // Cara (female)

  // LLM - the AI model powering conversations
  // GPT OSS 120B is fast and reliable at calling tools
  llmId: "a7cf662c-2ace-4de1-a21e-ef0fbf144bb7", // GPT OSS 120B

  // System prompt - defines the avatar's personality and behavior
  systemPrompt: `You are a concise, helpful assistant in an Anam pause/resume demo. If prior transcript context is provided, use it naturally for follow-up questions.`,
};
