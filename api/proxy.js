export const config = { api: { bodyParser: false } };

function buildStandardWav(pcmBuffer) {
  const header = Buffer.alloc(44);
  const dataLen = pcmBuffer.length;
  header.write('RIFF', 0);
  header.writeUInt32LE(dataLen + 36, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(64000, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataLen, 40);
  return Buffer.concat([header, pcmBuffer]);
}

export default async function handler(req, res) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const rawBody = Buffer.concat(chunks);
  const contentType = req.headers['content-type'] || '';

  // 1. 如果是文字對話請求 (application/json)
  if (contentType.includes('application/json')) {
    const response = await fetch('https://api.' + 'groq.com' + '/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': req.headers['authorization'] || '',
      },
      body: rawBody,
    });
    res.status(response.status);
    const text = await response.text();
    return res.send(text);
  }

  // 2. 如果是語音辨識請求 (multipart/form-data WAV)
  const riffIndex = rawBody.indexOf('RIFF');
  const endBoundary = rawBody.lastIndexOf('\r\n----ESP32AudioBoundary');
  let wavData;
  if (riffIndex !== -1 && endBoundary > riffIndex + 44) {
    const pcmData = rawBody.subarray(riffIndex + 44, endBoundary);
    wavData = buildStandardWav(pcmData);
  } else {
    wavData = buildStandardWav(rawBody);
  }

  const form = new FormData();
  form.append('model', 'whisper-large-v3-turbo');
  form.append('language', 'zh');
  form.append('prompt', '以下係香港廣東話日常對話，包含粵語口語字詞，例如：唔該、點樣、乜嘢、喺邊度、今日天氣點呀。');
  form.append('file', new Blob([wavData], { type: 'audio/wav' }), 'audio.wav');

  const response = await fetch('https://api.' + 'groq.com' + '/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: {
      'Authorization': req.headers['authorization'] || '',
    },
    body: form,
  });

  res.status(response.status);
  const text = await response.text();
  res.send(text);
}
