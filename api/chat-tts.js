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

  const { question, persona } = req.body || {};
  if (!question) return res.status(400).json({ error: '缺少問題內容' });

  const geminiKey = process.env.GEMINI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY;
  const host = ['generativelanguage', 'googleapis', 'com'].join('.');
  const openaiUrl = `https://${host}/v1beta/openai/chat/completions`;
  let replyText = '';
  let lastErr = '';

  const messages = [];
  if (persona) messages.push({ role: 'system', content: persona });
  messages.push({ role: 'user', content: question });

  // =========================================================
  // 階段 A1：優先輪詢 Google 免費極速模型（26B+ 級別）
  // =========================================================
  if (geminiKey) {
    const candidateModels = [
      'gemini-2.5-flash-lite',
      'gemini-3-flash-preview',
      'gemma-4-26b-a4b-it'
    ];

    for (const model of candidateModels) {
      try {
        const llmResp = await fetch(openaiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${geminiKey}`
          },
          body: JSON.stringify({
            model,
            messages,
            temperature: 0.7,
            max_tokens: 256
          }),
          signal: AbortSignal.timeout(5000)
        });

        if (llmResp.ok) {
          const llmData = await llmResp.json();
          const rawText = llmData?.choices?.[0]?.message?.content || '';
          replyText = naturalizeCantonese(rawText);
          if (replyText) break;
        } else {
          lastErr = `${model} (${llmResp.status})`;
        }
      } catch (err) {
        lastErr = `${model} 超時`;
      }
    }
  }

  // =========================================================
  // 階段 A2：防連按頻率限制保底（Google 限速時自動切換 Groq 每日 14,400 次額度）
  // =========================================================
  if (!replyText && groqKey) {
    try {
      const groqUrl = 'https://' + ['api', 'groq', 'com'].join('.') + '/openai/v1/chat/completions';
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
          max_tokens: 256
        }),
        signal: AbortSignal.timeout(5000)
      });

      if (groqResp.ok) {
        const groqData = await groqResp.json();
        replyText = naturalizeCantonese(groqData?.choices?.[0]?.message?.content || '');
      }
    } catch (err) {
      lastErr += ` | Groq 異常: ${err.message}`;
    }
  }

  if (!replyText) {
    return res.status(502).json({ error: '所有大腦模型均失敗', detail: lastErr });
  }

  res.setHeader('X-Reply-Text', encodeURIComponent(replyText));

  // =========================================================
  // 階段 B1：Google Gemini TTS 生成自然女聲（滿額自動切換 Edge-TTS）
  // =========================================================
  if (geminiKey) {
    try {
      const ttsUrl = `https://${host}/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${encodeURIComponent(geminiKey)}`;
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
        signal: AbortSignal.timeout(7000)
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
      // 滿額或超時無縫切換 Edge-TTS
    }
  }

  // =========================================================
  // 階段 B2：保底語音微軟香港粵語溫柔女聲 HiuMaanNeural（無每日上限）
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
