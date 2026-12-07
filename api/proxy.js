export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const rawBody = Buffer.concat(chunks);

  // 從原始請求中精準提取 RIFF WAV 音頻檔本體
  const riffIndex = rawBody.indexOf('RIFF');
  const endBoundary = rawBody.lastIndexOf('\r\n----ESP32AudioBoundary');
  const wavData = (riffIndex !== -1 && endBoundary > riffIndex)
    ? rawBody.subarray(riffIndex, endBoundary)
    : rawBody;

  const form = new FormData();
  form.append('model', 'whisper-large-v3-turbo');
  form.append('file', new Blob([wavData], { type: 'audio/wav' }), 'audio.wav');

  const response = await fetch('https://api.' + 'groq.com' + '/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: {
      'Authorization': req.headers['authorization'] || '',
    },
    body: form,
  });

  res.status(response.status);
  const text = await response.text();
  res.send(text);
}
