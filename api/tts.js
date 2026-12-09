  // 1. 第一順位：Google Gemini 原生情感少女語音
  if (geminiKey) {
    try {
      const geminiUrl = 'https://' + ['generativelanguage', 'googleapis', 'com'].join('.') + '/v1beta/models/gemini-2.5-flash:generateContent';
      const payload = {
        contents: [
          {
            parts: [
              {
                text: `請用自然、溫柔帶點可愛少女感嘅香港廣東話口語語氣讀出以下對白，要有真人呼吸同語氣起伏，唔好加任何多餘字句：\n${naturalText}`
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
        return res.status(500).json({ error: 'Gemini 無回傳音訊', raw: gData });
      }
    } catch (err) {
      return res.status(500).json({ error: '連線異常', detail: err.message });
    }
  }
