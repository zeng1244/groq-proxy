import { EdgeTTS } from '@andresaya/edge-tts';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 粵語正字與自然斷句優化，消除機械讀音
function naturalizeCantonese(text) {
  return text
    .replace(/係你身邊/g, '喺你身邊')
    .replace(/係度/g, '喺度')
    .replace(/係屋企/g, '喺屋企')
    .replace(/！/g, '呀！')
    .replace(/呀呀！/g, '呀！');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');

  const { text } = req.body || {};
  if (!text) return res.status(400).json({ error: '缺少文字內容' });

  const naturalText = naturalizeCantonese(text);

  // 1. 調低語速至 -4% 留出撒嬌尾音、音調提高 +7Hz 增加軟萌少女感
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const tts = new EdgeTTS();
      await tts.synthesize(naturalText, 'zh-HK-HiuGaaiNeural', {
        rate: '-4%',
        volume: '+0%',
        pitch: '+7Hz'
      });

      const audioBuffer = tts.toBuffer();
      if (audioBuffer && audioBuffer.length > 100) {
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Content-Length', audioBuffer.length);
        return res.status(200).send(audioBuffer);
      }
    } catch (err) {
      if (attempt < 3) await sleep(350 * attempt);
    }
  }

  // 2. 防 429 限流保底備援
  try {
    const gHost = ['translate', 'google', 'com'].join('.');
    const fallbackUrl = `https://${gHost}/translate_tts?ie=UTF-8&tl=zh-HK&client=tw-ob&q=${encodeURIComponent(naturalText)}`;
    const fbResp = await fetch(fallbackUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });

    if (fbResp.ok) {
      const arrayBuf = await fbResp.arrayBuffer();
      const fbBuffer = Buffer.from(arrayBuf);
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Content-Length', fbBuffer.length);
      return res.status(200).send(fbBuffer);
    }
    return res.status(fbResp.status).json({ error: '備援語音合成失敗' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
