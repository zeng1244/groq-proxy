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
  let llmProvider = '';

  // =========================================================
  // 階段 A1：嘗試 Google Gemini 最新一代雙模型接力
  // =========================================================
  if (geminiKey) {
    const geminiModels = ['gemini-3-flash-preview', 'gemini-3.1-flash-lite-preview'];
    for (const gemModel of geminiModels) {
      try {
        const llmPath = ['', 'v1beta', 'models', `${gemModel}:generateContent`].join('/');
        const llmUrl = `https://${gHost}${llmPath}?key=${encodeURIComponent(geminiKey)}`;

        const llmResp = await fetch(llmUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: promptText }] }],
            generationConfig: {
              temperature: 0.7,
              maxOutputTokens: 500
            }
          }),
          signal: AbortSignal.timeout(6000)
        });

        if (llmResp.ok) {
          const llmData = await llmResp.json();
          const parts = llmData?.candidates?.[0]?.content?.parts || [];
          const textPart = parts.find((p) => p.text && !p.thought) || parts[parts.length - 1];
          replyText = naturalizeCantonese(textPart?.text || '');
          if (replyText) {
            llmProvider = `Google-${gemModel}`;
            break;
          }
        } else {
          const errTxt = await llmResp.text();
          lastErr += `Google-${gemModel}(${llmResp.status}:${errTxt.slice(0, 80)}) `;
          console.error(`❌ Google ${gemModel} 失敗:`, llmResp.status, errTxt.slice(0, 150));
        }
      } catch (err) {
        lastErr += `Google-${gemModel}(${err.message}) `;
        console.error(`❌ Google ${gemModel} 異常:`, err.message);
      }
    }
  } else {
    console.warn('⚠️ 環境變數 GEMINI_API_KEY 為空，直接跳過 Google');
  }

  // =========================================================
  // 階段 A2：Groq 雙模型極速接力（修正 gpt-oss-20b 思考耗盡問題）
  // =========================================================
  if (!replyText && groqKey) {
    const qHost = ['api', 'groq', 'com'].join('.');
    const qPath = ['', 'openai', 'v1', 'chat', 'completions'].join('/');
    const groqEndpoint = `https://${qHost}${qPath}`;

    const messages = [];
    if (persona) messages.push({ role: 'system', content: persona });
    messages.push({ role: 'user', content: question });

    const groqModels = ['openai/gpt-oss-20b', 'llama-3.3-70b-versatile'];
    for (const gModel of groqModels) {
      try {
        const payload = {
          model: gModel,
          messages,
          temperature: 0.7,
          max_tokens: 1024
        };
        if (gModel.includes('gpt-oss')) {
          payload.reasoning_effort = 'low';
        }

        const groqResp = await fetch(groqEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${groqKey}`
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(6000)
        });

        if (groqResp.ok) {
          const groqData = await groqResp.json();
          replyText = naturalizeCantonese(groqData?.choices?.[0]?.message?.content || '');
          if (replyText) {
            llmProvider = `Groq-${gModel}`;
            break;
          }
        } else {
          const errTxt = await groqResp.text();
          lastErr += `| ${gModel}(${groqResp.status}:${errTxt.slice(0, 60)}) `;
        }
      } catch (err) {
        lastErr += `| ${gModel}(${err.message}) `;
      }
    }
  }

  if (!replyText) {
    return res.status(502).json({ error: '所有大腦模型均失敗', detail: lastErr });
  }

  console.log(`✅ 本次對話使用模型: ${llmProvider}`);
  res.setHeader('X-LLM-Provider', llmProvider);
  res.setHeader('X-Reply-Text', encodeURIComponent(replyText));

  const cleanTtsText = replyText
    .replace(/[<>&"']/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  let audioBuffer = null;
  let ttsProvider = '';

  // =========================================================
  // 階段 B1：優先嘗試微軟 Edge-TTS（香港粵語 HiuMaanNeural）
  // =========================================================
  try {
    const tts = new EdgeTTS();
    await tts.synthesize(cleanTtsText, 'zh-HK-HiuMaanNeural', {
      rate: '-4%',
      volume: '+0%',
      pitch: '+0Hz'
    });
    const buf = tts.toBuffer();
    if (buf && buf.length > 100) {
      audioBuffer = buf;
      ttsProvider = 'Edge-TTS-HiuMaan';
    }
  } catch (edgeErr) {
    console.error('EdgeTTS 失敗，切換備援:', edgeErr.message);
  }

  // =========================================================
  // 階段 B2：備援通道（若 Vercel IP 被微軟擋下，改用 Google 粵語 TTS）
  // =========================================================
  if (!audioBuffer) {
    try {
      const gTtsHost = ['translate', 'googleapis', 'com'].join('.');
      const gTtsUrl = `https://${gTtsHost}/translate_tts?ie=UTF-8&q=${encodeURIComponent(cleanTtsText)}&tl=yue&client=tw-ob`;
      const gResp = await fetch(gTtsUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        },
        signal: AbortSignal.timeout(5000)
      });

      if (gResp.ok) {
        const arrayBuf = await gResp.arrayBuffer();
        const buf = Buffer.from(arrayBuf);
        if (buf.length > 100) {
          audioBuffer = buf;
          ttsProvider = 'Google-Yue-TTS';
        }
      }
    } catch (gErr) {
      console.error('備援 TTS 亦失敗:', gErr.message);
    }
  }

  if (audioBuffer) {
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', audioBuffer.length);
    res.setHeader('X-TTS-Provider', ttsProvider);
    return res.status(200).send(audioBuffer);
  }

  return res.status(500).json({ error: '所有語音合成通道均失敗' });
}
