import { EdgeTTS } from '@andresaya/edge-tts';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');

  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ error: '缺少文字內容' });

    // 消除 AI 機械停頓感：把句中逗號、頓號等替換成短空格，讓廣東話一口氣自然連讀
    const smoothText = text
      .replace(/[，、；：,;:]/g, ' ')
      .replace(/([。！？!?])(?=.)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const tts = new EdgeTTS();
    await tts.synthesize(smoothText, 'zh-HK-HiuGaaiNeural', {
      rate: '+6%',    // 貼近香港人平時講嘢嘅自然語速，唔拖泥帶水
      volume: '0%',
      pitch: '0Hz'
    });

    const audioBuffer = tts.toBuffer();
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', audioBuffer.length);
    return res.status(200).send(audioBuffer);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
