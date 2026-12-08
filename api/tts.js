export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');

  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ error: '缺少文字內容' });

    const apiKey = (process.env.FISH_API_KEY || '').trim();
    if (!apiKey) return res.status(500).json({ error: 'Vercel 尚未設定 FISH_API_KEY' });

    const response = await fetch('https://api.' + 'fish.audio/v1/tts', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'model': 's1'
      },
      body: JSON.stringify({
        text: text,
        reference_id: 'c6f0895649b34b07baf94bdae0607500',
        format: 'mp3',
        mp3_bitrate: 128,
        normalize: true
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      return res.status(response.status).json({ error: errText });
    }

    const arrayBuffer = await response.arrayBuffer();
    const audioBuffer = Buffer.from(arrayBuffer);

    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', audioBuffer.length);
    return res.status(200).send(audioBuffer);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
