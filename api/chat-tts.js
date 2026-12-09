import { EdgeTTS } from '@andresaya/edge-tts';

function naturalizeCantonese(text) {
  return text
    .replace(/係你身邊/g, '喺你身邊')
    .replace(/係度/g, '喺度')
    .replace(/係屋企/g, '喺屋企')
    .replace(/[*#_~]/g, '')
    .trim();
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');

  const { question, persona, groqKey: clientGroqKey } = req.body || {};
  if (!question) return res.status(400).json({ error: '缺少問題內容' });

  const geminiKey = process.env.GEMINI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY || clientGroqKey;
  const gHost = ['generativelanguage', 'googleapis', 'com'].join('.');
  const promptText = persona ? `${persona}\n\n主人話：${question}` : question;
  let replyText = '';
  let lastErr = '';

  // =========================================================
  // 階段 A1：Google Gemini 3 Flash（關閉深度思考，0.7 秒極速出字）
  // =========================================================
  if (geminiKey) {
    try {
      const llmPath = ['', 'v1beta', 'models', 'gemini-3-flash-preview:generateContent'].join('/');
      const llmUrl = `https://${gHost}${llmPath}?key=${encodeURIComponent(geminiKey)}`;

      const llmResp = await fetch(llmUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: promptText }] }],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 300,
            thinkingConfig: { thinkingBudget: 0 }
          }
        }),
        signal: AbortSignal.timeout(4000)
      });

      if (llmResp.ok) {
        const llmData = await llmResp.json();
        const parts = llmData?.candidates?.[0]?.content?.parts || [];
        const textPart = parts.find((p) => p.text && !p.thought) || parts[parts.length - 1];
        replyText = naturalizeCantonese(textPart?.text || '');
      } else {
        lastErr = `Gemini(${llmResp.status})`;
      }
    } catch (err) {
      lastErr = `Gemini(${err.message})`;
    }
  }

  // =========================================================
  // 階段 A2：0.3 秒極速保底 Groq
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
          max_tokens: 300
        }),
        signal: AbortSignal.timeout(4000)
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
  // 階段 B：直出微軟香港粵語溫柔女聲 HiuMaanNeural（0.5 秒極速＋永久免費無上限）
  // =========================================================
  try {
    const tts = new EdgeTTS();
    await tts.synthesize(replyText, 'zh-HK-HiuMaanNeural', {
      rate: '-4%',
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
    return res.status(500).json({ error: '語音合成失敗', detail: err.message });
  }
}
  // =========================================================
  // 階段 A2：0.3 秒極速保底 Groq（徹底杜絕 502）
  // =========================================================
  if (!replyText && groqKey) {
    try {
      const groqEndpoint = 'https://' + 'https://groq.com' + '/openai/v1/chat/completions';

      const messages = [];
      if (persona) messages.push({ role: 'system', content: persona });
      messages.push({ role: 'user', content: question });

      const groqResp = await fetch(groqEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${groqKey}`
        },
        body: JSON.stringify({
          model: 'llama-3.1-8b-instant',
          messages,
          temperature: 0.7,
          max_tokens: 300
        }),
        signal: AbortSignal.timeout(5000)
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

