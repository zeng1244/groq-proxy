import { EdgeTTS } from '@andresaya/edge-tts';

function naturalizeCantonese(text) {
  return text
    .replace(/係你身邊/g, '喺你身邊')
    .replace(/係度/g, '喺度')
    .replace(/係屋企/g, '喺屋企')
    .replace(/[*#_~]/g, '')
    .trim();
}

function buildWavFromPcm(pcmBuffer, sampleRate = 24000) {
  const header = Buffer.alloc(44);
  const dataLen = pcmBuffer.length;
  header.write('RIFF', 0);
  header.writeUInt32LE(dataLen + 36, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataLen, 40);
  return Buffer.concat([header, pcmBuffer]);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');

  const { question, persona, groqKey: clientGroqKey } = req.body || {};
  if (!question) return res.status(400).json({ error: '缺少問題內容' });

  const geminiKey = process.env.GEMINI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY || clientGroqKey;
  const gHost = ['generativelanguage', 'googleapis', 'com'].join('.');
  const gPath = ['', 'v1beta', 'openai', 'chat', 'completions'].join('/');
  const openaiUrl = `https://${gHost}${gPath}`;

  let replyText = '';
  let lastErr = '';

  const messages = [];
  if (persona) messages.push({ role: 'system', content: persona });
  messages.push({ role: 'user', content: question });

  // =========================================================
  // 階段 A1：優先用 Google 極速主力模型（800 tokens 完整思考）
  // =========================================================
  if (geminiKey) {
    try {
      const llmResp = await fetch(openaiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${geminiKey}`
        },
        body: JSON.stringify({
          model: 'gemini-2.5-flash-lite',
          messages,
          temperature: 0.7,
          max_tokens: 800
        }),
        signal: AbortSignal.timeout(8000)
      });

      if (llmResp.ok) {
        const llmData = await llmResp.json();
        replyText = naturalizeCantonese(llmData?.choices?.[0]?.message?.content || '');
      } else {
        lastErr = `Gemini(${llmResp.status})`;
      }
    } catch (err) {
      lastErr = `Gemini(${err.message})`;
    }
  }

  // =========================================================
  // 階段 A2：極速保底 Groq（徹底杜絕 502）
  // =========================================================
  if (!replyText && groqKey) {
    try {
      const qHost = ['api', 'groq', 'com'].join('.');
      const qPath = ['', 'openai', 'v1', 'chat', 'completions'].join('/');
      const groqUrl = `https://${qHost}${qPath}`;

      const groqResp = await fetch(groqUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${groqKey}`
        },
        body: JSON.stringify({
          model: 'llama-3.1-8b-instant',
          messages,
          temperature: 0.7,
          max_tokens: 800
        }),
        signal: AbortSignal.timeout(6000)
      });

      if (groqResp.ok) {
        const groqData = await groqResp.json();
        replyText = naturalizeCantonese(groqData?.choices?.[0]?.message?.content || '');
      } else {
        lastErr += ` | Groq(${groqResp.status})`;
      }
    } catch (err) {
      lastErr += ` | Groq(${err.message})`;
    }
  }

  if (!replyText) {
    return res.status(502).json({ error: '所有大腦模型均失敗', detail: lastErr });
  }

  res.setHeader('X-Reply-Text', encodeURIComponent(replyText));

  // =========================================================
  // 階段 B1：Google Gemini TTS（標準 WAV 格式，15 秒充裕超時）
  // =========================================================
  if (geminiKey) {
    try {
      const ttsPath = ['', 'v1beta', 'models', 'gemini-2.5-flash-preview-tts:generateContent'].join('/');
      const ttsUrl = `https://${gHost}${ttsPath}?key=${encodeURIComponent(geminiKey)}`;

      const ttsResp = await fetch(ttsUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [{ text: `Read aloud naturally in casual, everyday Hong Kong Cantonese: "${replyText}"` }]
            }
          ],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: 'Aoede' }
              }
            }
          }
        }),
        signal: AbortSignal.timeout(15000)
      });

      if (ttsResp.ok) {
        const ttsData = await ttsResp.json();
        const inlineData = ttsData?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        if (inlineData && inlineData.data) {
          const wavBuffer = buildWavFromPcm(Buffer.from(inlineData.data, 'base64'), 24000);
          res.setHeader('Content-Type', 'audio/wav');
          res.setHeader('Content-Length', wavBuffer.length);
          res.setHeader('X-TTS-Provider', 'Gemini-TTS');
          return res.status(200).send(wavBuffer);
        }
      }
    } catch (err) {
      // 滿額無縫切換 Edge-TTS
    }
  }

  // =========================================================
  // 階段 B2：保底 Edge-TTS（微軟溫柔女聲 HiuMaanNeural）
  // =========================================================
  try {
    const tts = new EdgeTTS();
    await tts.synthesize(replyText, 'zh-HK-HiuMaanNeural', {
      rate: '-5%',
      volume: '+0%',
      pitch: '+0Hz'
    });

    const audioBuffer = tts.toBuffer();
    if (audioBuffer && audioBuffer.length > 100) {
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Content-Length', audioBuffer.length);
      res.setHeader('X-TTS-Provider', 'Edge-TTS-HiuMaan');
      return res.status(200).send(audioBuffer);
    }
  } catch (err) {
    return res.status(500).json({ error: '語音保底亦失敗', detail: err.message });
  }
}
