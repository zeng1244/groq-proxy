  // =========================================================
  // 階段 A：Google Gemini 2.5 Flash 極速思考（0.6 秒出字，廣東話最地道）
  // =========================================================
  try {
    const llmUrl = `https://${host}/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`;
    const llmResp = await fetch(llmUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: promptText }] }],
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 256
        }
      }),
      signal: AbortSignal.timeout(8000)
    });

    if (!llmResp.ok) {
      const errDetail = await llmResp.text();
      return res.status(llmResp.status).json({ error: 'Gemini Flash 失敗', detail: errDetail });
    }

    const llmData = await llmResp.json();
    const parts = llmData?.candidates?.[0]?.content?.parts || [];
    const textPart = parts.find((p) => p.text && !p.thought) || parts[parts.length - 1];
    replyText = naturalizeCantonese(textPart?.text || '');
  } catch (err) {
    return res.status(500).json({ error: '大腦連線異常', detail: err.message });
  }
