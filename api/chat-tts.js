import { EdgeTTS } from '@andresaya/edge-tts';

function naturalizeCantonese(text) {
  return text
    .replace(/<think>[\s\S]*?<\/think>/g, '') // 自動過濾 Qwen3 的思考過程，只留正式廣東話回覆
    .replace(/係你身邊/g, '喺你身邊')
    .replace(/係度/g, '喺度')
    .replace(/係屋企/g, '喺屋企')
    .replace(/[*#_~`]/g, '')
    .trim();
}

function splitTextForTts(text, maxLen = 160) {
  const chunks = [];
  let current = '';
  const sentences = text.split(/([，。！？；、,.!?;])/);

  for (const part of sentences) {
    if (!part) continue;
    if ((current + part).length <= maxLen) {
      current += part;
    } else {
      if (current.trim()) chunks.push(current.trim());
      current = part.length > maxLen ? part.slice(0, maxLen) : part;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.length > 0 ? chunks : [text.slice(0, maxLen)];
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');

  // 接收 ESP32 SD 卡傳過來的 history 陣列與金鑰
  const { question, persona, groqKey: clientGroqKey, history = [] } = req.body || {};
  if (!question) return res.status(400).json({ error: '缺少問題內容' });

  const geminiKey = process.env.GEMINI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY || process.env.GROQ_KEY || clientGroqKey || '';

  if (!geminiKey && !groqKey) {
    return res.status(500).json({ error: 'Vercel 環境變數缺少 GEMINI_API_KEY 或 GROQ_API_KEY' });
  }

  const gHost = ['generativelanguage', 'googleapis', 'com'].join('.');
  const baseInstruction = '請用自然地道嘅香港廣東話口語回答（嚴格控制在150字以內），直接講重點，唔好用Markdown符號或表情符號。';
  const systemPrompt = persona ? `${persona}\n${baseInstruction}` : baseInstruction;

  // 過濾並整理歷史記憶格式
  const validHistory = Array.isArray(history)
    ? history.filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    : [];

  let replyText = '';
  let lastErr = '';
  let llmProvider = '';

  // =========================================================
  // 階段 A1：Google Gemini 雙模型接力（保留預設思考模式 + 多輪歷史記憶）
  // =========================================================
  if (geminiKey) {
    const geminiModels = [
      { name: 'gemini-3.5-flash-lite', timeout: 8000 },
      { name: 'gemini-3.8-flash', timeout: 10000 }
    ];

    // 組裝 Gemini 專屬的多輪對話格式（user / model 交替）
    const geminiContents = [
      ...validHistory.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }]
      })),
      {
        role: 'user',
        parts: [{ text: persona ? `主人話：${question}` : question }]
      }
    ];

    for (const item of geminiModels) {
      try {
        const llmPath = ['', 'v1beta', 'models', `${item.name}:generateContent`].join('/');
        const llmUrl = `https://${gHost}${llmPath}?key=${encodeURIComponent(geminiKey)}`;

        const llmResp = await fetch(llmUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: geminiContents,
            generationConfig: {
              temperature: 0.7,
              maxOutputTokens: 350
            }
          }),
          signal: AbortSignal.timeout(item.timeout)
        });

        if (llmResp.ok) {
          const llmData = await llmResp.json();
          const parts = llmData?.candidates?.[0]?.content?.parts || [];
          const textPart = parts.find((p) => p.text && !p.thought) || parts[parts.length - 1];
          replyText = naturalizeCantonese(textPart?.text || '');
          if (replyText) {
            llmProvider = `Google-${item.name}`;
            break;
          }
        } else {
          const errTxt = await llmResp.text();
          lastErr += `${item.name}(HTTP ${llmResp.status}:${errTxt.slice(0, 100)}) | `;
          console.error(`⚠️ Google ${item.name} 失敗:`, llmResp.status, errTxt.slice(0, 200));
        }
      } catch (err) {
        lastErr += `${item.name}(${err.name}:${err.message}) | `;
        console.error(`⚠️ Google ${item.name} 異常:`, err.name, err.message);
      }
    }
  }

  // =========================================================
  // 階段 A2：Groq 雙模型極速備援（Qwen3-32B 保留思考 + Llama-3.3-70B + 多輪歷史記憶）
  // =========================================================
  if (!replyText && groqKey) {
    const groqHost = ['api', 'groq', 'com'].join('.');
    const groqUrl = `https://${groqHost}/openai/v1/chat/completions`;
    const groqModels = ['qwen/qwen3-32b', 'llama-3.3-70b-versatile'];

    // 組裝 OpenAI / Groq 專屬的多輪對話格式
    const groqMessages = [
      { role: 'system', content: systemPrompt },
      ...validHistory.map((m) => ({
        role: m.role,
        content: m.content
      })),
      { role: 'user', content: persona ? `主人話：${question}` : question }
    ];

    for (const gModel of groqModels) {
      try {
        const groqResp = await fetch(groqUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${groqKey}`
          },
          body: JSON.stringify({
            model: gModel,
            messages: groqMessages,
            temperature: 0.7,
            max_tokens: 800
          }),
          signal: AbortSignal.timeout(10000)
        });

        if (groqResp.ok) {
          const groqData = await groqResp.json();
          const rawText = groqData?.choices?.[0]?.message?.content || '';
          replyText = naturalizeCantonese(rawText);
          if (replyText) {
            llmProvider = `Groq-${gModel}`;
            break;
          }
        } else {
          const gErr = await groqResp.text();
          lastErr += `Groq-${gModel}(HTTP ${groqResp.status}:${gErr.slice(0, 100)}) | `;
          console.error(`⚠️ Groq ${gModel} 失敗:`, groqResp.status, gErr.slice(0, 200));
        }
      } catch (err) {
        lastErr += `Groq-${gModel}(${err.name}:${err.message}) | `;
        console.error(`⚠️ Groq ${gModel} 異常:`, err.name, err.message);
      }
    }
  }

  if (!replyText) {
    console.error('❌ 所有模型均失敗，回傳 502:', lastErr);
    return res.status(502).json({ error: '所有 AI 模型均失敗', detail: lastErr });
  }

  console.log(`✅ 本次對話使用模型: ${llmProvider} (記憶條數: ${validHistory.length}) | 回覆: ${replyText}`);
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
    await Promise.race([
      tts.synthesize(cleanTtsText, 'zh-HK-HiuMaanNeural', {
        rate: '-4%',
        volume: '+0%',
        pitch: '+0Hz'
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('EdgeTTS Timeout')), 4500))
    ]);

    const buf = tts.toBuffer();
    if (buf && buf.length > 100) {
      audioBuffer = buf;
      ttsProvider = 'Edge-TTS-HiuMaan';
    }
  } catch (edgeErr) {
    console.error('⚠️ EdgeTTS 失敗，切換備援:', edgeErr.message);
  }

  // =========================================================
  // 階段 B2：備援通道（Google 粵語 TTS，自動分段拼接防止長句報錯）
  // =========================================================
 /* if (!audioBuffer) {
    try {
      const gTtsHost = ['translate', 'googleapis', 'com'].join('.');
      const chunks = splitTextForTts(cleanTtsText, 160);
      const audioBuffers = [];

      for (const chunk of chunks) {
        const gTtsUrl = `https://${gTtsHost}/translate_tts?ie=UTF-8&q=${encodeURIComponent(chunk)}&tl=yue&client=tw-ob`;
        const gResp = await fetch(gTtsUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
          },
          signal: AbortSignal.timeout(4000)
        });

        if (gResp.ok) {
          const arrayBuf = await gResp.arrayBuffer();
          const buf = Buffer.from(arrayBuf);
          if (buf.length > 100) {
            audioBuffers.push(buf);
          }
        } else {
          console.error('⚠️ Google TTS 分段失敗:', gResp.status);
        }
      }

      if (audioBuffers.length > 0) {
        audioBuffer = Buffer.concat(audioBuffers);
        ttsProvider = 'Google-Yue-TTS';
      }
    } catch (gErr) {
      console.error('❌ 備援 TTS 亦失敗:', gErr.message);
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
*/
