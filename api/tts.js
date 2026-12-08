export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');

  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ error: '缺少文字內容' });

    const rawKey = (process.env.FISH_API_KEY || 'sk-fish-pkisgsew4Sa3wj4PwYsM1wibvLX3RjI5jlWk2Vv009m0LEYRt').trim();
    const strippedKey = rawKey.replace(/^sk-fish-/, '');

    const callFish = async (token) => {
      return await fetch('https://api.' + 'fish.audio/v1/tts', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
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
    };

    // 先用完整金鑰嘗試，若 401 則自動嘗試去掉 sk-fish- 前綴
    let response = await callFish(rawKey);
    if (response.status === 401 && strippedKey !== rawKey) {
      response = await callFish(strippedKey);
    }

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
