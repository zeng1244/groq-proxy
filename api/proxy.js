export const config = { api: { bodyParser: false } };

function buildStandardWav(pcmBuffer) {
  const header = Buffer.alloc(44);
  const dataLen = pcmBuffer.length;
  header.write('RIFF', 0);
  header.writeUInt32LE(dataLen + 36, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);      // PCM 格式
  header.writeUInt16LE(1, 22);      // 修正 1：改回 1 聲道（配合 ESP32 單聲道錄音）
  header.writeUInt32LE(16000, 24);  // 採樣率 16000Hz
  header.writeUInt32LE(32000, 28);  // 修正 2：ByteRate 改回 32000 (16000 * 1 * 2)
  header.writeUInt16LE(2, 32);      // 修正 3：BlockAlign 改回 2
  header.writeUInt16LE(16, 34);     // 16-bit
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
  // 修正 4：動態抓出實際的 boundary，精準擷取純 PCM 音訊
  const boundaryMatch = contentType.match(/boundary=(.+)/);
  const boundaryStr = boundaryMatch ? `\r\n--${boundaryMatch[1]}` : '\r\n----ESP32Boundary';

  const riffIndex = rawBody.indexOf('RIFF');
  const endBoundary = rawBody.indexOf(boundaryStr, riffIndex > -1 ? riffIndex : 0);

  let wavData;
  if (riffIndex !== -1 && endBoundary > riffIndex + 44) {
    const pcmData = rawBody.subarray(riffIndex + 44, endBoundary);
    wavData = buildStandardWav(pcmData);
  } else {
    wavData = buildStandardWav(rawBody);
  }

  // 修正 5：真正啟用完整版 whisper-large-v3 + yue + 純香港廣東話口語 Prompt
  const form = new FormData();
  form.append('model', 'whisper-large-v3');
  form.append('language', 'yue');
  form.append('temperature', '0');
  form.append('prompt', '你好呀，你係唔係度呀？你叫咩名？喺度呀主人，有咩幫到你？今日天氣好唔好？冇問題，我即刻幫你搞掂佢，唔該晒，係咪咁樣整㗎？啲嘢擺喺度得唔得？');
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
