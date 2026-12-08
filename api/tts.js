import { EdgeTTS } from '@andresaya/edge-tts';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');

  try {
    // 換用更甜美柔和的 HiuMaanNeural
    const { text, voice = 'zh-HK-HiuMaanNeural' } = req.body;
    if (!text) return res.status(400).json({ error: '缺少文字內容' });

    const tts = new EdgeTTS();
    await tts.synthesize(text, voice, {
      rate: '+8%',    // 語速稍快一點，聽起來更活潑
      volume: '0%',
      pitch: '+15Hz'  // 提高音調，呈現少女感（可微調 +10Hz 到 +22Hz）
    });

    const audioBuffer = tts.toBuffer();
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', audioBuffer.length);
    return res.status(200).send(audioBuffer);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
