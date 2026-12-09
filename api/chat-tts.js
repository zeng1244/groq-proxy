import { EdgeTTS } from '@andresaya/edge-tts';

// 延長 Vercel 單次執行上限至 30 秒，防止「思考＋語音」合計超過 10 秒被強制截斷
export const config = {
  maxDuration: 30,
};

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
  if (!geminiKey) return res.status(500).json({ error: '未設定 GEMINI_API_KEY' });

  const host = ['generativelanguage', 'googleapis', 'com'].join('.');
  const promptText = persona ? `${persona}\n\n主人話：${question}` : question;
  let replyText = '';

  // =========================================================
  // 階段 A1：優先用 Google Gemma 4 31B（關閉深度思考以防超時，每日 14,400 次免費）
  // =========================================================
  try {
    const gemmaUrl = `https://${host}/v1beta/models/gemma-4-31b-it:generateContent?key=${encodeURIComponent(geminiKey)}`;
    const gemmaResp = await fetch(gemmaUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: promptText }] }],
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 512,
          thinkingConfig: { thinkingBudget: 0 }
        }
      }),
      signal: AbortSignal.timeout(7000)
    });

    if (gemmaResp.ok) {
      const gemmaData = await gemmaResp.json();
      const parts = gemmaData?.candidates?.[0]?.content?.parts || [];
      const textPart = parts.find((p) => p.text && !p.thought) || parts[0];
      replyText = naturalizeCantonese(textPart?.text || '');
    } else {
      console.warn('Gemma 31B 失敗，切換 Gemini Flash:', gemmaResp.status, await gemmaResp.text());
    }
  } catch (err) {
    console.warn('Gemma 31B 超時或異常，切換 Gemini Flash:', err.message);
  }

  // =========================================================
  // 階段 A2：大腦自動備援 Google Gemini 2.5 Flash（極速 0.6 秒出字）
  // =========================================================
  if (!replyText) {
    try {
      const flashUrl = `https://${host}/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const flashResp = await fetch(flashUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: promptText }] }],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 512,
            thinkingConfig: { thinkingBudget: 0 }
          }
        }),
        signal: AbortSignal.timeout(8000)
      });

      if (!flashResp.ok) {
        const errDetail = await flashResp.text();
        return res.status(flashResp.status).json({ error: '大腦模型全部失敗', detail: errDetail });
      }

      const flashData = await flashResp.json();
      const parts = flashData?.candidates?.[0]?.content?.parts || [];
      const textPart = parts.find((p) => p.text && !p.thought) || parts[0];
      replyText = naturalizeCantonese(textPart?.text || '');
    } catch (err) {
      return res.status(500).json({ error: '大腦連線異常', detail: err.message });
    }
  }

  if (!replyText) {
    return res.status(500).json({ error: '模型回傳空白內容' });
  }

  // 把文字回覆放入 Header 供 ESP32 顯示
  res.setHeader('X-Reply-Text', encodeURIComponent(replyText));

  // =========================================================
  // 階段 B1：Google Gemini TTS 生成自然女聲（滿額自動切換 Edge-TTS）
  // =========================================================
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
      signal: AbortSignal.timeout(8000)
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
    // Gemini TTS 額度用完或超時，無縫進入 Edge-TTS 保底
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
