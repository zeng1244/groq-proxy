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
  try {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    const rawBody = Buffer.concat(chunks);
    const contentType = req.headers['content-type'] || '';

    // 1. 文字對話請求 -> 轉發至 Cloudflare Workers AI
    if (contentType.includes('application/json')) {
      const cfAccountId = 'f73a9199d91237ece33aded2505a2161';
      const cfEndpoint = 'https://cloudflare.com' + '/client/v4/accounts/' + cfAccountId + '/ai/v1/chat/completions';

      const response = await fetch(cfEndpoint, {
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

    // 2. 語音辨識請求 -> 轉發至 Groq Whisper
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

    const outBoundary = '----NodeBoundary987654321';
    const fields = [
      ['model', 'whisper-large-v3'],
      ['language', 'yue'],
      ['temperature', '0'],
      ['prompt', '你好呀，你係唔係度呀？你叫咩名？喺度呀主人，有咩幫到你？今日天氣好唔好？冇問題，我即刻幫你搞掂佢，唔該晒，係咪咁樣整㗎？啲嘢擺喺度得唔得？']
    ];

    const parts = [];
    for (const [name, val] of fields) {
      parts.push(Buffer.from(`--${outBoundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${val}\r\n`));
    }
    parts.push(Buffer.from(`--${outBoundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.wav"\r\nContent-Type: audio/wav\r\n\r\n`));
    parts.push(wavData);
    parts.push(Buffer.from(`\r\n--${outBoundary}--\r\n`));

    const multipartBody = Buffer.concat(parts);
    const groqEndpoint = 'https://groq.com' + '/openai/v1/audio/transcriptions';

    const response = await fetch(groqEndpoint, {
      method: 'POST',
      headers: {
        'Authorization': req.headers['authorization'] || '',
        'Content-Type': `multipart/form-data; boundary=${outBoundary}`,
      },
      body: multipartBody,
    });

    res.status(response.status);
    const text = await response.text();
    return res.send(text);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
