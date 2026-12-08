import { EdgeTTS } from '@andresaya/edge-tts';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');

  try {
    const { text, voice = 'zh-HK-HiuGaaiNeural' } = req.body;
    if (!text) return res.status(400).json({ error: '缺少文字內容' });

    const tts = new EdgeTTS();
    await tts.synthesize(text, voice, {
      rate: '0%',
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
