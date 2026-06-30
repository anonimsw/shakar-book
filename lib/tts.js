const fs = require('fs');

/**
 * ЗАГЛУШКА TTS.
 *
 * В реальном проекте эта функция заменяется на вызов платного/локального
 * TTS-движка (Yandex SpeechKit, OpenAI TTS, ElevenLabs, Silero и т.д.):
 * на вход — текст главы, на выход — путь к настоящему mp3/wav с озвучкой.
 *
 * Здесь вместо голоса генерируется короткий синтетический сигнал (тон),
 * чтобы показать весь пайплайн: текст -> "озвучка" -> файл -> скачивание.
 * Длительность файла условно зависит от длины текста главы.
 */
const SAMPLE_RATE = 22050;

function renderTone(seconds, freq) {
  const numSamples = Math.floor(SAMPLE_RATE * seconds);
  const samples = new Int16Array(numSamples);
  for (let i = 0; i < numSamples; i++) {
    const t = i / SAMPLE_RATE;
    const envelope = Math.min(1, t * 8) * Math.exp(-t * 0.5);
    const sample = Math.sin(2 * Math.PI * freq * t) * envelope * 0.2;
    samples[i] = Math.floor(sample * 32767);
  }
  return samples;
}

function renderSilence(seconds) {
  return new Int16Array(Math.floor(SAMPLE_RATE * seconds));
}

function writeWav(allSamples, outputPath) {
  const dataSize = allSamples.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < allSamples.length; i++) {
    buffer.writeInt16LE(allSamples[i], 44 + i * 2);
  }
  fs.writeFileSync(outputPath, buffer);
}

/**
 * Синтезирует "озвучку" всей книги по главам, вызывая onProgress(percent)
 * по ходу обработки — так фронтенд может показывать реальный прогресс-бар.
 * Возвращает суммарную длительность файла в секундах.
 */
async function synthesizeBookToWav(chapters, outputPath, onProgress) {
  const segments = [];
  const freqs = [220, 246, 261, 293, 329]; // разная "интонация" на главу, для разнообразия демо

  for (let i = 0; i < chapters.length; i++) {
    const text = chapters[i].text || '';
    const seconds = Math.min(8, Math.max(1.5, text.length / 700));
    segments.push(renderTone(seconds, freqs[i % freqs.length]));
    segments.push(renderSilence(0.4));

    await new Promise((r) => setTimeout(r, 150));
    if (onProgress) onProgress(Math.round(((i + 1) / chapters.length) * 100));
  }

  const totalLength = segments.reduce((sum, s) => sum + s.length, 0);
  const merged = new Int16Array(totalLength);
  let offset = 0;
  for (const s of segments) {
    merged.set(s, offset);
    offset += s.length;
  }

  writeWav(merged, outputPath);
  return totalLength / SAMPLE_RATE;
}

module.exports = { synthesizeBookToWav };
