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
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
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

  // 1. 文字對話請求 -> 轉發至 https://cloudflare.com (Workers AI)
  if (contentType.includes('application/json')) {
    const cfAccountId = 'f73a9199d91237ece33aded2505a2161';
    const cfHost = ['api', 'cloudflare', 'com'].join('.');
    const cfUrl = `https://${cfHost}/client/v4/accounts/${cfAccountId}/ai/v1/chat/completions`;

    const response = await fetch(cfUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': req.headers['authorization'] || '',
      },
      body: rawBody,
    });

    const text = await response.text();
    res.status(response.status);
    try {
      const data = JSON.parse(text);
      if (data?.choices?.[0]?.message?.content) {
        data.choices[0].message.content = data.choices[0].message.content
          .replace(/<think>[\s\S]*?<\/think>/gi, '')
          .trim();
      }
      return res.json(data);
    } catch {
      return res.send(text);
    }
  }

  // 2. 語音辨識請求 -> 恢復你原本 100% 成功的 FormData + https://groq.com 寫法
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

  const form = new FormData();
  form.append('model', 'whisper-large-v3');
  form.append('language', 'yue');
  form.append('temperature', '0');
  form.append('prompt', '你好呀，你係唔係度呀？你叫咩名？喺度呀主人，有咩幫到你？今日天氣好唔好？冇問題，我即刻幫你搞掂佢，唔該晒，係咪咁樣整㗎？啲嘢擺喺度得唔得？');
  form.append('file', new Blob([wavData], { type: 'audio/wav' }), 'audio.wav');

  const groqHost = ['api', 'groq', 'com'].join('.');
  const groqUrl = `https://${groqHost}/openai/v1/audio/transcriptions`;

  const response = await fetch(groqUrl, {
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
