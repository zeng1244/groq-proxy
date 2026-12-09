import { EdgeTTS } from '@andresaya/edge-tts';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 粵語正字與自然斷句優化
function naturalizeCantonese(text) {
  return text
    .replace(/係你身邊/g, '喺你身邊')
    .replace(/係度/g, '喺度')
    .replace(/係屋企/g, '喺屋企')
    .replace(/！/g, '呀！')
    .replace(/呀呀！/g, '呀！');
}

// 將 Gemini 回傳的 24kHz 16-bit 單聲道 PCM 加上標準 WAV 檔頭
function buildWavFromPcm(pcmBuffer, sampleRate = 24000) {
  const header = Buffer.alloc(44);
  const dataLen = pcmBuffer.length;
  header.write('RIFF', 0);
  header.writeUInt32LE(dataLen + 36, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // 單聲道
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
  const targetVoice = voice || 'zh-HK-HiuGaaiNeural';

  // 1. 第一順位：嘗試微軟 Edge-TTS（香港神經網絡少女聲）
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const tts = new EdgeTTS();
      await tts.synthesize(naturalText, targetVoice, {
        rate: '-4%',
        volume: '+0%',
        pitch: '+7Hz'
      });

      const audioBuffer = tts.toBuffer();
      if (audioBuffer && audioBuffer.length > 100) {
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Content-Length', audioBuffer.length);
        res.setHeader('X-TTS-Provider', 'Edge-TTS');
        return res.status(200).send(audioBuffer);
      }
    } catch (err) {
      if (attempt < 2) await sleep(300);
    }
  }

  // 2. 第二順位：Edge-TTS 被雲端 IP 擋走時，改用 Google Gemini 原生神經網絡語音（零機械音）
  const geminiKey = process.env.GEMINI_API_KEY;
  if (!geminiKey) {
    return res.status(500).json({ error: 'Edge-TTS 受阻且未設定 GEMINI_API_KEY' });
  }

  try {
    const geminiUrl = 'https://' + ['generativelanguage', 'googleapis', 'com'].join('.') + '/v1beta/models/gemini-2.5-flash-preview-tts:generateContent';
    const payload = {
      contents: [
        {
          parts: [
            {
              text: `請用軟萌、撒嬌、自然嘅香港廣東話女僕語氣讀出以下對白，唔好加任何額外字句：\n${naturalText}`
            }
          ]
        }
      ],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: 'Kore'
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
      const errText = await gResp.text();
      return res.status(gResp.status).json({ error: 'Gemini TTS 失敗', detail: errText });
    }

    const gData = await gResp.json();
    const inlineData = gData?.candidates?.[0]?.content?.parts?.[0]?.inlineData;

    if (!inlineData || !inlineData.data) {
      return res.status(500).json({ error: 'Gemini 未回傳音訊數據' });
    }

    const pcmBuffer = Buffer.from(inlineData.data, 'base64');
    const wavBuffer = buildWavFromPcm(pcmBuffer, 24000);

    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Content-Length', wavBuffer.length);
    res.setHeader('X-TTS-Provider', 'Gemini-TTS');
    return res.status(200).send(wavBuffer);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
