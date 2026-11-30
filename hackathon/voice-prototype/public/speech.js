// Placeholder: voice in/out lands in the next step. Text input works without it.
export function createSpeech() {
  return { supported: false, ttsSupported: false, lang: 'hi-IN', speaking: false, listening: false,
    speak: () => Promise.resolve(), listen() {}, stop() {}, cancel() {} };
}
