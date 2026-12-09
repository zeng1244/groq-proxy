  // 1. 第一順位：Google Gemini 原生情感少女語音
  if (geminiKey) {
    try {
    const geminiUrl = 'https://' + ['generativelanguage', 'googleapis', 'com'].join('.') + `/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${encodeURIComponent(geminiKey)}`;
    const payload = {
        contents: [
          {
            parts: [
              {
                // 專屬 TTS 模型必須直接傳入要朗讀的對白，不能加系統指令
                text: naturalText
              }
            ]
          }
        ],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: 'Aoede'
              }
            }
          }
        }
      };

      const gResp = await fetch(geminiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': geminiKey
        },
        body: JSON.stringify(payload)
      });

      if (!gResp.ok) {
        const errDetail = await gResp.text();
        console.error('Gemini TTS 報錯:', gResp.status, errDetail);
        return res.status(gResp.status).json({ error: 'Gemini 報錯', detail: errDetail });
      }

      const gData = await gResp.json();
      const inlineData = gData?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (inlineData && inlineData.data) {
        const pcmBuffer = Buffer.from(inlineData.data, 'base64');
        const wavBuffer = buildWavFromPcm(pcmBuffer, 24000);

        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('Content-Length', wavBuffer.length);
        res.setHeader('X-TTS-Provider', 'Gemini-TTS');
        return res.status(200).send(wavBuffer);
      } else {
        console.error('Gemini 無回傳音訊:', JSON.stringify(gData));
        return res.status(500).json({ error: 'Gemini 無回傳音訊', raw: gData });
      }
    } catch (err) {
      console.error('Gemini 連線異常:', err.message);
      return res.status(500).json({ error: '連線異常', detail: err.message });
    }
  }
