// BusinessOS Voice — browser speech in/out. Web Speech API only, no keys.
// Recognition: SpeechRecognition (Chrome sends audio to Google, so it needs internet).
// Speaking: speechSynthesis with a hi-IN voice when the device has one.

export function createSpeech({ onInterim = () => {}, onFinal = () => {}, onError = () => {}, onState = () => {} } = {}) {
  const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  const synth = globalThis.speechSynthesis;
  let rec = null;
  let speakToken = 0;
  let finishSpeak = null;
  let voices = [];

  const loadVoices = () => { try { voices = synth ? synth.getVoices() : []; } catch { voices = []; } };
  loadVoices();
  if (synth && 'onvoiceschanged' in synth) synth.onvoiceschanged = loadVoices;

  const pickVoice = () =>
    voices.find(v => v.lang === 'hi-IN' && /google/i.test(v.name)) ||
    voices.find(v => v.lang === 'hi-IN' || v.lang === 'hi_IN') ||
    voices.find(v => /^hi/i.test(v.lang)) || null;

  const api = {
    supported: Boolean(SR),
    ttsSupported: Boolean(synth),
    lang: 'hi-IN',
    speaking: false,
    listening: false,

    listen() {
      if (!SR) return;
      api.cancel();
      if (rec) { try { rec.abort(); } catch { /* already stopped */ } }
      const r = new SR();
      rec = r;
      r.lang = api.lang;
      r.interimResults = true;
      r.continuous = false;
      r.maxAlternatives = 3;
      let delivered = false, errored = false, lastInterim = '';

      r.onstart = () => { api.listening = true; onState(); };
      r.onresult = ev => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const res = ev.results[i];
          if (res.isFinal && !delivered) {
            delivered = true;
            const alts = Array.from(res, a => ({ transcript: a.transcript, confidence: a.confidence || 0 }));
            try { r.stop(); } catch { /* ignore */ }
            onFinal(alts);
          } else if (!res.isFinal) interim += res[0].transcript;
        }
        if (interim) { lastInterim = interim; onInterim(interim); }
      };
      r.onerror = ev => {
        errored = true;
        api.listening = false; onState();
        if (ev.error !== 'aborted') onError(ev.error);
      };
      r.onend = () => {
        api.listening = false; onState();
        if (rec === r) rec = null;
        if (delivered || errored) return;
        // Some Android builds end without a final result: use the last interim text.
        if (lastInterim) { delivered = true; onFinal([{ transcript: lastInterim, confidence: 0 }]); }
        else onError('no-speech');
      };
      try { r.start(); } catch { onError('start-failed'); }
    },

    stop() { if (rec) { try { rec.stop(); } catch { /* ignore */ } } },

    // Drop the current listen without delivering anything (user tapped or typed instead).
    abort() {
      const r = rec;
      rec = null;
      if (!r) return;
      r.onresult = null; r.onerror = null;
      r.onend = () => { api.listening = false; onState(); };
      try { r.abort(); } catch { /* ignore */ }
      api.listening = false; onState();
    },

    // Speak sentence by sentence (Chrome cuts off long utterances). Resolves when done or cancelled.
    speak(text) {
      if (!synth || !text) return Promise.resolve();
      api.cancel();
      if (rec) { try { rec.abort(); } catch { /* ignore */ } }
      const token = ++speakToken;
      const chunks = String(text).split(/(?<=[.?!।])\s+/).filter(Boolean);
      api.speaking = true; onState();
      return new Promise(resolve => {
        const done = () => {
          if (finishSpeak !== done) return;
          finishSpeak = null;
          api.speaking = false; onState();
          resolve();
        };
        finishSpeak = done;
        let i = 0;
        const next = () => {
          if (token !== speakToken) return;
          if (i >= chunks.length) return done();
          const chunk = chunks[i++];
          const u = new SpeechSynthesisUtterance(chunk);
          u.lang = 'hi-IN';
          const v = pickVoice();
          if (v) u.voice = v;
          u.rate = 0.95;
          let moved = false;
          const go = () => { if (!moved) { moved = true; clearTimeout(guard); next(); } };
          // Guard: onend sometimes never fires on Chrome/Android.
          const guard = setTimeout(go, 2500 + chunk.length * 110);
          u.onend = go;
          u.onerror = go;
          synth.speak(u);
        };
        setTimeout(next, 60); // Chrome drops speak() called right after cancel()
      });
    },

    cancel() {
      speakToken++;
      try { synth && synth.cancel(); } catch { /* ignore */ }
      if (finishSpeak) finishSpeak();
    },
  };
  return api;
}
