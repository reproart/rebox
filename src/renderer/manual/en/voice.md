# Voice input

Speak instead of typing. The **microphone** in the input box (left of the send button) writes what you say into the message, where the cursor is. Recognition runs **on this computer** with Whisper: the sound is not sent anywhere, and there is no key, no account and no per-minute cost.

## Use it

1. **First time:** press the microphone. Rebox says the speech model is missing and opens **Settings → Voice input**. Press **Download**: one time, about 155 MB for *Whisper base* (the files are checked against their SHA-256).
2. **Press the microphone** and speak. The button turns red and shows the time; the ring around it follows your voice.
3. **Press it again** to stop. A spinner shows while the text is recognized (a sentence takes a second or two), then the text appears in the input box, at the cursor. Nothing is sent: read it, fix it, press send.
4. **Esc** while recording drops the recording.

A recording stops by itself after **10 minutes** (and is recognized as usual), so a forgotten microphone does not run forever. There is no automatic stop on silence: you stop it.

## Languages and models

Whisper understands about a hundred languages, **detects the language by itself** and writes punctuation. To stop it from guessing wrong in a very short phrase, name the language in **Settings → Voice input → Language**.

| Model | Size | |
|---|---|---|
| **Whisper base** (default) | about 155 MB | fast, good for clear speech |
| **Whisper small** | about 360 MB | clearly more accurate, especially in Russian and other languages besides English, about three times slower |

Rebox cuts a long recording at the pauses in your speech (Whisper takes up to 30 seconds at a time) and ignores silence, so a recording without speech gives *No speech was heard* and not invented text. The model is loaded when you first use the microphone and let go after ten minutes of rest.

## Problems

- **"The microphone is blocked"**: allow Rebox to use the microphone in the system settings (Windows: *Privacy → Microphone*; macOS: *Privacy & Security → Microphone*).
- **"No microphone was found"**: plug one in or choose it in the system's sound settings.
- **"No speech was heard"**: the microphone is silent or the wrong one is selected as the system's input.
- Wrong words in another language than English: use *Whisper small*, and name the language.

The only network use is the one-time download from `huggingface.co`; see [Privacy](#privacy).
