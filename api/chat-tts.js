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
  let replyText = '';
  let lastErr = '';

  // =========================================================
  // 階段 A1：使用與 TTS 相同的 Google 原生端點（100% 兼容 AQ. 金鑰）
  // =========================================================
  if (geminiKey) {
    try {
      const llmPath = ['', 'v1beta', 'models', 'gemini-2.5-flash-lite:generateContent'].join('/');
      const llmUrl = `https://${gHost}${llmPath}?key=${encodeURIComponent(geminiKey)}`;
      const promptText = persona ? `${persona}\n\n主人話：${question}` : question;

      const llmResp = await fetch(llmUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: promptText }] }],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 800
          }
        }),
        signal: AbortSignal.timeout(8000)
      });

      if (llmResp.ok) {
        const llmData = await llmResp.json();
        const parts = llmData?.candidates?.[0]?.content?.parts || [];
        const textPart = parts.find((p) => p.text && !p.thought) || parts[parts.length - 1];
        replyText = naturalizeCantonese(textPart?.text || '');
      } else {
        const errBody = await llmResp.text();
        lastErr = `Gemini(${llmResp.status}): ${errBody}`;
        console.error('❌ Gemini 失敗:', lastErr);
      }
    } catch (err) {
      lastErr = `Gemini異常: ${err.message}`;
      console.error('❌ Gemini 異常:', err.message);
    }
  }

  // =========================================================
  // 階段 A2：極速保底 Groq
  // =========================================================
  if (!replyText && groqKey) {
    try {
      const qHost = ['api', 'groq', 'com'].join('.');
      const qPath = ['', 'openai', 'v1', 'chat', 'completions'].join('/');
      const groqUrl = `https://${qHost}${qPath}`;

      const messages = [];
      if (persona) messages.push({ role: 'system', content: persona });
      messages.push({ role: 'user', content: question });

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
        const gErrBody = await groqResp.text();
        lastErr += ` | Groq(${groqResp.status}): ${gErrBody}`;
        console.error('❌ Groq 失敗:', gErrBody);
      }
    } catch (err) {
      lastErr += ` | Groq異常: ${err.message}`;
      console.error('❌ Groq 異常:', err.message);
    }
  }

  if (!replyText) {
    return res.status(502).json({ error: '所有大腦模型均失敗', detail: lastErr });
  }

  res.setHeader('X-Reply-Text', encodeURIComponent(replyText));

  // =========================================================
  // 階段 B1：Google Gemini TTS（標準 WAV 格式，100% 有聲）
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
