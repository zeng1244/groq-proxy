  // =========================================================
  // 階段 A1：嘗試 Google Gemini（改用極速模型並放寬至 6 秒超時）
  // =========================================================
  if (geminiKey) {
    try {
      const llmPath = ['', 'v1beta', 'models', 'gemini-2.5-flash:generateContent'].join('/');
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
      } else {
        const errTxt = await llmResp.text();
        lastErr += `Google(${llmResp.status}:${errTxt.slice(0, 60)}) `;
      }
    } catch (err) {
      lastErr += `Google(${err.message}) `;
    }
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
          if (replyText) break;
        } else {
          const errTxt = await groqResp.text();
          lastErr += `| ${gModel}(${groqResp.status}:${errTxt.slice(0, 60)}) `;
        }
      } catch (err) {
        lastErr += `| ${gModel}(${err.message}) `;
      }
    }
  }
