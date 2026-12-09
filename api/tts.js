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

  // 1. 第一順位：Google Gemini 原生情感少女語音（Aoede 聲線最甜美自然）
  if (geminiKey) {
    try {
      const geminiUrl = 'https://' + ['generativelanguage', 'googleapis', 'com'].join('.') + '/v1beta/models/gemini-2.5-flash-preview-tts:generateContent';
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

      if (gResp.ok) {
        const gData = await gResp.json();
        const inlineData = gData?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        if (inlineData && inlineData.data) {
          const pcmBuffer = Buffer.from(inlineData.data, 'base64');
          const wavBuffer = buildWavFromPcm(pcmBuffer, 24000);

          res.setHeader('Content-Type', 'audio/wav');
          res.setHeader('Content-Length', wavBuffer.length);
          res.setHeader('X-TTS-Provider', 'Gemini-TTS');
          return res.status(200).send(wavBuffer);
        }
      }
    } catch (err) {
      // 失敗則自動跌落 Edge-TTS 保底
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
