export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  const url = 'https://api.' + 'groq.com' + req.url;
  const headers = { ...req.headers };
  headers['host'] = 'api.' + 'groq.com';
  delete headers['x-forwarded-for'];
  delete headers['x-real-ip'];
  delete headers['x-vercel-ip-country'];
  delete headers['content-length'];

  let bodyBuf = undefined;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    bodyBuf = Buffer.concat(chunks);
  }

  const response = await fetch(url, {
    method: req.method,
    headers: headers,
    body: bodyBuf,
  });

  res.status(response.status);
  response.headers.forEach((v, k) => {
    if (k.toLowerCase() !== 'content-encoding') res.setHeader(k, v);
  });
  const buf = Buffer.from(await response.arrayBuffer());
  res.send(buf);
}
