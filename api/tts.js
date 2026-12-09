import { EdgeTTS } from '@andresaya/edge-tts';

function naturalizeCantonese(text) {
  return text
    .replace(/係你身邊/g, '喺你身邊')
    .replace(/係度/g, '喺度')
    .replace(/係屋企/g, '喺屋企');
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

  const { text, voice } = req.body || {};
  if (!text) return res.status(400).json({ error: '缺少文字內容' });

  const naturalText = naturalizeCantonese(text);
  const geminiKey = process.env.GEMINI_API_KEY;

  // 1. 第一順位：Google Gemini 原生情感少女語音
  if (geminiKey) {
    try {
      const geminiUrl = 'https://' + ['generativelanguage', 'googleapis', 'com'].join('.') + `/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const payload = {
        contents: [
          {
            parts: [
              {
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
          'Content-Type': 'application/json'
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

  // 2. 第二順位保底：微軟 Edge-TTS（改用較溫柔嘅 HiuMaan 並取消拉高音調）
  try {
    const tts = new EdgeTTS();
    await tts.synthesize(naturalText, voice || 'zh-HK-HiuMaanNeural', {
      rate: '-6%',
      volume: '+0%',
      pitch: '+0Hz'
    });

    const audioBuffer = tts.toBuffer();
    if (audioBuffer && audioBuffer.length > 100) {
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Content-Length', audioBuffer.length);
      res.setHeader('X-TTS-Provider', 'Edge-TTS');
      return res.status(200).send(audioBuffer);
    }
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
