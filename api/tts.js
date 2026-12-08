export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');

  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ error: '缺少文字內容' });

    const response = await fetch('https://fish.audio', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.FISH_API_KEY}`,
        'Content-Type': 'application/json',
        'model': 's3-pro'
      },
      body: JSON.stringify({
        text: text,
        reference_id: '貼上Zita_Wong的32位ID', // 👈 換成 Zita Wong 的 32 位聲線 ID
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
